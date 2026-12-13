/**
 * Pestaña «Miguel» en la cuenta (issues #41 y #40): junto a Historial de eventos, Bitácora, Notas y Tickets, con el estilo de
 * las pestañas de Gavriel (copia sus clases). Muestra, de Miguel y solo en lectura:
 *  - estado de armado de cada panel Hik de la cuenta (con la hora del dato y aviso si Miguel no respondió);
 *  - ficha: eventos de 72 h por tipo, fallas técnicas, servicios abiertos, deuda;
 *  - equipos con su estado en línea.
 * Las cámaras no van acá: el video de Miguel entra en la columna «Cámaras» de Gavriel (miguel-video-swap.ts).
 *
 * El vínculo con Gavriel es el número de cuenta de 4 dígitos (Miguel lo usa igual). Nada de esto toca Gavriel.
 */
import { ATTR } from '../shared/html-attrs';
import {
  type Arming,
  type Equipo,
  type Ficha,
  type MiguelPanel,
  type PanelNet,
  MIGUEL_KEY,
  NETWORK_TEXT,
  ago,
  armingText,
  panelsOf,
  parseArming,
  parseEquipos,
  parseFicha,
  parseNet,
} from '../shared/miguel';
import { miguel } from './miguel-client';
import { guard, watchDom } from './runtime';

const ACCOUNT_ROUTE = /^\/monitoring-panel\/account-analysis\/?$/;
const TAB_CLASS = 'gv-mg-tab';
const PANEL_CLASS = 'gv-mg';
const ON_CLASS = 'gv-mg-on';
const STATUS_TEXT: Readonly<Record<string, string>> = { active: 'Activa', inactive: 'Inactiva', suspended: 'Suspendida', disabled: 'Dada de baja' };

interface Deps {
  /** Número de cuenta de Gavriel de la cuenta abierta (4 dígitos), o null si todavía no se sabe. */
  accountNumber: () => string | null;
  /** ¿Hay clave de Miguel en esta PC? (sin clave no se muestra la pestaña). */
  configured: () => Promise<boolean>;
}

export interface MiguelAccount {
  setEnabled: (on: boolean) => void;
  /** Para los tests: una pasada ya. */
  scan: () => void;
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
};

/** Íconos con el dibujo de los de Gavriel (16 px, trazo 2) y el color de quien los contiene. */
const ICONS = {
  bot: '<path d="M12 8V4H8"/><rect width="16" height="12" x="4" y="8" rx="2"/><path d="M2 14h2"/><path d="M20 14h2"/><path d="M15 13v2"/><path d="M9 13v2"/>',
  shield: '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/><path d="m9 12 2 2 4-4"/>',
  clipboard: '<path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><rect width="8" height="4" x="8" y="2" rx="1"/><path d="M8 11h8"/><path d="M8 16h5"/>',
  router: '<rect width="20" height="8" x="2" y="14" rx="2"/><path d="M6.01 18H6"/><path d="M10.01 18H10"/><path d="M15 10v4"/><path d="M17.84 7.17a4 4 0 0 0-5.66 0"/><path d="M20.66 4.34a8 8 0 0 0-11.31 0"/>',
  zap: '<path d="M13 2 3 14h9l-1 8 10-12h-9l1-8Z"/>',
  battery: '<rect width="16" height="10" x="2" y="7" rx="2"/><path d="M22 11v2"/>',
  wifi: '<path d="M1.42 9a16 16 0 0 1 21.16 0"/><path d="M5 12.55a11 11 0 0 1 14.08 0"/><path d="M8.53 16.11a6 6 0 0 1 6.95 0"/><path d="M12 20h.01"/>',
  signal: '<path d="M2 20h.01"/><path d="M7 20v-4"/><path d="M12 20v-8"/><path d="M17 20V8"/><path d="M22 4v16"/>',
  lan: '<rect width="6" height="6" x="16" y="16" rx="1"/><rect width="6" height="6" x="2" y="16" rx="1"/><rect width="6" height="6" x="9" y="2" rx="1"/><path d="M5 16v-3a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v3"/><path d="M12 12V8"/>',
  alert: '<path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  radio: '<circle cx="12" cy="12" r="2"/><path d="M16.24 7.76a6 6 0 0 1 0 8.49m-8.48-.01a6 6 0 0 1 0-8.49m11.31-2.82a10 10 0 0 1 0 14.14m-14.14 0a10 10 0 0 1 0-14.14"/>',
} as const;

