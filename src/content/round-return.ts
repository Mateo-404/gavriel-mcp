/**
 * Aviso «Volver a la ronda»: mientras hay una ronda de llamadas en curso y el operador está en otra pantalla (panel, otra
 * cuenta, Tickets…), un aviso chico arriba al centro (el hueco libre de la barra superior de Gavriel, sin tapar el menú
 * lateral ni el teléfono) con el estado, la cuenta y el avance. «Volver» lleva a la cuenta.
 *
 * Volver NUNCA recarga la página (una recarga cortaría la llamada y borraría lo que no se guardó): se navega dentro de la
 * aplicación con el historial (`pushState` + `popstate`, lo que escucha el enrutador de Gavriel; verificado en vivo).
 * La «×» lo oculta hasta que volvés a esa cuenta; al salir otra vez reaparece.
 */
import { ATTR } from '../shared/html-attrs';
import type { RoundProgress } from '../shared/call-round';
import { MAX_ROUNDS } from '../shared/call-round';
import { accountUrl } from '../shared/notification';

export interface ActiveRoundView extends RoundProgress {
  id: string;
  /** Nombre de la cuenta guardado con la ronda (sobrevive a una recarga). */
  name?: string | null;
  /** La llamada que marcó la ronda sigue marcada como «llamando». */
  calling: boolean;
}

export interface RoundReturnDeps {
  active: () => ActiveRoundView | null;
  currentAccountId: () => string | null;
  accountName: (id: string) => string | undefined;
  isCalling: () => boolean;
  dismiss: () => void;
  say: (message: string) => void;
  /** Navega dentro de la aplicación, sin recargar. */
  navigate?: (url: string) => void;
}

export interface RoundReturn {
  update: () => void;
  /** Para pruebas: vuelve a la cuenta de la ronda. */
  goBack: () => void;
}

/** Navegación dentro de la aplicación: lo mismo que hace el enrutador al tocar un enlace, sin recargar. */
export function spaNavigate(url: string): void {
  const prev = history.state as { idx?: unknown } | null;
  const state = typeof prev?.idx === 'number' ? { usr: null, key: Math.random().toString(36).slice(2, 10), idx: prev.idx + 1 } : null;
  history.pushState(state, '', url);
  window.dispatchEvent(new PopStateEvent('popstate', { state }));
}

type State = 'calling' | 'waiting' | 'done';

const SVG = 'http://www.w3.org/2000/svg';
/** Ícono de trazo (24×24, como los de Gavriel). */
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
  let box: HTMLDivElement | undefined;
  let parts: { go: HTMLButtonElement; label: HTMLElement; name: HTMLElement; count: HTMLElement } | undefined;
  let target: string | null = null;

  const goBack = (): void => {
    if (!target) return;
    try {
      navigate(accountUrl(target));
    } catch {
      deps.say('No pude volver a la cuenta: abrila desde el panel');
    }
  };

  const build = (): void => {
    box = el('div', 'gv-rr');
    box.setAttribute(ATTR.hint, '');
    box.setAttribute('role', 'status');
    box.hidden = true;
    const dot = el('span', 'gv-rr-dot');
    dot.setAttribute('aria-hidden', 'true');
    const label = el('span', 'gv-rr-label');
    const name = el('span', 'gv-rr-name');
    const count = el('span', 'gv-rr-count');
    const go = el('button', 'gv-rr-go');
    go.type = 'button';
    go.append(icon(BACK, 'gv-rr-icon'), el('span', '', 'Volver'));
    go.addEventListener('click', goBack);
    const close = el('button', 'gv-rr-x');
    close.type = 'button';
    close.title = 'Ocultar hasta volver a la cuenta';
    close.setAttribute('aria-label', 'Ocultar el aviso de la ronda hasta volver a la cuenta');
    close.append(icon(CLOSE, 'gv-rr-icon'));
    close.addEventListener('click', () => deps.dismiss());
    box.append(dot, label, name, count, go, close);
    parts = { go, label, name, count };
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
    const { go, label, name, count } = parts!;

    const state: State = round.calling && deps.isCalling() ? 'calling' : round.finished ? 'done' : 'waiting';
    const account = round.name ?? deps.accountName(round.id) ?? 'Cuenta de la ronda';
    const what = state === 'calling' ? 'Llamando' : state === 'done' ? 'Ronda terminada' : `Ronda ${round.round}/${MAX_ROUNDS}`;
    setText(label, what);
    setText(name, account);
    setText(count, state === 'done' ? '' : `${round.done}/${round.total}`);
    if (box!.dataset.state !== state) box!.dataset.state = state;
    if (box!.dataset.round !== String(round.round)) box!.dataset.round = String(round.round);
    const title = `Volver a ${account} · ${what} · ${round.done} de ${round.total} llamados`;
    if (go.title !== title) {
      go.title = title;
      go.setAttribute('aria-label', title);
    }
    if (box!.hidden) box!.hidden = false;
  };

  return { update, goBack };
}
