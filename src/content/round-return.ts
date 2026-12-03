/**
 * «Volver a la ronda»: mientras hay una ronda de llamadas en curso y el operador está en otra pantalla (panel, otra cuenta,
 * Tickets…), una pastilla arriba al centro (el hueco libre de la barra superior de Gavriel, sin tapar el menú lateral ni el
 * teléfono) muestra de qué cuenta es, cómo va y si la llamada sigue. Tocarla vuelve a la cuenta.
 *
 * Volver NO recarga la página (recargar cortaría una llamada en curso): se navega dentro de la aplicación con el historial
 * (`pushState` + `popstate`, lo que escucha el enrutador de Gavriel; verificado en vivo). Solo si eso no llevó a la cuenta y NO
 * hay llamada, se abre la dirección de la cuenta de la forma común. La «×» deja de mostrarla (los conteos no se tocan).
 */
import type { RoundProgress } from '../shared/call-round';
import { MAX_ROUNDS } from '../shared/call-round';
import { accountUrl } from '../shared/notification';

export interface ActiveRoundView extends RoundProgress {
  id: string;
  /** La llamada que marcó la ronda sigue marcada como «llamando». */
  calling: boolean;
}

export interface RoundReturnDeps {
  active: () => ActiveRoundView | null;
  currentAccountId: () => string | null;
  accountName: (id: string) => string | undefined;
  isCalling: () => boolean;
  dismiss: () => void;
  /** ¿Se ve la pantalla de una cuenta? (para saber si la navegación sin recargar funcionó). */
  arrived: () => boolean;
  say: (message: string) => void;
  /** Navega dentro de la aplicación, sin recargar. */
  navigate?: (url: string) => void;
  /** Recarga completa (solo sin llamada). */
  assign?: (url: string) => void;
  /** Cuánto esperar a que la aplicación muestre la cuenta antes del respaldo (ms). */
  settleMs?: number;
}

export interface RoundReturn {
  update: () => void;
  /** Para pruebas: vuelve a la cuenta de la ronda. */
  goBack: () => Promise<void>;
}

/** Hasta cuántos contactos se dibujan como segmentos; con más, solo el número. */
const MAX_SEGMENTS = 10;

/** Navegación dentro de la aplicación: lo mismo que hace el enrutador al tocar un enlace, sin recargar. */
export function spaNavigate(url: string): void {
  const prev = history.state as { idx?: unknown } | null;
  const state = typeof prev?.idx === 'number' ? { usr: null, key: Math.random().toString(36).slice(2, 10), idx: prev.idx + 1 } : null;
  history.pushState(state, '', url);
  window.dispatchEvent(new PopStateEvent('popstate', { state }));
}

type State = 'calling' | 'waiting' | 'next-round' | 'done';

