/**
 * Candado junto al nombre de la cuenta (barra superior de Gavriel): armada en naranja (candado cerrado), desarmada en azul
 * (candado abierto), parcial en naranja con el candado abierto, disparada en rojo y sin dato en gris. Colores Okabe-Ito
 * (aptos para daltonismo). Está SIEMPRE en la cuenta. De dónde sale, en orden:
 *   1. El armado de los paneles Hik de la cuenta en Miguel (solo lectura, con caché en el fondo; cada 30 s).
 *   2. Si Miguel no lo da (Paradox, DSC, sin panel Hik o sin Miguel): el último evento de armado o desarmado de la cuenta,
 *      de los que ya pidió la página (shared/arm-events.ts; ningún pedido nuevo).
 *   3. Si no hay ninguno de los dos: gris, «sin dato» (nunca se inventa).
 * Va como hermano del título (no se toca el texto de React).
 */
import { ATTR } from '../shared/html-attrs';
import type { AccountEvent } from '../shared/account-events';
import { lastArmEvent } from '../shared/arm-events';
import { LOCK_TEXT, type LockState, lockState, panelsOf, parseArming } from '../shared/miguel';
import { miguel } from './miguel-client';
import { guard, watchDom } from './runtime';

const REFRESH_MS = 30_000;
const TITLE = '.layout-topbar h1';
const SVG_NS = 'http://www.w3.org/2000/svg';
/** Candado de lucide (el mismo juego de íconos de Gavriel), cerrado y abierto. */
const SHACKLE: Readonly<Record<'closed' | 'open', string>> = { closed: 'M7 11V7a5 5 0 0 1 10 0v4', open: 'M7 11V7a5 5 0 0 1 9.9-1' };

interface Deps {
  accountNumber: () => string | null;
  configured: () => Promise<boolean>;
  /** Eventos de la cuenta abierta que ya pidió la página. */
  events: () => readonly AccountEvent[];
}

export interface MiguelLock {
  setEnabled: (on: boolean) => void;
}

/** Armado parcial: casa con chimenea y una persona, el dibujo de Gavriel para CLA y CLP (fa-house-chimney-user), con trazo. */
const HOME_PATHS = ['M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z', 'M16 6.3V4h3v4.8', 'M8.5 21v-1a3.5 3.5 0 0 1 7 0v1'];

function lockIcon(state: LockState): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', width: '18', height: '18', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })) svg.setAttribute(k, v);
  if (state === 'partial') {
    for (const d of HOME_PATHS) {
      const p = document.createElementNS(SVG_NS, 'path');
      p.setAttribute('d', d);
      svg.append(p);
    }
    const head = document.createElementNS(SVG_NS, 'circle');
    for (const [k, v] of Object.entries({ cx: '12', cy: '13', r: '2' })) head.setAttribute(k, v);
    svg.append(head);
    return svg;
  }
  const body = document.createElementNS(SVG_NS, 'rect');
  for (const [k, v] of Object.entries({ x: '3', y: '11', width: '18', height: '11', rx: '2', ry: '2' })) body.setAttribute(k, v);
  const shackle = document.createElementNS(SVG_NS, 'path');
  shackle.setAttribute('d', SHACKLE[state === 'armed' || state === 'alarm' ? 'closed' : 'open']);
  svg.append(body, shackle);
  return svg;
}

export function createMiguelLock({ accountNumber, configured, events }: Deps): MiguelLock {
  let stopWatch: (() => void) | null = null;
  let shownFor: string | null = null;
  let state: LockState | null = null;
  let checkedAt = 0;
  let loading = false;
  let node: HTMLElement | null = null;

  let painted = '';
  const paint = (): void => {
    // En el celular el título de la cuenta es el del encabezado propio (mobile-account.ts): el candado va al lado del nombre
    // En el celular va primero en el renglón de la clave (el número quedó a la derecha del nombre)
    const meta = document.querySelector<HTMLElement>('.gv-mhead-meta');
    const title = meta ?? document.querySelector<HTMLElement>(TITLE);
    if (!title || !shownFor) return void node?.remove();
    // Miguel manda; si no tiene el dato, el último evento de armado o desarmado; si tampoco, sin dato
    const byEvent = state && state !== 'unknown' ? null : lastArmEvent(events());
    const shown: LockState = state && state !== 'unknown' ? state : byEvent?.state ?? 'unknown';
    const when = byEvent ? new Date(byEvent.at).toLocaleString('es-AR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
    const source = state && state !== 'unknown' ? 'estado del panel en Miguel' : byEvent ? `último evento: ${byEvent.label}, ${when}` : 'sin eventos de armado ni estado en Miguel';
    node ??= document.createElement('span');
    const key = `${shown}|${source}`;
    if (key !== painted) {
      painted = key;
      node.className = `gv-lock gv-lock-${shown}`;
      node.setAttribute(ATTR.hint, '');
      node.setAttribute('role', 'img');
      node.setAttribute('aria-label', LOCK_TEXT[shown]);
      node.title = `${LOCK_TEXT[shown]} (${source})`;
      node.replaceChildren(lockIcon(shown));
    }
    if (meta) { if (meta.firstElementChild !== node) meta.prepend(node); }
    else if (node.previousElementSibling !== title) title.after(node);
  };

  const load = async (n: string): Promise<void> => {
    loading = true;
    try {
      if (!(await configured())) return void ((state = null), (checkedAt = Date.now()));
      const paneles = await miguel('GET', '/api/paneles');
      const hik = paneles.ok ? panelsOf(paneles.data, n).filter((p) => p.marca === 'hpp') : [];
      const arms = await Promise.all(hik.map(async (p) => {
        const r = await miguel('GET', `/api/hpp/panel/${p.id}`);
        return r.ok ? parseArming(r.data) : null;
      }));
      if (shownFor !== n) return;
      state = hik.length ? lockState(arms) : null; // sin panel Hik: queda el último evento (paint)
      checkedAt = Date.now();
    } finally {
      loading = false;
      paint();
    }
  };

  const scan = guard('miguel-lock', (): void => {
    const n = /\/account-analysis/.test(location.pathname) ? accountNumber() : null;
    if (n !== shownFor) {
      shownFor = n;
      state = null;
      checkedAt = 0;
      painted = '';
    }
    if (!n) return void node?.remove();
    paint();
    if (!loading && !document.hidden && Date.now() - checkedAt > REFRESH_MS) load(n).catch(() => {});
  });

  let timer: number | undefined;
  return {
    setEnabled(on) {
      if (on && !stopWatch) {
        stopWatch = watchDom(scan, { delayMs: 300, fallbackMs: 5000, name: 'miguel-lock' });
        timer = window.setInterval(scan, REFRESH_MS);
        document.addEventListener('visibilitychange', scan);
        scan();
      } else if (!on && stopWatch) {
        stopWatch();
        stopWatch = null;
        clearInterval(timer);
        document.removeEventListener('visibilitychange', scan);
        node?.remove();
      }
    },
  };
}
