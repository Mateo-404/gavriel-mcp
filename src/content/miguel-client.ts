/**
 * Cliente de Miguel en la pestaña de Gavriel: todo pasa por el fondo (miguel-server.ts), que es el único que tiene la clave.
 * Desde acá solo salen rutas y datos; la clave nunca está en la página.
 */
import { MIGUEL_EVENTS_PORT, MIGUEL_MESSAGE, MIGUEL_VIDEO_PORT, type Method } from '../shared/miguel';
import { base64ToBytes } from '../shared/font-bytes';
import { asRecord } from '../shared/schema';
import { ATTR } from '../shared/html-attrs';
import { type VideoSrc } from '../shared/miguel-video';
import { nalTypes } from '../shared/ts-demux';
import { hardwareDecode, storeProbe, storedProbe } from '../shared/hw-probe';

export interface Reply {
  ok: boolean;
  status: number;
  data?: unknown;
  error?: string;
}

export async function miguel(method: Method, path: string, body?: unknown): Promise<Reply> {
  try {
    const raw = asRecord(await chrome.runtime.sendMessage({ type: MIGUEL_MESSAGE, method, path, body }));
    if (!raw) return { ok: false, status: 0, error: 'Sin respuesta de la extensión.' };
    return { ok: raw.ok === true, status: Number(raw.status) || 0, data: raw.data, ...(typeof raw.error === 'string' ? { error: raw.error } : {}) };
  } catch {
    return { ok: false, status: 0, error: 'La extensión se actualizó: recargá la pestaña.' };
  }
}

/** Una vez que un decodificador H.264 falló en esta pestaña, las cámaras siguientes van directo en MJPEG. */
let h264Broken = false;
/**
 * Primero el decodificador por hardware; si no saca ningún cuadro (pasa con algunos drivers, p. ej. VA-API en Linux con el
 * Baseline de x264), el de software de WebCodecs, que sigue siendo nativo. La elección queda para toda la pestaña.
 */
/**
 * Decodificador: el de hardware si la prueba de este Chrome (shared/hw-probe.ts, una vez por versión) dice que anda; si no,
 * el de software desde el principio, sin esperar a que falle un video real (eso costaba un cuadro clave entero).
 */
const ACCEL: Readonly<Record<string, HardwareAcceleration>> = { ok: 'prefer-hardware', fails: 'prefer-software' };
// sin prueba todavía: que elija el navegador (si el primer cuadro llega antes que la prueba, no se arriesga a un error)
let accel: HardwareAcceleration = ACCEL[storedProbe() ?? ''] ?? 'no-preference';
let probing: Promise<void> | null = null;
/** Se prueba al abrir la primera cámara, en paralelo con la conexión (el primer cuadro clave tarda mucho más). */
const ensureProbe = (): void => {
  probing ??= hardwareDecode()
    .then((r) => {
      accel = ACCEL[r] ?? 'no-preference';
    })
    .catch(() => undefined);
};
/** Cámaras abiertas por formato y vueltas a MJPEG, en <html data-gv-video="h264:4 mjpeg:0 vuelta:0"> (para revisar en vivo). */
const videoStats = { h264: 0, mjpeg: 0, vuelta: 0 };
/** Fotos de espera mostradas (diagnóstico en data-gv-video). */
let stills = 0;
let lastWhy = '';
const publishVideo = (): void => {
  try {
    document.documentElement.setAttribute(ATTR.videoStats, `h264:${videoStats.h264} mjpeg:${videoStats.mjpeg} vuelta:${videoStats.vuelta} foto:${stills}${lastWhy ? ` (${lastWhy})` : ''}`);
  } catch {
    /* sin documento */
  }
};
const canH264 = (): boolean => !h264Broken && typeof VideoDecoder === 'function' && typeof EncodedVideoChunk === 'function';
/** Sin ningún cuadro decodificado en este tiempo desde el primer cuadro clave, se pasa a MJPEG. */
const H264_FIRST_FRAME_MS = 8000;
const MAX_DECODE_QUEUE = 8;

/**
 * Video en vivo de una cámara de Miguel. Pide el H.264 liviano de su app operador (MPEG-TS, ~1,3 Mbps a 1280 px) y lo
 * decodifica con `VideoDecoder` (WebCodecs, por hardware); si el navegador no puede o el decodificador falla, vuelve solo
 * al MJPEG (`createImageBitmap`). Entrega `ImageBitmap` en los dos casos (el que lo recibe lo cierra o lo transfiere).
 * `fps` solo limita el MJPEG: en H.264 llegan todos los cuadros (cada uno depende del anterior).
 */
