/**
 * Pestaña «Miguel» en la cuenta (issues #41 y #40): junto a Historial de eventos, Bitácora, Notas y Tickets, con el estilo de
 * las pestañas de Gavriel (copia sus clases). Muestra, de Miguel y solo en lectura:
 *  - estado de armado de cada panel Hik de la cuenta (con la hora del dato y aviso si Miguel no respondió);
 *  - ficha: eventos de 72 h por tipo, fallas técnicas, servicios abiertos, deuda;
 *  - equipos con su estado en línea;
 *  - cámaras en vivo (el video MJPEG de la app operador de Miguel): una grande con selector de canal, F = todas a la vez
 *    (mosaico), F de nuevo = volver; un clic en el mosaico abre esa. El video corre solo con la pestaña abierta y visible.
 *
 * El vínculo con Gavriel es el número de cuenta de 4 dígitos (Miguel lo usa igual). Nada de esto toca Gavriel.
 */
import { ATTR } from '../shared/html-attrs';
import {
  type Arming,
  type Equipo,
  type Ficha,
  type MiguelPanel,
  MIGUEL_KEY,
  ago,
  armingText,
  channelCount,
  panelsOf,
  parseArming,
  parseEquipos,
  parseFicha,
  videoRecorders,
} from '../shared/miguel';
import { miguel, playCamera } from './miguel-client';
import { guard, watchDom } from './runtime';

const ACCOUNT_ROUTE = /^\/monitoring-panel\/account-analysis\/?$/;
const TAB_CLASS = 'gv-mg-tab';
const PANEL_CLASS = 'gv-mg';
const ON_CLASS = 'gv-mg-on';
const MOSAIC_MAX = 9;
const FPS_SINGLE = 6;
const FPS_MOSAIC = 1;
const RETRIES = 3;
const STATUS_TEXT: Readonly<Record<string, string>> = { active: 'Activa', inactive: 'Inactiva', suspended: 'Suspendida', disabled: 'Dada de baja' };
const RETRY_MS = 5000;

interface Deps {
  /** Número de cuenta de Gavriel de la cuenta abierta (4 dígitos), o null si todavía no se sabe. */
  accountNumber: () => string | null;
  /** ¿Hay clave de Miguel en esta PC? (sin clave no se muestra la pestaña). */
  configured: () => Promise<boolean>;
}

export interface MiguelAccount {
  setEnabled: (on: boolean) => void;
  /** F dentro de las cámaras: mosaico / una sola. true si la consumió. */
  onKey: (event: KeyboardEvent) => boolean;
  /** Para los tests: una pasada ya. */
  scan: () => void;
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
};

const ownText = (node: Element): string => (node.textContent ?? '').trim();

/** La lista de pestañas de la cuenta: la que tiene «Historial de eventos». */
function accountTablist(): HTMLElement | null {
  for (const list of document.querySelectorAll<HTMLElement>('[role="tablist"]')) {
    if ([...list.querySelectorAll('[role="tab"]')].some((t) => ownText(t) === 'Historial de eventos')) return list;
  }
  return null;
}

