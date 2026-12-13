/**
 * Cámaras de la cuenta (columna «Cámaras» de Gavriel) con el video de Miguel (MJPEG de la app operador, que anda mucho
 * mejor que el de Gavriel) dentro del MISMO `<video>` de Gavriel: los cuadros se pintan en un canvas y su `captureStream()`
 * va como `srcObject` del video. Así siguen andando todas las funciones nativas de Gavriel (captura, pantalla completa,
 * ventana aparte, silencio, calidad…) sobre la imagen de Miguel.
 *
 * - Solo en vivo: si el operador pasa un cuadro a grabación («Hace…»), se suelta y Gavriel reproduce lo suyo.
 * - Si Miguel no responde (o no tiene el grabador o el canal), se suelta el video y vuelve el de Gavriel; se reintenta Miguel
 *   a los 30 s.
 * - El canal sale del rótulo de Gavriel («33501 · Canal 2»); el grabador, de los equipos de Miguel de la cuenta (número de
 *   cuenta de 4 dígitos). Con varios grabadores en Miguel no se adivina: queda el video de Gavriel.
 * - Gavriel solo arma cuadros para las cámaras que tiene cargadas (4 de 8 en el mismo grabador): al ver todas, los canales del
 *   grabador de Miguel que le faltan se agregan al final de su grilla como cuadros propios (`.gv-mgv-extra`, mismo tamaño).
 * - Con la pestaña oculta se corta el video de Miguel (no se baja nada que nadie mira) y vuelve al mostrarla.
 * - F (fuera de un campo, sin diálogo) aprieta «Ver cámaras» de Gavriel: todas las cámaras de la cuenta a la vez.
 */
import { ATTR } from '../shared/html-attrs';
import { channelCount, parseEquipos, videoRecorders } from '../shared/miguel';
import { miguel, streamFrames } from './miguel-client';
import { guard, watchDom } from './runtime';

const FPS = 8;
const MAX_CHANNELS = 16; // tope de cuadros en la grilla (cada uno es un video decodificándose)
const RETRY_MS = 30_000;
const EXTRA = 'gv-mgv-extra';
/** Rótulo de Gavriel de un cuadro: «33501 · Canal 2» (en su propio span; el texto del cuadro lo pega con el de la cuenta). */
const LABEL = /·\s*Canal\s+(\d{1,2})$/;

/** Canal del cuadro según su rótulo, o 0. */
function channelOf(tile: HTMLElement): number {
  for (const span of tile.querySelectorAll('span')) {
    const m = LABEL.exec(span.textContent?.trim() ?? '');
    if (m) return Number(m[1]);
  }
  return 0;
}

interface Deps {
  accountNumber: () => string | null;
  configured: () => Promise<boolean>;
}

export interface MiguelVideoSwap {
  setEnabled: (on: boolean) => void;
  onKey: (event: KeyboardEvent) => boolean;
  /** Para los tests. */
  scan: () => void;
}

interface Feed {
  video: HTMLVideoElement;
  stop: () => void;
}

/** Cuadro de cámara de Gavriel: el contenedor del `<video>` con el rótulo «… · Canal N». */
function tileOf(video: HTMLVideoElement): HTMLElement | null {
  const tile = video.parentElement;
  return tile && channelOf(tile) ? tile : null;
}

const isLive = (tile: HTMLElement): boolean => /EN VIVO/i.test(tile.textContent ?? '');

const typing = (t: EventTarget | null): boolean =>
  t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || !!t.closest('[role="textbox"]'));