export function streamFrames(src: VideoSrc, fps: number, onFrame: (frame: ImageBitmap) => void, onError: (message: string, denied?: boolean) => void, onStill?: (takenAt: number | null) => void, wall = false): () => void {
  ensureProbe();
  let port: chrome.runtime.Port | null = null;
  let stopped = false;
  let busy = false; // hay un ImageBitmap armándose: si la PC va atrasada se saltea el cuadro en lugar de acumularlos
  let decoder: VideoDecoder | null = null;
  let waitKey = true;
  let gotFrame = false;
  let firstNals = '';
  let firstKeyAt = 0;
  let seq = 0;
  let watchdog: number | undefined;
  let counted: 'h264' | 'mjpeg' | null = null;
  const count = (kind: 'h264' | 'mjpeg' | null): void => {
    if (counted) videoStats[counted]--;
    counted = kind;
    if (kind) videoStats[kind]++;
    publishVideo();
  };

  /** Arma el ImageBitmap del cuadro; `done` libera la fuente (el VideoFrame) cuando ya no hace falta. */
  const give = (source: ImageBitmapSource, done?: () => void): void => {
    if (busy || stopped) return done?.();
    busy = true;
    createImageBitmap(source)
      .then((bmp) => (stopped ? bmp.close() : onFrame(bmp)))
      .catch(() => undefined)
      .finally(() => {
        busy = false;
        done?.();
      });
  };

  const closeDecoder = (): void => {
    clearTimeout(watchdog);
    try {
      if (decoder && decoder.state !== 'closed') decoder.close();
    } catch {
      /* ya cerrado */
    }
    decoder = null;
  };

  /** El H.264 no anduvo: se reabre la misma cámara en MJPEG (y las próximas de esta pestaña también). */
  /** `all`: el decodificador de esta PC no anda (todas pasan a MJPEG); si no, solo esta cámara. */
  const fallBack = (why: string, all = true): void => {
    if (stopped) return;
    if (all) h264Broken = true;
    videoStats.vuelta++;
    lastWhy = why.replace(/[^\w ().,:áéíóúñ-]/gi, '').slice(0, 60);
    closeDecoder();
    const old = port;
    port = null;
    old?.disconnect();
    open(false);
  };

  const feedH264 = (m: Record<string, unknown>): void => {
    const key = m.key === true;
    if (!decoder) {
      if (!key || typeof m.codec !== 'string') return; // se arranca en un cuadro clave con su SPS
      firstNals = `${String(m.codec)}/${nalTypes(base64ToBytes(String(m.h264))).types.slice(0, 8).join('.')}`;
      try {
        decoder = new VideoDecoder({
          output: (frame) => {
            gotFrame = true;
            give(frame, () => frame.close());
          },
          error: (e) => {
            if (!gotFrame && accel !== 'prefer-software') {
              // el de hardware no pudo con este video: se reintenta por software en el próximo cuadro clave
              accel = 'prefer-software';
              storeProbe('fails'); // la prueba dio bien pero el video real no: queda software hasta la próxima versión de Chrome
              // diagnóstico: el motivo del navegador y qué traía el primer cuadro (tipos de NAL), sin datos de la cámara
              lastWhy = `hardware → software: ${(e.message || e.name).slice(0, 50)} nal:${firstNals}`;
              publishVideo();
              closeDecoder();
              waitKey = true;
              return;
            }
            fallBack(`decodificador: ${e.name}`);
          },
        });
        decoder.configure({ codec: m.codec, optimizeForLatency: true, hardwareAcceleration: accel });
      } catch (e) {
        return fallBack(`configurar: ${(e as Error).name} ${String(m.codec)}`);
      }
      firstKeyAt = Date.now();
      watchdog = window.setTimeout(() => {
        if (!gotFrame) fallBack('sin cuadros en 8 s');
      }, H264_FIRST_FRAME_MS);
    }
    if (decoder.state !== 'configured') return;
    if (decoder.decodeQueueSize > MAX_DECODE_QUEUE) waitKey = true; // atrasado: se descarta hasta el próximo cuadro clave
    if (waitKey && !key) return;
    waitKey = false;
    try {
      const data = base64ToBytes(String(m.h264));
      const timestamp = typeof m.pts === 'number' ? m.pts : seq * 83_333;
      seq++;
      decoder.decode(new EncodedVideoChunk({ type: key ? 'key' : 'delta', timestamp, data }));
    } catch (e) {
      fallBack(`decode: ${(e as Error).name}`);
    }
  };

  const open = (h264: boolean): void => {
    let p: chrome.runtime.Port;
    try {
      p = chrome.runtime.connect({ name: MIGUEL_VIDEO_PORT });
    } catch {
      onError('La extensión se actualizó: recargá la pestaña.');
      return;
    }
    port = p;
    p.onMessage.addListener((raw: unknown) => {
      const m = asRecord(raw);
      if (stopped || port !== p || !m) return;
      if (typeof m.h264 === 'string') feedH264(m);
      else if (typeof m.frame === 'string') {
        const still = m.still === true;
        if (busy || (still && gotFrame)) return; // la foto de espera sobra si ya hay video
        busy = true;
        createImageBitmap(new Blob([base64ToBytes(m.frame)], { type: 'image/jpeg' }))
          .then((bmp) => {
            if (stopped || (still && gotFrame)) return bmp.close();
            onFrame(bmp);
            if (still) {
              stills++;
              publishVideo();
              onStill?.(typeof m.takenAt === 'number' ? m.takenAt : null);
            }
          })
          .catch(() => undefined)
          .finally(() => (busy = false));
      } else if (typeof m.error === 'string') {
        // 403: sin permiso de video (o «solo con alerta» y la cuenta no tiene una). No se reintenta ni se prueba el MJPEG.
        if (m.status === 403) return onError(m.error, true);
        // 503: la pared la necesitaba; este cuadro de fondo suelta (vuelve el de Gavriel) sin probar el MJPEG
        if (m.status === 503) return onError(m.error);
        // Miguel no dio el H.264 de esta cámara: se prueba su MJPEG, sin tocar las demás (casi siempre es una cámara caída)
        if (h264 && !gotFrame && !firstKeyAt) return fallBack(`Miguel: ${m.error}`, false);
        onError(m.error);
      }
    });
    p.onDisconnect.addListener(() => {
      if (!stopped && port === p) onError('Se cortó el video.');
    });
    p.postMessage(src.kind === 'hpp' ? { serial: src.serial, channel: src.channel, fps, codec: h264 ? 'h264' : 'mjpeg', wall } : { src, fps, codec: h264 ? 'h264' : 'mjpeg', wall });
    count(h264 ? 'h264' : 'mjpeg');
  };

  open(canH264());
  return () => {
    stopped = true;
    count(null);
    closeDecoder();
    port?.disconnect();
  };
}