export function createMiguelAccount({ accountNumber, configured }: Deps): MiguelAccount {
  let enabled = false;
  let stop: (() => void) | null = null;
  let panel: HTMLElement | null = null;
  let shownFor: string | null = null;
  let hasKey: boolean | null = null;
  /** Cámaras: grabador + canal de cada una, la elegida y el modo. */
  let cams: { serial: string; channel: number; label: string }[] = [];
  let current = 0;
  let mosaic = false;
  let stops: (() => void)[] = [];
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && MIGUEL_KEY in changes) hasKey = null; // se vuelve a mirar si cambia la clave
  });

  const stopVideo = (): void => {
    stops.forEach((s) => s());
    stops = [];
  };

  const close = (): void => {
    stopVideo();
    panel?.remove();
    panel = null;
    shownFor = null;
    document.querySelector(`.${ON_CLASS}`)?.classList.remove(ON_CLASS);
    document.querySelector(`.${TAB_CLASS}`)?.setAttribute('aria-selected', 'false');
    document.querySelector(`.${TAB_CLASS}`)?.setAttribute('data-state', 'inactive');
  };

  // --- Cámaras ------------------------------------------------------------------------------------------------------

  const renderCams = (box: HTMLElement): void => {
    stopVideo();
    box.replaceChildren();
    if (cams.length === 0) {
      box.append(el('p', 'gv-mg-muted', 'Esta cuenta no tiene cámaras con video en vivo en Miguel.'));
      return;
    }
    const bar = el('div', 'gv-mg-cambar');
    bar.setAttribute('role', 'toolbar');
    bar.setAttribute('aria-label', 'Cámaras');
    const toggle = el('button', 'gv-mg-btn', mosaic ? 'Una sola (F)' : `Todas a la vez (F)`);
    toggle.type = 'button';
    toggle.addEventListener('click', () => setMosaic(!mosaic));
    bar.append(toggle);
    if (!mosaic) {
      cams.forEach((c, i) => {
        const b = el('button', 'gv-mg-chip', c.label);
        b.type = 'button';
        b.setAttribute('aria-pressed', String(i === current));
        b.addEventListener('click', () => {
          current = i;
          renderCams(box);
        });
        bar.append(b);
      });
    }
    box.append(bar);
    const grid = el('div', mosaic ? 'gv-mg-grid' : 'gv-mg-one');
    const list = mosaic ? cams.slice(0, MOSAIC_MAX) : [cams[current]!];
    list.forEach((c) => {
      const tile = el('figure', 'gv-mg-tile');
      const img = el('img');
      img.alt = c.label;
      img.decoding = 'async';
      const cap = el('figcaption', '', c.label);
      tile.append(img, cap);
      if (mosaic) {
        tile.tabIndex = 0;
        tile.setAttribute('role', 'button');
        const pick = () => {
          current = cams.indexOf(c);
          setMosaic(false);
        };
        tile.addEventListener('click', pick);
        tile.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            pick();
          }
        });
      }
      grid.append(tile);
      // El grabador a veces no entrega un canal a tiempo: se reintenta solo (hasta RETRIES veces, cada RETRY_MS)
      let tries = 0;
      let retry: number | undefined;
      let stopPlay = (): void => {};
      const play = (): void => {
        stopPlay = playCamera(img, c.serial, c.channel, mosaic ? FPS_MOSAIC : FPS_SINGLE, (message) => {
          stopPlay();
          tile.classList.add('gv-mg-off');
          if (tries++ < RETRIES) {
            cap.textContent = `${c.label} · ${message} Reintentando…`;
            retry = window.setTimeout(() => {
              tile.classList.remove('gv-mg-off');
              cap.textContent = c.label;
              play();
            }, RETRY_MS);
          } else cap.textContent = `${c.label} · ${message}`;
        });
      };
      play();
      stops.push(() => {
        clearTimeout(retry);
        stopPlay();
      });
    });
    box.append(grid);
    if (mosaic && cams.length > MOSAIC_MAX) box.append(el('p', 'gv-mg-muted', `Se ven las primeras ${MOSAIC_MAX} de ${cams.length}. Elegí las demás con «Una sola».`));
  };

  const setMosaic = (on: boolean): void => {
    mosaic = on;
    const box = panel?.querySelector<HTMLElement>('.gv-mg-cams');
    if (box) renderCams(box);
  };

  // --- Secciones ----------------------------------------------------------------------------------------------------

  const section = (title: string): [HTMLElement, HTMLElement] => {
    const s = el('section', 'gv-mg-sec');
    const h = el('h3', '', title);
    const body = el('div');
    s.append(h, body);
    return [s, body];
  };

  const armingBlock = (p: MiguelPanel, a: Arming | null, error: string | null, at: string): HTMLElement => {
    const box = el('div', 'gv-mg-card');
    box.append(el('strong', '', p.nombre || p.id), el('small', 'gv-mg-muted', ` · ${p.modelo}`));
    if (!a) {
      box.append(el('p', 'gv-mg-warn', error ?? 'Sin dato de armado.'));
      return box;
    }
    const areas = el('ul', 'gv-mg-areas');
    for (const area of a.areas) {
      const li = el('li', area.alarm ? 'gv-mg-alarm' : area.arming === 'disarm' ? 'gv-mg-disarm' : 'gv-mg-armed');
      li.append(el('span', '', area.name), el('b', '', area.alarm ? 'EN ALARMA' : armingText(area.arming)));
      areas.append(li);
    }
    box.append(areas);
    const facts: string[] = [];
    if (a.acPower === false) facts.push('Sin 220 V');
    if (a.faults) facts.push(`${a.faults} falla${a.faults === 1 ? '' : 's'}`);
    if (a.alarmZones.length) facts.push(`En alarma: ${a.alarmZones.join(', ')}`);
    if (a.openZones.length) facts.push(`Abiertas: ${a.openZones.join(', ')}`);
    if (a.bypassed.length) facts.push(`Anuladas: ${a.bypassed.join(', ')}`);
    if (a.lowBattery.length) facts.push(`Batería baja: ${a.lowBattery.join(', ')}`);
    if (facts.length) box.append(el('p', 'gv-mg-facts', facts.join(' · ')));
    box.append(el('p', 'gv-mg-muted', `Dato de Miguel ${ago(at)} (${new Date(at).toLocaleTimeString('es-AR')})`));
    return box;
  };

  const fichaBlock = (f: Ficha): HTMLElement => {
    const box = el('div', 'gv-mg-card');
    const rows: [string, string][] = [
      ['Estado', STATUS_TEXT[f.estado] ?? (f.estado || '—')],
      ['Eventos 72 h', `${f.eventos72h}${f.porTipo.length ? ` (${f.porTipo.map((t) => `${t.nombre} ${t.n}`).join(', ')})` : ''}`],
      ['Fallas técnicas', String(f.fallasTecnicas)],
      ['Servicios abiertos', String(f.serviciosAbiertos)],
      ['Última visita', f.ultimaVisita ? new Date(f.ultimaVisita).toLocaleDateString('es-AR') : '—'],
      ['Deuda', f.deudor ? `Sí${f.diasDeuda ? ` (${f.diasDeuda} días)` : ''}` : 'No'],
    ];
    const dl = el('dl', 'gv-mg-dl');
    for (const [k, v] of rows) dl.append(el('dt', '', k), el('dd', k === 'Deuda' && f.deudor ? 'gv-mg-warn' : '', v));
    box.append(dl);
    return box;
  };

  const equiposBlock = (list: Equipo[]): HTMLElement => {
    const ul = el('ul', 'gv-mg-eq');
    for (const e of list) {
      const li = el('li');
      li.append(el('span', e.online ? 'gv-mg-dot gv-mg-on-dot' : 'gv-mg-dot', ''), el('span', '', `${e.nombre || e.serial} · ${e.modelo || e.tipo}`), el('small', 'gv-mg-muted', e.online ? ' en línea' : ' sin conexión'));
      ul.append(li);
    }
    return ul;
  };

  const load = async (number: string, body: HTMLElement): Promise<void> => {
    body.replaceChildren(el('p', 'gv-mg-muted', 'Consultando Miguel…'));
    const [paneles, ficha, equipos] = await Promise.all([miguel('GET', '/api/paneles'), miguel('GET', `/api/asistente/ficha/${number}`), miguel('GET', `/api/dispositivos/cuenta/${number}`)]);
    if (shownFor !== number || !panel) return; // se fue de la cuenta mientras esperaba
    body.replaceChildren();
    const failed = [paneles, ficha, equipos].find((r) => !r.ok && r.status !== 404);
    if (failed) body.append(el('p', 'gv-mg-warn', failed.error ?? 'Miguel no responde.'));

    const [armS, armB] = section('Estado de armado');
    const mine = paneles.ok ? panelsOf(paneles.data, number) : [];
    const hik = mine.filter((p) => p.marca === 'hpp');
    if (mine.length === 0) armB.append(el('p', 'gv-mg-muted', paneles.ok ? 'Miguel no tiene paneles para esta cuenta.' : 'Sin datos de paneles.'));
    for (const p of mine.filter((x) => x.marca !== 'hpp')) armB.append(el('p', 'gv-mg-muted', `${p.nombre || p.id} (${p.modelo || p.marca}): Miguel no da el estado de armado de esta marca por la API.`));
    for (const p of hik) {
      const r = await miguel('GET', `/api/hpp/panel/${p.id}`);
      if (shownFor !== number) return;
      armB.append(armingBlock(p, r.ok ? parseArming(r.data) : null, r.ok ? null : r.error ?? 'Miguel no respondió: el estado puede no ser el actual.', new Date().toISOString()));
    }
    body.append(armS);
    const eq = equipos.ok ? parseEquipos(equipos.data) : [];
    const recorders = videoRecorders(eq);
    cams = recorders.flatMap((r) =>
      Array.from({ length: channelCount(r.modelo) }, (_, i) => ({ serial: r.serial, channel: i + 1, label: `${recorders.length > 1 ? `${r.nombre || r.serial} · ` : ''}Cámara ${i + 1}` })),
    );
    current = Math.min(current, Math.max(0, cams.length - 1));
    const [camS, camB] = section('Cámaras en vivo');
    camB.className = 'gv-mg-cams';
    body.append(camS);
    renderCams(camB);

    if (ficha.ok) {
      const [s, b] = section('Ficha');
      b.append(fichaBlock(parseFicha(ficha.data)));
      body.append(s);
    }
    if (eq.length) {
      const [s, b] = section(`Equipos (${eq.length})`);
      b.append(equiposBlock(eq));
      body.append(s);
    }
  };

  const open = (tab: HTMLElement, list: HTMLElement): void => {
    const number = accountNumber();
    if (!number) return;
    close();
    shownFor = number;
    tab.setAttribute('aria-selected', 'true');
    tab.setAttribute('data-state', 'active');
    list.parentElement?.classList.add(ON_CLASS);
    panel = el('div', PANEL_CLASS);
    panel.setAttribute(ATTR.hint, '');
    panel.setAttribute('role', 'tabpanel');
    panel.setAttribute('aria-label', 'Miguel');
    panel.tabIndex = -1;
    const head = el('div', 'gv-mg-head');
    const title = el('h2', '', `Miguel · cuenta ${number}`);
    const refresh = el('button', 'gv-mg-btn', 'Actualizar');
    refresh.type = 'button';
    const body = el('div');
    refresh.addEventListener('click', () => void load(number, body));
    head.append(title, refresh);
    panel.append(head, body);
    list.after(panel);
    void load(number, body);
  };

  const scan = guard('miguel-cuenta', (): void => {
    if (!enabled) return;
    const list = accountTablist();
    if (!list) {
      if (panel) close();
      return;
    }
    if (panel && shownFor !== accountNumber()) close(); // otra cuenta
    if (list.querySelector(`.${TAB_CLASS}`)) return;
    if (hasKey === false) return;
    if (hasKey === null) {
      void configured().then((yes) => {
        hasKey = yes;
        if (yes) scan();
      });
      return;
    }
    const model = [...list.querySelectorAll<HTMLElement>('[role="tab"]')].find((t) => t.getAttribute('aria-selected') !== 'true') ?? list.querySelector<HTMLElement>('[role="tab"]');
    const tab = el('button', `${model?.className ?? ''} ${TAB_CLASS}`.trim(), 'Miguel');
    tab.type = 'button';
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-selected', 'false');
    tab.setAttribute('data-state', 'inactive');
    tab.setAttribute(ATTR.hint, '');
    const activate = (e: Event) => {
      e.preventDefault();
      if (!panel) open(tab, list);
    };
    tab.addEventListener('mousedown', activate);
    tab.addEventListener('click', activate);
    tab.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') activate(e);
    });
    // Elegir otra pestaña de Gavriel cierra la de Miguel
    list.addEventListener('mousedown', (e) => {
      if (panel && e.target instanceof Element && !e.target.closest(`.${TAB_CLASS}`) && e.target.closest('[role="tab"]')) close();
    });
    list.append(tab);
  });

  const onVisibility = (): void => {
    if (!panel) return;
    const box = panel.querySelector<HTMLElement>('.gv-mg-cams');
    if (document.hidden) stopVideo();
    else if (box) renderCams(box);
  };

  return {
    setEnabled(on) {
      enabled = on;
      if (on && !stop) {
        stop = watchDom(scan, { delayMs: 300, fallbackMs: 3000, routes: ACCOUNT_ROUTE, name: 'miguel' });
        document.addEventListener('visibilitychange', onVisibility);
      } else if (!on && stop) {
        stop();
        stop = null;
        close();
        document.querySelector(`.${TAB_CLASS}`)?.remove();
        document.removeEventListener('visibilitychange', onVisibility);
      }
    },
    onKey(event) {
      if (!panel || cams.length === 0 || event.code !== 'KeyF' || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.repeat) return false;
      const t = event.target;
      if (t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return false;
      event.preventDefault();
      setMosaic(!mosaic);
      return true;
    },
    scan,
  };
}
