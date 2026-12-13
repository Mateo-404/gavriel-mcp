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
  MIGUEL_KEY,
  ago,
  armingText,
  panelsOf,
  parseArming,
  parseEquipos,
  parseFicha,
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

    const [armS, armB] = section('Estado de armado', 'shield', 'gv-mg-ico-arm');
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
