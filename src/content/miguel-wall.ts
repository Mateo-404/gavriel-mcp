/**
 * Pared de cámaras (F en la cuenta): todas las cámaras del grabador de la cuenta, en vivo, a pantalla completa, con el video
 * de la app operador de Miguel (la misma vista que «Video» de Miguel). F de nuevo, Esc o «Volver» regresan a la cuenta.
 *
 * - Cada cuadro es un canvas que recibe los cuadros ya decodificados (`streamFrames`) y llena todo su lugar (`cover`: sin
 *   franjas negras aunque la resolución no coincida con la forma del cuadro).
 * - Clic en un cuadro (o su número, 1–9): ese video solo, más grande y con más cuadros por segundo; Esc lo devuelve a la
 *   pared y F cierra todo. Con un solo cuadro abierto los demás se cierran (no se baja video que nadie mira).
 * - Cuadros por segundo según cuántas cámaras hay: con muchas, menos por cuadro (el costo es decodificar y pintar).
 * - Un canal que el grabador no entrega a tiempo se reintenta solo (3 veces, cada 5 s) y después queda «Sin señal».
 * - Pestaña oculta: se corta todo el video y vuelve al mostrarla.
 */
import { ATTR } from '../shared/html-attrs';
import { streamFrames } from './miguel-client';

const GAP = 4;

/** Espera entre reintentos como la app operador de Miguel: 2, 4, 8, 16 y después cada 30 s, ±20 % para no reintentar todas juntas. */
export const retryDelay = (attempt: number, random = Math.random): number => Math.round(Math.min(30, 2 * 2 ** Math.max(0, attempt)) * (0.8 + random() * 0.4) * 1000);

export interface Wall {
  /** Tecla con la pared abierta (F, Esc, 1–9). true si la consumió. */
  onKey: (event: KeyboardEvent) => boolean;
  close: () => void;
}

/** Una cámara de la pared: grabador, canal y rótulo. */
export interface WallCamera {
  serial: string;
  channel: number;
  label: string;
}

export interface WallOptions {
  cameras: readonly WallCamera[];
  title: string;
  onClose: () => void;
}

/** Cuadros por segundo de cada cuadro según cuántos hay en pantalla. */
export const wallFps = (cameras: number, focused: boolean): number => (focused ? 10 : cameras <= 4 ? 8 : cameras <= 9 ? 5 : 3);

/**
 * Columnas y tamaño de cada cuadro para que las cámaras se vean ENTERAS (sin recorte ni franjas): cada cuadro tiene la forma
 * del video (`ratio` = ancho/alto) y se elige la cantidad de columnas que da los cuadros más grandes dentro del espacio.
 */
export function wallFit(cameras: number, width: number, height: number, ratio: number, gap = 0): { cols: number; w: number; h: number } {
  let best = { cols: 1, w: 0, h: 0 };
  for (let cols = 1; cols <= Math.max(1, cameras); cols++) {
    const rows = Math.ceil(cameras / cols);
    const w = Math.min((width - gap * (cols - 1)) / cols, ((height - gap * (rows - 1)) / rows) * ratio);
    if (w > best.w) best = { cols, w, h: w / ratio };
  }
  return { cols: best.cols, w: Math.floor(best.w), h: Math.floor(best.h) };
}

/** Columnas de la pared para esa cantidad de cámaras (la grilla más cuadrada que entra). */
export const wallColumns = (cameras: number): number => (cameras <= 1 ? 1 : cameras <= 4 ? 2 : cameras === 9 ? 3 : 4);

const make = <K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
};

interface Cell {
  serial: string;
  channel: number;
  figure: HTMLElement;
  canvas: HTMLCanvasElement;
  status: HTMLElement;
  stop: (() => void) | null;
  retry: number | undefined;
  tries: number;
}