export function createMiguelVideoSwap({ accountNumber, configured }: Deps): MiguelVideoSwap {
  let enabled = false;
  let stopWatch: (() => void) | null = null;
  let account: string | null = null;
  /** Grabador de Miguel de la cuenta abierta: undefined = no se sabe todavía; null = no hay uno solo con video. */
  let recorder: { serial: string; channels: number } | null | undefined;
  let loading = false;
  const feeds = new Map<HTMLElement, Feed>();
  const failedUntil = new Map<number, number>(); // canal → hasta cuándo no reintentar Miguel

  const release = (tile: HTMLElement): void => {
    const f = feeds.get(tile);
    if (!f) return;
    feeds.delete(tile);
    f.stop();
  };
  const removeExtras = (): void => {
    for (const x of document.querySelectorAll<HTMLElement>(`.${EXTRA}`)) {
      release(x);
      x.remove();
    }
  };
  const releaseAll = (): void => {
    for (const tile of [...feeds.keys()]) release(tile);
    removeExtras();
  };

  /** Cuadro propio para un canal que Gavriel no armó: mismo hueco en la grilla y rótulo «… · Canal N» con «EN VIVO». */
  const extraTile = (channel: number, slot: HTMLElement): HTMLElement => {
    const tile = document.createElement('div');
    tile.className = `${slot.className} ${EXTRA} gv-mgv-cell`;
    const style = slot.getAttribute('style');
    if (style) tile.setAttribute('style', style);
    tile.dataset.ch = String(channel);
    tile.setAttribute(ATTR.hint, '');
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    const caption = document.createElement('div');
    caption.className = 'gv-mgv-cap';
    const label = document.createElement('span');
    label.textContent = `Miguel · Canal ${channel}`;
    const live = document.createElement('span');
    live.textContent = 'EN VIVO';
    caption.append(label, live);
    const off = document.createElement('div');
    off.className = 'gv-mgv-off';
    off.textContent = 'Sin señal de Miguel';
    tile.append(video, caption, off);
    return tile;
  };

  /** Agrega a la grilla de Gavriel los canales del grabador que le faltan; con un solo cuadro (vista de una cámara) no. */
  const fillGrid = (tiles: readonly (readonly [HTMLVideoElement, HTMLElement])[], channels: number): void => {
    const elements = tiles.map(([, t]) => t);
    let grid = elements[0]?.parentElement ?? null;
    while (grid && elements.filter((t) => grid!.contains(t)).length < 2) grid = grid.parentElement;
    if (!grid) return removeExtras(); // un cuadro suelto es la vista de una cámara: no se toca
    // El hueco de cada cuadro de Gavriel (su hijo directo en la grilla): la clase y el estilo se copian para calzar
    const slot = [...grid.children].find((c): c is HTMLElement => c instanceof HTMLElement && c.contains(elements[0]!)) ?? elements[0]!;
    const have = new Set(elements.map((t) => channelOf(t)));
    for (let ch = 1; ch <= Math.min(channels, MAX_CHANNELS); ch++) {
      if (have.has(ch) || grid.querySelector(`.${EXTRA}[data-ch="${ch}"]`)) continue;
      grid.append(extraTile(ch, slot));
    }
  };

  const loadRecorder = async (n: string): Promise<void> => {
    loading = true;
    const r = await miguel('GET', `/api/dispositivos/cuenta/${n}`);
    loading = false;
    if (account !== n) return;
    const recs = r.ok ? videoRecorders(parseEquipos(r.data)).filter((x) => x.online) : [];
    recorder = recs.length === 1 ? { serial: recs[0]!.serial, channels: channelCount(recs[0]!.modelo) } : null;
    scan();
  };

  const attach = (tile: HTMLElement, video: HTMLVideoElement, channel: number, serial: string): void => {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    let stream: MediaStream | null = null;
    let first = true;
    const stopFrames = streamFrames(
      serial,
      channel,
      FPS,
      (bmp) => {
        if (canvas.width !== bmp.width || canvas.height !== bmp.height) {
          canvas.width = bmp.width;
          canvas.height = bmp.height;
        }
        ctx.drawImage(bmp, 0, 0);
        bmp.close();
        if (first) {
          // recién con el primer cuadro se reemplaza: si Miguel no entrega nada, el video de Gavriel ni se toca
          first = false;
          stream = canvas.captureStream(FPS);
          video.srcObject = stream;
          video.setAttribute(ATTR.miguelVideo, '');
          tile.setAttribute(ATTR.miguelVideo, '');
          void video.play().catch(() => undefined);
        }
      },
      () => {
        failedUntil.set(channel, Date.now() + RETRY_MS);
        release(tile); // vuelve el video de Gavriel
      },
    );
    feeds.set(tile, {
      video,
      stop: () => {
        stopFrames();
        for (const t of stream?.getTracks() ?? []) t.stop();
        if (video.srcObject === stream && stream) {
          video.srcObject = null; // Gavriel retoma su `src`
          void video.play().catch(() => undefined);
        }
        video.removeAttribute(ATTR.miguelVideo);
        tile.removeAttribute(ATTR.miguelVideo);
      },
    });
  };

  const scan = guard('miguel-video', (): void => {
    if (!enabled) return;
    if (document.hidden) return releaseAll();
    const n = accountNumber();
    if (n !== account) {
      releaseAll();
      account = n;
      recorder = undefined;
      failedUntil.clear();
    }
    // Cuadros que ya no están, que cambiaron de video o que pasaron a grabación: se sueltan
    for (const [tile, f] of feeds) if (!tile.isConnected || !f.video.isConnected || f.video.parentElement !== tile || !isLive(tile)) release(tile);
    if (!n) return;
    const liveTiles = (): (readonly [HTMLVideoElement, HTMLElement])[] =>
      [...document.querySelectorAll<HTMLVideoElement>('video')]
        .map((v) => [v, tileOf(v)] as const)
        .filter((x): x is readonly [HTMLVideoElement, HTMLElement] => !!x[1] && isLive(x[1]));
    const tiles = liveTiles();
    if (!tiles.length) return;
    if (recorder === undefined) {
      if (!loading) void configured().then((yes) => (yes ? loadRecorder(n) : void (recorder = null)));
      return;
    }
    if (!recorder) return;
    fillGrid(tiles.filter(([, t]) => !t.classList.contains(EXTRA)), recorder.channels); // los cuadros nuevos no mutan «tiles»
    for (const [video, tile] of liveTiles()) {
      if (feeds.has(tile)) continue;
      const channel = channelOf(tile);
      if (!channel || channel > recorder.channels || (failedUntil.get(channel) ?? 0) > Date.now()) continue;
      attach(tile, video, channel, recorder.serial);
    }
  });

  return {
    setEnabled(on) {
      enabled = on;
      if (on && !stopWatch) {
        stopWatch = watchDom(scan, { delayMs: 300, fallbackMs: 5000, name: 'miguel-video' });
        document.addEventListener('visibilitychange', scan);
      } else if (!on && stopWatch) {
        stopWatch();
        document.removeEventListener('visibilitychange', scan);
        stopWatch = null;
        releaseAll();
      }
    },
    onKey(event) {
      if (event.code !== 'KeyF' || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.repeat || typing(event.target)) return false;
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return false;
      const all = [...document.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === 'Ver cámaras');
      if (!all) return false;
      event.preventDefault();
      all.click();
      return true;
    },
    scan,
  };
}
