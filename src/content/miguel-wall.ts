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
import type { AccountEvent } from '../shared/account-events';
import { type EventTone, eventLine, eventTone, freshEvents, isOpenEvent, pendingText } from '../shared/wall-events';
import { ATTR } from '../shared/html-attrs';
import { type VideoSrc, absent, stillLabel } from '../shared/miguel-video';
import { fillScreen, isNoSignal } from '../shared/wall-layout';
import { type Frame, framePainter, frameSize, streamFrames } from './miguel-client';

const GAP = 4;

/** Espera entre reintentos como la app operador de Miguel: 2, 4, 8, 16 y después cada 30 s, ±20 % para no reintentar todas juntas. */
/** Reintentos con la cámara en su lugar (último cuadro + «Reconectando…») antes de sacarla de la grilla: ~0,5 + 2 + 4 + 8 s. */
const RECONNECT_IN_PLACE = 4;
/** Separación entre el arranque de dos cámaras de la pared. */
export const STAGGER_MS = 350;
export const retryDelay = (attempt: number, random = Math.random): number => Math.round(Math.min(30, 2 * 2 ** Math.max(0, attempt)) * (0.8 + random() * 0.4) * 1000);

export interface Wall {
  /** Tecla con la pared abierta (F, Esc, 1–9). true si la consumió. */
  onKey: (event: KeyboardEvent) => boolean;
  close: () => void;
}

/** Una cámara de la pared: de qué marca y equipo viene, y su rótulo. */
const TONE_ICON: Readonly<Record<EventTone, string>> = { alarm: '⚠', trouble: '!', info: 'i' };

export interface WallCamera {
  src: VideoSrc;
  label: string;
}

export interface WallOptions {
  /** La lista, o la promesa de la lista: la pared se abre al instante (con «Conectando…») y las cámaras entran al llegar. */
  cameras: readonly WallCamera[] | Promise<readonly WallCamera[]>;
  /** Las que faltaban cuando llegó `cameras` (otras marcas, más lentas): se suman al final. */
  more?: Promise<readonly WallCamera[]>;
  title: string;
  onClose: () => void;
  /** No llegó ninguna cámara (o falló la lista): la pared ya se cerró sola. */
  onEmpty?: () => void;
  /** Eventos de la cuenta (los que ya pidió la página) para avisar los nuevos sin tapar las cámaras (shared/wall-events.ts). */
  events?: { list: () => readonly AccountEvent[]; watch: (fn: () => void) => () => void };
}

/**
 * ¿HD? Con cuadros grandes (4 o menos, o la cámara agrandada) sí; con más, la versión liviana de Miguel (¼ de los píxeles).
 * `localStorage['gv-wall-quality']` = 'hd' o 'sd' lo fija para diagnosticar.
 */
export function wantHd(cameras: number, focused: boolean): boolean {
  let forced: string | null = null;
  try {
    forced = localStorage.getItem('gv-wall-quality');
  } catch {
    /* sin localStorage */
  }
  if (forced === 'hd' || forced === 'sd') return forced === 'hd';
  return focused || cameras <= 4;
}

/** Cuadros por segundo de cada cuadro según cuántos hay en pantalla. */
export const wallFps = (cameras: number, focused: boolean): number => (focused ? 10 : cameras <= 4 ? 8 : cameras <= 9 ? 5 : 3);

const make = <K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
};

interface Cell {
  /** Forma del video (ancho/alto) y si ya mostró imagen real (los que no, no ocupan lugar). */
  ratio: number;
  shown: boolean;
  checkedAt: number;
  src: VideoSrc;
  figure: HTMLElement;
  canvas: HTMLCanvasElement;
  status: HTMLElement;
  caption: HTMLElement;
  label: string;
  stop: (() => void) | null;
  retry: number | undefined;
  tries: number;
  /** Miguel dijo que no (403): motivo, sin reintentos. */
  denied?: string;
  /** Caída general: espera sin reintentar mientras una sola cámara (la sonda) prueba. */
  parked?: boolean;
}