/**
 * Avisos de cambios de la mensajería: `onChange` cuando Miguel avisa que algo cambió (se pide recién ahí, sin polling) y
 * `onLive(false)` cuando el aviso no está disponible (el que llama vuelve a consultar de vez en cuando). Reconecta solo.
 */
export function subscribeChanges(onChange: () => void, onLive: (live: boolean) => void): () => void {
  let port: chrome.runtime.Port | null = null;
  let stopped = false;
  let timer: number | undefined;
  const connect = (): void => {
    try {
      port = chrome.runtime.connect({ name: MIGUEL_EVENTS_PORT });
    } catch {
      return onLive(false);
    }
    port.onMessage.addListener((raw: unknown) => {
      const m = asRecord(raw);
      if (stopped || !m) return;
      if (m.cambio === true) onChange();
      else if (m.up === true) onLive(true);
      else if (m.down === true) onLive(false);
    });
    port.onDisconnect.addListener(() => {
      port = null;
      if (stopped) return;
      onLive(false);
      timer = window.setTimeout(connect, 5000); // el fondo se durmió o se actualizó
    });
  };
  connect();
  return () => {
    stopped = true;
    clearTimeout(timer);
    port?.disconnect();
  };
}

/**
 * Pinta cuadros en un canvas. Con `bitmaprenderer` el cuadro decodificado pasa al canvas sin copiarse
 * (`transferFromImageBitmap`); si no está, se dibuja con 2D. Devuelve null si el canvas no da contexto.
 * Cierra el cuadro en ambos casos.
 */
export function framePainter(canvas: HTMLCanvasElement): ((bmp: ImageBitmap) => void) | null {
  const fit = (bmp: ImageBitmap): void => {
    if (canvas.width !== bmp.width || canvas.height !== bmp.height) {
      canvas.width = bmp.width;
      canvas.height = bmp.height;
    }
  };
  const br = canvas.getContext('bitmaprenderer');
  if (br) {
    return (bmp) => {
      fit(bmp);
      br.transferFromImageBitmap(bmp); // el cuadro queda del canvas (cero copias)
    };
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  return (bmp) => {
    fit(bmp);
    ctx.drawImage(bmp, 0, 0);
    bmp.close();
  };
}