function icon(name: keyof typeof ICONS): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '16');
  svg.setAttribute('height', '16');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = ICONS[name]; // constantes de este archivo, no datos externos
  return svg;
}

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
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && MIGUEL_KEY in changes) hasKey = null; // se vuelve a mirar si cambia la clave
  });

  const close = (): void => {
    panel?.remove();
    panel = null;
    shownFor = null;
    document.querySelector(`.${ON_CLASS}`)?.classList.remove(ON_CLASS);
    document.querySelector(`.${TAB_CLASS}`)?.setAttribute('aria-selected', 'false');
    document.querySelector(`.${TAB_CLASS}`)?.setAttribute('data-state', 'inactive');
  };

  const section = (title: string, ico: keyof typeof ICONS, color: string): [HTMLElement, HTMLElement] => {
    const s = el('section', 'gv-mg-sec');
    const h = el('h3');
    const mark = icon(ico);
    mark.setAttribute('class', color);
    h.append(mark, el('span', '', title));
    const body = el('div');
    s.append(h, body);
    return [s, body];
  };

  /** Un dato de salud del panel: ícono de color y texto corto, con el detalle en el tooltip. */
  const chip = (level: string, ico: keyof typeof ICONS, text: string, title?: string): HTMLElement => {
    const c = el('span', `gv-mg-state ${level}`);
    if (title) c.title = title;
    c.append(icon(ico), el('span', '', text));
    return c;
  };

  /**
   * Lo que se mira antes de dar por sano un panel: 220 V, batería de respaldo, medio por el que está en línea, SIM de
   * respaldo, enlace directo ISUP al receptor, fallas y sabotaje. Lo que el equipo no informa va en gris, nunca inventado.
   */
  const health = (a: Arming, net: PanelNet | null): HTMLElement => {
    const row = el('div', 'gv-mg-health');
    row.append(a.acPower === true ? chip('is-ok', 'zap', '220 V OK') : a.acPower === false ? chip('is-bad', 'zap', 'SIN 220 V') : chip('is-dim', 'zap', '220 V sin dato'));
    const bat = net?.battery ?? null;
    const volts = bat?.voltage ? `${bat.voltage} V` : '';
    if (bat?.percent != null) row.append(chip(bat.percent <= 20 ? 'is-bad' : bat.percent <= 40 ? 'is-warn' : 'is-ok', 'battery', `Batería ${bat.percent} %`, volts));
    else if (bat?.status) row.append(chip(bat.status === 'normal' ? 'is-ok' : 'is-bad', 'battery', `Batería ${bat.status}`, volts));
    else row.append(chip('is-dim', 'battery', 'Batería sin dato'));
    const medio = NETWORK_TEXT[a.network];
    if (medio) {
      const detalle = a.network === 'wifi' && net?.wifi
        ? [net.wifi.ssid, net.wifi.signal != null ? `señal ${net.wifi.signal}` : ''].filter(Boolean).join(' · ')
        : a.network === 'mobile' && net?.cellular
          ? [net.cellular.operador, net.cellular.apn ? `APN ${net.cellular.apn}` : '', net.cellular.dataMB != null ? `${net.cellular.dataMB} MB` : ''].filter(Boolean).join(' · ')
          : '';
      row.append(chip('is-ok', a.network === 'wifi' ? 'wifi' : a.network === 'mobile' ? 'signal' : 'lan', `En línea por ${medio}`, detalle || 'El panel respondió por este medio ahora'));
    }
    const cel = net?.cellular ?? null;
    if (cel && a.network !== 'mobile') {
      const detalle = [cel.operador, cel.apn ? `APN ${cel.apn}` : '', cel.dataMB != null ? `${cel.dataMB} MB usados` : ''].filter(Boolean).join(' · ');
      row.append(cel.enabled
        ? chip('is-ok', 'signal', `Celular en respaldo${cel.operador ? ` · ${cel.operador}` : ''}`, `${detalle} (el panel no informa la señal)`)
        : chip('is-warn', 'signal', 'Celular deshabilitado', detalle));
    }
    for (const i of net?.isup ?? []) {
      row.append(i.registered
        ? chip('is-ok', 'radio', 'ISUP registrado', `${i.server} · canal directo al receptor`)
        : chip('is-bad', 'radio', 'ISUP sin registrar', `${i.server} · el canal directo al receptor no está registrado`));
    }
    if (a.faults > 0) row.append(chip('is-warn', 'alert', `${a.faults} ${a.faults === 1 ? 'falla' : 'fallas'}`));
    if (a.tamper) row.append(chip('is-bad', 'shield', 'Sabotaje del panel'));
    return row;
  };

  const armingBlock = (p: MiguelPanel, a: Arming | null, net: PanelNet | null, error: string | null, at: string): HTMLElement => {
    const box = el('div', 'gv-mg-card');
    box.append(el('strong', '', p.nombre || p.id), el('small', 'gv-mg-muted', ` · ${p.modelo}`));
    if (!a) {
      box.append(el('p', 'gv-mg-warn', error ?? 'Sin dato de armado.'));
      return box;
    }
    box.append(health(a, net));
    const areas = el('ul', 'gv-mg-areas');
    for (const area of a.areas) {
      const li = el('li', area.alarm ? 'gv-mg-alarm' : area.arming === 'disarm' ? 'gv-mg-disarm' : 'gv-mg-armed');
      li.append(el('span', '', area.name), el('b', '', area.alarm ? 'EN ALARMA' : armingText(area.arming)));
      areas.append(li);
    }
    box.append(areas);
    const facts: string[] = [];
    if (a.alarmZones.length) facts.push(`En alarma: ${a.alarmZones.join(', ')}`);
    if (a.openZones.length) facts.push(`Abiertas: ${a.openZones.join(', ')}`);
    if (a.bypassed.length) facts.push(`Anuladas: ${a.bypassed.join(', ')}`);
    if (a.offlineZones.length) facts.push(`Sin comunicación: ${a.offlineZones.join(', ')}`);
    if (a.faultyZones.length) facts.push(`Averiadas: ${a.faultyZones.join(', ')}`);
    if (a.tamperedZones.length) facts.push(`Sabotaje en zonas: ${a.tamperedZones.join(', ')}`);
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

    const [armS, armB] = section('Estado de armado', 'shield', 'gv-mg-ico-arm');
    const mine = paneles.ok ? panelsOf(paneles.data, number) : [];
    const hik = mine.filter((p) => p.marca === 'hpp');
    if (mine.length === 0) armB.append(el('p', 'gv-mg-muted', paneles.ok ? 'Miguel no tiene paneles para esta cuenta.' : 'Sin datos de paneles.'));
    for (const p of mine.filter((x) => x.marca !== 'hpp')) armB.append(el('p', 'gv-mg-muted', `${p.nombre || p.id} (${p.modelo || p.marca}): Miguel no da el estado de armado de esta marca por la API.`));
    for (const p of hik) {
      const [r, n] = await Promise.all([miguel('GET', `/api/hpp/panel/${p.id}`), miguel('GET', `/api/hpp/panel/${p.id}/network`)]);
      if (shownFor !== number) return;
      armB.append(
        armingBlock(
          p,
          r.ok ? parseArming(r.data) : null,
          n.ok ? parseNet(n.data) : null,
          r.ok ? null : r.error ?? 'Miguel no respondió: el estado puede no ser el actual.',
          new Date().toISOString(),
        ),
      );
    }
    body.append(armS);
    const eq = equipos.ok ? parseEquipos(equipos.data) : [];

    if (ficha.ok) {
      const [s, b] = section('Ficha', 'clipboard', 'gv-mg-ico-ficha');
      b.append(fichaBlock(parseFicha(ficha.data)));
      body.append(s);
    }
    if (eq.length) {
      const [s, b] = section(`Equipos (${eq.length})`, 'router', 'gv-mg-ico-eq');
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
    const tab = el('button', `${model?.className ?? ''} ${TAB_CLASS}`.trim());
    tab.type = 'button';
    tab.append(icon('bot'), document.createTextNode('Miguel'));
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

  return {
    setEnabled(on) {
      enabled = on;
      if (on && !stop) {
        stop = watchDom(scan, { delayMs: 300, fallbackMs: 3000, routes: ACCOUNT_ROUTE, name: 'miguel' });
      } else if (!on && stop) {
        stop();
        stop = null;
        close();
        document.querySelector(`.${TAB_CLASS}`)?.remove();
      }
    },
    scan,
  };
}