const BLANK_RETRY_MS = 60_000;
let thumbCtx: CanvasRenderingContext2D | null | undefined;
/** ¿El cuadro es el «sin video» del grabador? (miniatura de 32×18) */
function blank(bmp: Frame): boolean {
  if (thumbCtx === undefined) {
    const t = document.createElement('canvas');
    t.width = 32;
    t.height = 18;
    thumbCtx = t.getContext('2d', { willReadFrequently: true });
  }
  if (!thumbCtx?.getImageData) return false;
  thumbCtx.drawImage(bmp, 0, 0, 32, 18);
  return isNoSignal(thumbCtx.getImageData(0, 0, 32, 18).data);
}

export function openWall({ cameras, more, title, onClose, onEmpty, events }: WallOptions): Wall {
  let channels = 0;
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
  const empty = make('div', 'gv-wall-empty', 'Conectando con las cámaras…');
  grid.append(empty);
  let emptyTimer: number | undefined;
  /**
   * Caída general (Miguel no da video de ninguna, visto el 16/12/2026): en vez de 16 cámaras reintentando, prueba una sola
   * (la sonda) con su espera creciente; las demás esperan. Al primer cuadro de cualquiera, arrancan todas (escalonadas).
   */
  let probe: Cell | null = null;
  const OUTAGE_TEXT = 'Miguel no está dando video ahora. Se reintenta solo…';

  const stopCell = (c: Cell): void => {
    clearTimeout(c.retry);
    c.stop?.();
    c.stop = null;
  };

  /** Oculta un cuadro (sin video o sin conexión) y reacomoda los demás. */
  const hide = (c: Cell): void => {
    if (!c.shown) return;
    c.shown = false;
    if (focused === c) focused = null;
    layout();
  };

  const startCell = (c: Cell): void => {
    stopCell(c);
    if (c.denied) return;
    c.parked = false;
    const paint = framePainter(c.canvas);
    if (!paint) return;
    c.checkedAt = 0;
    c.stop = streamFrames(
      c.src,
      wallFps(focused ? 1 : channels, focused === c),
      (bmp) => {
        // ¿Canal sin cámara? (cuadro gris del grabador): al primer cuadro y cada 5 s, en una miniatura
        const now = Date.now();
        if (now - c.checkedAt > 5000) {
          c.checkedAt = now;
          if (blank(bmp)) {
            bmp.close();
            stopCell(c);
            hide(c);
            c.retry = window.setTimeout(() => startCell(c), BLANK_RETRY_MS); // libera el lugar; se vuelve a mirar
            return;
          }
        }
        if (c.status.textContent) c.status.textContent = ''; // llegó el video: se va el rótulo de la foto
        if (probe || cells.some((x) => x.parked)) {
          probe = null; // volvió Miguel: arrancan las que esperaban
          const waiting = cells.filter((x) => x.parked);
          for (const x of waiting) x.parked = false;
          if (empty.textContent === OUTAGE_TEXT) empty.textContent = '';
          startAll(waiting);
        }
        const [fw, fh] = frameSize(bmp);
        const r = fw / fh; // antes de pintar (después el cuadro queda cerrado)
        paint(bmp);
        c.tries = 0;
        if (!c.shown || Math.abs(r - c.ratio) > 0.01) {
          c.shown = true;
          c.ratio = r;
          layout();
        }
      },
      (message, denied) => {
        stopCell(c);
        const away = absent.wait(c.src);
        if (away) {
          hide(c); // canal sin cámara: no ocupa lugar ni conexión; se vuelve a mirar en unos minutos
          c.retry = window.setTimeout(() => startCell(c), away);
          return;
        }
        // Una cámara que ya se veía y se cortó: queda en su lugar con el último cuadro y «Reconectando…» (la grilla no salta);
        // primer reintento al medio segundo. Solo si sigue sin volver después de varios intentos deja su lugar.
        if (!denied && c.shown && c.tries < RECONNECT_IN_PLACE) {
          c.status.textContent = 'Reconectando…';
          c.retry = window.setTimeout(() => startCell(c), c.tries++ ? retryDelay(c.tries - 2) : 500);
          return;
        }
        hide(c); // sin conexión: no ocupa lugar mientras reintenta
        if (!denied && !cells.some((x) => x.shown)) {
          if (probe && probe !== c && !probe.denied) {
            c.parked = true;
            c.tries++;
            if (cells.every((x) => x.denied || x.parked || x === probe)) empty.textContent = OUTAGE_TEXT;
            return;
          }
          probe = c;
        }
        if (denied) {
          c.denied = message; // sin permiso: no se insiste
          if (cells.every((x) => x.denied)) empty.textContent = message;
          return;
        }
        c.retry = window.setTimeout(() => startCell(c), retryDelay(c.tries++)); // sin tope: una central reconecta siempre
      },
      (takenAt) => (c.status.textContent = stillLabel(takenAt, Date.now())),
      true, // la pared tiene prioridad sobre el video de fondo de los cuadros de Gavriel
      wantHd(channels, focused === c),
    );
  };

  /**
   * Arranque escalonado (como Milestone/Nx al abrir una vista): abrir 16 a la vez contra el mismo grabador por la nube de
   * Hik-Partner Pro saturaba el armado de sesiones («el equipo no devolvió video a tiempo» y 4 sin conectar). Una cada
   * STAGGER_MS, en el orden de la grilla: las primeras se ven enseguida.
   */
  const startAll = (list: Cell[]): void => {
    let i = 0;
    for (const c of list) {
      clearTimeout(c.retry);
      const away = absent.wait(c.src); // los canales que se sabe que no tienen cámara no gastan turno
      const delay = away || i++ * STAGGER_MS;
      if (delay) c.retry = window.setTimeout(() => startCell(c), delay);
      else startCell(c);
    }
  };

  /** Solo las que muestran video, en filas justificadas que llenan la pantalla (shared/wall-layout.ts). */
  const visibleCells = (): Cell[] => (focused ? [focused] : cells.filter((c) => c.shown));
  const layout = (): void => {
    const visible = visibleCells();
    // El espacio real: la ventana menos la barra de arriba (la grilla puede no estar medida todavía)
    const w = grid.clientWidth || root.clientWidth || window.innerWidth;
    const h = grid.clientHeight || root.clientHeight || window.innerHeight; // la barra flota encima: todo el alto es video
    const place = fillScreen(visible.map((c) => c.ratio), w, h, GAP); // 100 % de la pantalla, la menor deformación
    for (const c of cells) c.figure.hidden = true;
    place.forEach((p) => {
      const c = visible[p.index]!;
      c.figure.hidden = false;
      c.figure.style.cssText = `left:${p.x}px;top:${p.y}px;width:${p.w}px;height:${p.h}px`;
      c.figure.classList.toggle('focus', focused === c);
    });
    visible.forEach((c, i) => (c.caption.textContent = i < 9 && !focused ? `${i + 1} · ${c.label}` : c.label));
    empty.hidden = visible.length > 0;
  };

  /** Una sola cámara (más cuadros por segundo; las demás se cierran) o de nuevo todas. */
  const focus = (c: Cell | null): void => {
    focused = c;
    layout();
    for (const x of cells) {
      x.tries = 0;
      if (c && x !== c) stopCell(x);
      else if (!absent.wait(x.src)) startCell(x); // la elegida reinicia con más cuadros por segundo; al volver, todas a los de la pared
    }
  };

  const addCameras = (list: readonly WallCamera[]): void => {
  const added: Cell[] = [];
  channels += list.length;
  for (const cam of list) {
    const figure = make('figure', 'gv-wall-cell');
    const canvas = make('canvas');
    const caption = make('figcaption', '', cam.label);
    const status = make('div', 'gv-wall-status');
    figure.append(canvas, caption, status);
    figure.hidden = true;
    const cell: Cell = { ratio: 16 / 9, shown: false, checkedAt: 0, caption, label: cam.label, src: cam.src, figure, canvas, status, stop: null, retry: undefined, tries: 0 };
    figure.addEventListener('click', () => focus(focused === cell ? null : cell));
    cells.push(cell);
    added.push(cell);
    grid.append(figure);
  }
  clearTimeout(emptyTimer);
  emptyTimer = window.setTimeout(() => cells.every((x) => x.denied) || (empty.textContent = 'Ninguna cámara de este grabador está dando video ahora (se sigue intentando).'), 20_000);
  layout();
  if (!document.hidden && !focused) startAll(added);
  };

  // Eventos nuevos de la cuenta: una línea abajo a la izquierda que entra una vez y a los 8 s se va; queda un contador fijo
  const feed = make('div', 'gv-wall-feed');
  feed.setAttribute('role', 'status');
  feed.setAttribute('aria-live', 'polite');
  const chip = make('button', 'gv-wall-chip');
  chip.type = 'button';
  chip.hidden = true;
  chip.title = 'Volver a la cuenta';
  feed.append(chip);
  root.append(feed);
  const toast = (e: AccountEvent): void => {
    const t = make('div', `gv-wall-toast gv-tone-${eventTone(e.type)}`);
    t.append(make('span', 'gv-wall-ico', TONE_ICON[eventTone(e.type)]), make('span', '', eventLine(e)));
    feed.insertBefore(t, chip);
    const toasts = feed.querySelectorAll('.gv-wall-toast');
    if (toasts.length > 3) toasts[0]!.remove();
    window.setTimeout(() => {
      t.classList.add('gv-out');
      window.setTimeout(() => t.remove(), 400);
    }, 8000);
  };
  let stopEvents: (() => void) | undefined;
  if (events) {
    const seen = new Set<string>();
    let first = true;
    const refresh = (): void => {
      if (closed) return;
      const list = events.list();
      const fresh = freshEvents(list, seen);
      const open = list.filter(isOpenEvent);
      chip.hidden = !open.length;
      chip.textContent = pendingText(open.length);
      chip.dataset.tone = open.some((e) => eventTone(e.type) === 'alarm') ? 'alarm' : 'trouble';
      if (first) first = false; // los que ya estaban al abrir: solo el contador
      else for (const e of fresh.slice(-3)) toast(e);
    };
    refresh();
    stopEvents = events.watch(refresh);
  }

  const close = (): void => {
    if (closed) return;
    closed = true;
    stopEvents?.();
    for (const c of cells) stopCell(c);
    clearTimeout(emptyTimer);
    clearTimeout(headTimer);
    ro?.disconnect();
    document.removeEventListener('visibilitychange', onVisibility);
    document.removeEventListener('fullscreenchange', onFullscreen);
    window.removeEventListener('resize', layout);
    root.remove();
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    onClose();
  };

  const onVisibility = (): void => {
    if (document.hidden) for (const c of cells) stopCell(c);
    else startAll(cells.filter((c) => !focused || focused === c));
  };
  // Esc con pantalla completa: Chrome sale de la pantalla completa y no entrega la tecla; la pared se cierra con ella
  const onFullscreen = (): void => {
    if (fullscreen && !document.fullscreenElement) close();
    else requestAnimationFrame(layout); // la pantalla completa cambia el alto
  };
  // Barra flotante: se ve al abrir y al acercar el mouse arriba (o con el foco en «Volver»); se esconde a los 2 s
  let headTimer: number | undefined;
  const showHead = (): void => {
    root.classList.add('gv-wall-headon');
    clearTimeout(headTimer);
    headTimer = window.setTimeout(() => {
      if (!head.matches(':hover')) root.classList.remove('gv-wall-headon');
    }, 2000);
  };
  root.addEventListener('mousemove', (e) => {
    if (e.clientY < 70) showHead();
  });
  head.addEventListener('mouseleave', showHead);
  showHead();
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => layout()) : null;
  ro?.observe(grid);
  document.addEventListener('visibilitychange', onVisibility);
  document.addEventListener('fullscreenchange', onFullscreen);
  window.addEventListener('resize', layout);
  back.addEventListener('click', close);
  chip.addEventListener('click', close);

  document.body.append(root);
  layout();
  const accept = (list: readonly WallCamera[]): void => {
    if (closed) return;
    if (!list.length) {
      close();
      onEmpty?.();
      return;
    }
    addCameras(list);
    void more?.then((rest) => !closed && rest.length && addCameras(rest)).catch(() => undefined);
  };
  if (Array.isArray(cameras)) accept(cameras);
  else void Promise.resolve(cameras).then(accept, () => accept([]));
  root.tabIndex = -1;
  root.focus({ preventScroll: true }); // el foco en la pared, no en «Volver»: si no, la barra flotante no se esconde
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
      // 1–9 = la N-ésima de las que se ven (los números están en el rótulo)
      const n = plain && /^[1-9]$/.test(event.key) ? Number(event.key) : 0;
      const shown = cells.filter((c) => c.shown);
      if (n && shown[n - 1]) {
        event.preventDefault();
        focus(focused === shown[n - 1] ? null : shown[n - 1]!);
        return true;
      }
      return false;
    },
  };
}