export function openWall({ cameras, title, onClose }: WallOptions): Wall {
  const channels = cameras.length;
  const root = make('div', 'gv-wall');
  root.setAttribute(ATTR.hint, '');
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true');
  root.setAttribute('aria-label', `Cámaras en vivo de ${title}`);
  const head = make('header', 'gv-wall-head');
  const back = make('button', 'gv-wall-back', '← Volver');
  back.type = 'button';
  const heading = make('h2', '', title);
  const hint = make('span', 'gv-wall-hint', 'F: volver · clic o 1–9: una sola · Esc: atrás');
  head.append(back, heading, hint);
  const grid = make('div', 'gv-wall-grid');
  root.append(head, grid);

  const cells: Cell[] = [];
  let focused: Cell | null = null;
  let closed = false;
  let fullscreen = false;
  let ratio = 16 / 9;

  const stopCell = (c: Cell): void => {
    clearTimeout(c.retry);
    c.stop?.();
    c.stop = null;
  };

  const startCell = (c: Cell): void => {
    stopCell(c);
    const ctx = c.canvas.getContext('2d');
    if (!ctx) return;
    c.figure.classList.remove('off');
    c.status.textContent = 'Conectando…';
    c.stop = streamFrames(
      c.serial,
      c.channel,
      wallFps(focused ? 1 : channels, focused === c),
      (bmp) => {
        if (c.canvas.width !== bmp.width || c.canvas.height !== bmp.height) {
          c.canvas.width = bmp.width;
          c.canvas.height = bmp.height;
          if (Math.abs(bmp.width / bmp.height - ratio) > 0.01) {
            ratio = bmp.width / bmp.height;
            layout();
          }
        }
        ctx.drawImage(bmp, 0, 0);
        bmp.close();
        if (c.status.textContent) c.status.textContent = '';
        c.tries = 0;
      },
      (message) => {
        stopCell(c);
        c.figure.classList.add('off');
        c.status.textContent = `Reintentando… (${message})`;
        c.retry = window.setTimeout(() => startCell(c), retryDelay(c.tries++)); // sin tope: una central reconecta siempre
      },
    );
  };

  const layout = (): void => {
    const visible = focused ? [focused] : cells;
    const fit = wallFit(visible.length, grid.clientWidth || window.innerWidth, grid.clientHeight || window.innerHeight - 40, ratio, GAP);
    grid.style.setProperty('--cols', String(fit.cols));
    grid.style.setProperty('--cw', `${fit.w}px`);
    grid.style.setProperty('--ch', `${fit.h}px`);
    for (const c of cells) {
      c.figure.hidden = focused !== null && focused !== c;
      c.figure.classList.toggle('focus', focused === c);
    }
  };

  /** Una sola cámara (más cuadros por segundo; las demás se cierran) o de nuevo todas. */
  const focus = (c: Cell | null): void => {
    focused = c;
    layout();
    for (const x of cells) {
      x.tries = 0;
      if (c && x !== c) stopCell(x);
      else startCell(x); // la elegida reinicia con más cuadros por segundo; al volver, todas a los de la pared
    }
  };

  for (const cam of cameras) {
    const figure = make('figure', 'gv-wall-cell');
    const canvas = make('canvas');
    const caption = make('figcaption', '', cam.label);
    const status = make('div', 'gv-wall-status');
    figure.append(canvas, caption, status);
    const cell: Cell = { serial: cam.serial, channel: cam.channel, figure, canvas, status, stop: null, retry: undefined, tries: 0 };
    figure.addEventListener('click', () => focus(focused === cell ? null : cell));
    cells.push(cell);
    grid.append(figure);
  }

  const close = (): void => {
    if (closed) return;
    closed = true;
    for (const c of cells) stopCell(c);
    document.removeEventListener('visibilitychange', onVisibility);
    document.removeEventListener('fullscreenchange', onFullscreen);
    window.removeEventListener('resize', layout);
    root.remove();
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    onClose();
  };

  const onVisibility = (): void => {
    if (document.hidden) for (const c of cells) stopCell(c);
    else for (const c of cells) if (!focused || focused === c) startCell(c);
  };
  // Esc con pantalla completa: Chrome sale de la pantalla completa y no entrega la tecla; la pared se cierra con ella
  const onFullscreen = (): void => {
    if (fullscreen && !document.fullscreenElement) close();
  };
  document.addEventListener('visibilitychange', onVisibility);
  document.addEventListener('fullscreenchange', onFullscreen);
  window.addEventListener('resize', layout);
  back.addEventListener('click', close);

  document.body.append(root);
  layout();
  for (const c of cells) startCell(c);
  back.focus({ preventScroll: true });
  // Pantalla completa real (hace falta el gesto de la tecla que la abrió); si no se puede, la pared igual cubre la página
  void root
    .requestFullscreen?.({ navigationUI: 'hide' })
    .then(() => (fullscreen = true))
    .catch(() => undefined);

  return {
    close,
    onKey(event) {
      if (closed) return false;
      const plain = !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;
      if (plain && event.code === 'KeyF') {
        event.preventDefault();
        close();
        return true;
      }
      if (plain && event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        focused ? focus(null) : close();
        return true;
      }
      const n = plain && /^[1-9]$/.test(event.key) ? Number(event.key) : 0;
      if (n && cells[n - 1]) {
        event.preventDefault();
        focus(focused === cells[n - 1] ? null : cells[n - 1]!);
        return true;
      }
      return false;
    },
  };
}