const SVG = 'http://www.w3.org/2000/svg';
/** Ícono de trazo (24×24, estilo de los íconos de Gavriel). */
function icon(paths: string[], className: string): SVGSVGElement {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', className);
  for (const d of paths) {
    const path = document.createElementNS(SVG, 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
}
const PHONE =
  'M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z';
const BACK = ['M9 14 4 9l5-5', 'M4 9h10.5a5.5 5.5 0 0 1 0 11H11'];
const CLOSE = ['M18 6 6 18', 'm6 6 12 12'];

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};
const setText = (node: Element, text: string): void => {
  if (node.textContent !== text) node.textContent = text;
};

export function createRoundReturn(deps: RoundReturnDeps): RoundReturn {
  const navigate = deps.navigate ?? spaNavigate;
  const assign = deps.assign ?? ((url: string) => location.assign(url));
  let box: HTMLDivElement | undefined;
  let parts: { main: HTMLButtonElement; status: HTMLElement; name: HTMLElement; count: HTMLElement; track: HTMLElement } | undefined;
  let target: string | null = null;
  let going = false;

  const goBack = async (): Promise<void> => {
    const id = target;
    if (!id || going) return;
    going = true;
    try {
      const url = accountUrl(id);
      navigate(url);
      await new Promise((resolve) => setTimeout(resolve, deps.settleMs ?? 1500));
      // Si la aplicación no tomó la navegación (la URL cambió pero la pantalla no), se abre de la forma común, solo sin llamada
      if (deps.currentAccountId() === id && deps.arrived()) return;
      if (deps.isCalling()) return deps.say('No pude volver sin recargar: terminá la llamada y tocá de nuevo');
      assign(url);
    } finally {
      going = false;
    }
  };

  const build = (): void => {
    box = el('div', 'gv-rr');
    box.setAttribute('data-gv-hint', '');
    box.setAttribute('role', 'region');
    box.setAttribute('aria-label', 'Ronda de llamadas en curso');
    box.hidden = true;

    const main = el('button', 'gv-rr-main');
    main.type = 'button';
    const badge = el('span', 'gv-rr-badge');
    badge.append(icon([PHONE], 'gv-rr-phone'));
    const text = el('span', 'gv-rr-text');
    const status = el('span', 'gv-rr-status');
    const name = el('span', 'gv-rr-name');
    text.append(status, name);
    const progress = el('span', 'gv-rr-progress');
    const track = el('span', 'gv-rr-track');
    const count = el('span', 'gv-rr-count');
    progress.append(track, count);
    const cta = el('span', 'gv-rr-cta');
    cta.append(icon(BACK, 'gv-rr-back'), el('span', '', 'Volver'));
    main.append(badge, text, progress, cta);
    main.addEventListener('click', () => void goBack());

    const close = el('button', 'gv-rr-x');
    close.type = 'button';
    close.title = 'Ocultar (la ronda se conserva)';
    close.setAttribute('aria-label', 'Ocultar el aviso de la ronda (la ronda se conserva)');
    close.append(icon(CLOSE, 'gv-rr-xicon'));
    close.addEventListener('click', () => deps.dismiss());

    box.append(main, close);
    parts = { main, status, name, count, track };
  };

  /** Un segmento por contacto de la ronda: llenos los ya llamados en esta ronda. */
  const paintTrack = (track: HTMLElement, done: number, total: number): void => {
    const segments = total <= MAX_SEGMENTS ? total : 0;
    while (track.childElementCount > segments) track.lastElementChild!.remove();
    while (track.childElementCount < segments) track.append(el('i', ''));
    [...track.children].forEach((seg, i) => seg.classList.toggle('gv-on', i < done));
    track.hidden = segments === 0;
  };

  const update = (): void => {
    const round = deps.active();
    if (!round || deps.currentAccountId() === round.id) {
      target = null;
      if (box) box.hidden = true;
      return;
    }
    target = round.id;
    if (!box) build();
    if (!box!.isConnected) document.body.append(box!); // React pudo limpiar el body
    const { main, status, name, count, track } = parts!;

    const state: State = round.calling && deps.isCalling() ? 'calling' : round.finished ? 'done' : round.roundComplete ? 'next-round' : 'waiting';
    const account = deps.accountName(round.id) ?? 'Cuenta de la ronda';
    const statusText =
      state === 'calling' ? 'Llamando' : state === 'done' ? 'Ronda terminada' : state === 'next-round' ? `Sigue la ronda ${round.round + 1}` : 'Ronda en espera';
    setText(status, `${statusText} · Ronda ${round.round} de ${MAX_ROUNDS}`);
    setText(name, account);
    setText(count, `${round.done}/${round.total}`);
    paintTrack(track, round.done, round.total);
    if (box!.dataset.state !== state) box!.dataset.state = state;
    if (box!.dataset.round !== String(round.round)) box!.dataset.round = String(round.round);
    const label = `Volver a ${account}: ${statusText.toLowerCase()}, ronda ${round.round} de ${MAX_ROUNDS}, ${round.done} de ${round.total} llamados`;
    if (main.getAttribute('aria-label') !== label) {
      main.setAttribute('aria-label', label);
      main.title = label;
    }
    if (box!.hidden) box!.hidden = false;
  };

  return { update, goBack };
}
