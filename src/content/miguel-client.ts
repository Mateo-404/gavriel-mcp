/**
 * Cliente de Miguel en la pestaña de Gavriel: todo pasa por el fondo (miguel-server.ts), que es el único que tiene la clave.
 * Desde acá solo salen rutas y datos; la clave nunca está en la página.
 */
import { MIGUEL_EVENTS_PORT, MIGUEL_MESSAGE, MIGUEL_VIDEO_PORT, type Method } from '../shared/miguel';
import { base64ToBytes } from '../shared/font-bytes';

/** Cuadro del fondo: bytes (structured clone, Chrome 148+) o base64 (JSON, Chrome anterior). */
const bytesOf = (value: unknown): Uint8Array<ArrayBuffer> => (value instanceof Uint8Array ? (value as Uint8Array<ArrayBuffer>) : base64ToBytes(String(value)));
import { asRecord } from '../shared/schema';
import { ATTR } from '../shared/html-attrs';
import { type VideoSrc, absent, isAbsentChannel } from '../shared/miguel-video';
import { type Pacer, createPacer } from '../shared/pacer';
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
/**
 * Medidor (diagnóstico en data-gv-video): cuadros que llegan de Miguel y cuadros que se dibujan por segundo y por cámara, y el
 * peor hueco entre dos cuadros de una misma cámara en los últimos 5 s. Llegan pocos = Miguel o la red; se dibujan menos que los
 * que llegan = esta PC no da abasto.
 */
const meter = { got: 0, shown: 0, worst: 0, at: 0, text: '' };
let meterTimer: ReturnType<typeof setInterval> | undefined;
const meterTick = (): void => {
  const open = videoStats.h264 + videoStats.mjpeg;
  const now = performance.now();
  const secs = (now - meter.at) / 1000;
  if (!open) {
    clearInterval(meterTimer);
    meterTimer = undefined;
    meter.text = '';
  } else if (secs > 0) {
    const per = (n: number): string => (n / secs / open).toFixed(1);
    meter.text = ` llegan:${per(meter.got)} dibuja:${per(meter.shown)}/s·cám hueco:${Math.round(meter.worst)}ms`;
  }
  meter.got = meter.shown = meter.worst = 0;
  meter.at = now;
  publishVideo();
};
const meterStart = (): void => {
  if (meterTimer !== undefined) return;
  meter.at = performance.now();
  meterTimer = setInterval(meterTick, 5000);
};
const publishVideo = (): void => {
  try {
    document.documentElement.setAttribute(ATTR.videoStats, `h264:${videoStats.h264} mjpeg:${videoStats.mjpeg} vuelta:${videoStats.vuelta} foto:${stills}${meter.text}${lastWhy ? ` (${lastWhy})` : ''}`);
  } catch {
    /* sin documento */
  }
};
const canH264 = (): boolean => !h264Broken && typeof VideoDecoder === 'function' && typeof EncodedVideoChunk === 'function';
/** Sin ningún cuadro decodificado en este tiempo desde el primer cuadro clave, se pasa a MJPEG. */
const H264_FIRST_FRAME_MS = 8000;
const MAX_DECODE_QUEUE = 8;
/** Sin ningún cuadro de una cámara que ya mandaba (los huecos medidos llegan a ~5 s): se reconecta. */
const STALL_MS = 12_000;

/**
 * Video en vivo de una cámara de Miguel. Pide el H.264 liviano de su app operador (MPEG-TS, ~1,3 Mbps a 1280 px) y lo
 * decodifica con `VideoDecoder` (WebCodecs, por hardware); si el navegador no puede o el decodificador falla, vuelve solo
 * al MJPEG (`createImageBitmap`). Entrega `ImageBitmap` en los dos casos (el que lo recibe lo cierra o lo transfiere).
 * `fps` solo limita el MJPEG: en H.264 llegan todos los cuadros (cada uno depende del anterior).
 */
/** Un cuadro listo para dibujar: el VideoFrame del H.264 tal cual (sin copias) o el ImageBitmap del MJPEG. Quien lo recibe lo cierra. */
export type Frame = ImageBitmap | VideoFrame;
export const frameSize = (f: Frame): [number, number] => ('displayWidth' in f ? [f.displayWidth, f.displayHeight] : [f.width, f.height]);

export function streamFrames(src: VideoSrc, fps: number, onFrame: (frame: Frame) => void, onError: (message: string, denied?: boolean) => void, onStill?: (takenAt: number | null) => void, wall = false, hd = true): () => void {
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
  /** Conexión abierta pero muda (la nube deja de mandar sin cerrar): se avisa como corte y la pared reconecta sola. */
  let stall: number | undefined;
  const armStall = (): void => {
    clearTimeout(stall);
    stall = window.setTimeout(() => {
      if (!stopped) onError('Miguel dejó de mandar video.');
    }, STALL_MS);
  };
  let counted: 'h264' | 'mjpeg' | null = null;
  const count = (kind: 'h264' | 'mjpeg' | null): void => {
    if (counted) videoStats[counted]--;
    counted = kind;
    if (kind) videoStats[kind]++;
    publishVideo();
  };

  const closeDecoder = (): void => {
    clearTimeout(watchdog);
    pacer?.stop();
    pacer = null;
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

  let lastShown = 0;
  const feedH264 = (m: Record<string, unknown>): void => {
    meter.got++;
    armStall();
    const key = m.key === true;
    if (!decoder) {
      if (!key || typeof m.codec !== 'string') return; // se arranca en un cuadro clave con su SPS
      firstNals = `${String(m.codec)}/${nalTypes(bytesOf(m.h264)).types.slice(0, 8).join('.')}`;
      try {
        decoder = new VideoDecoder({
          output: (frame) => {
            gotFrame = true;
            // directo al canvas: createImageBitmap era una copia más y, mientras corría, se tiraban los cuadros que llegaban
            if (stopped) return frame.close();
            const now = performance.now();
            if (lastShown) meter.worst = Math.max(meter.worst, now - lastShown);
            lastShown = now;
            meter.shown++;
            onFrame(frame);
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
    const data = bytesOf(m.h264);
    const timestamp = typeof m.pts === 'number' ? m.pts : seq * 83_333;
    seq++;
    const chunk = new EncodedVideoChunk({ type: key ? 'key' : 'delta', timestamp, data });
    // Hasta el primer cuadro se decodifica en el acto (que la imagen aparezca ya); después, al ritmo del colchón (shared/pacer.ts)
    if (!gotFrame) return decodeNow(chunk);
    pacer ??= createPacer<EncodedVideoChunk>({ release: decodeNow });
    pacer.push(chunk, key, typeof m.pts === 'number' ? m.pts : null);
  };
  let pacer: Pacer<EncodedVideoChunk> | null = null;
  const decodeNow = (chunk: EncodedVideoChunk): void => {
    if (!decoder || decoder.state !== 'configured') return;
    try {
      decoder.decode(chunk);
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
      if (typeof m.h264 === 'string' || m.h264 instanceof Uint8Array) feedH264(m);
      else if (typeof m.frame === 'string' || m.frame instanceof Uint8Array) {
        const still = m.still === true;
        if (busy || (still && gotFrame)) return; // la foto de espera sobra si ya hay video
        busy = true;
        createImageBitmap(new Blob([bytesOf(m.frame)], { type: 'image/jpeg' }))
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
        // 504: Miguel colgado (sin respuesta o mudo): el MJPEG sale del mismo servidor, no se prueba; reintenta quien mira
        if (m.status === 504) return onError(m.error);
        // «fetch failed»: Miguel anda pero no llega a la nube de las cámaras (visto el 27/12/2026); el MJPEG saldría del mismo lugar
        if (/^fetch failed/i.test(m.error)) return onError(m.error);
        // Canal sin cámara: el MJPEG tampoco existe; se anota para no volver a pedirlo por un rato
        if (!gotFrame && isAbsentChannel(m.error)) {
          absent.mark(src);
          return onError(m.error);
        }
        // Miguel no dio el H.264 de esta cámara: se prueba su MJPEG, sin tocar las demás (casi siempre es una cámara caída)
        if (h264 && !gotFrame && !firstKeyAt) return fallBack(`Miguel: ${m.error}`, false);
        onError(m.error);
      }
    });
    p.onDisconnect.addListener(() => {
      if (!stopped && port === p) onError('Se cortó el video.');
    });
    p.postMessage(src.kind === 'hpp' ? { serial: src.serial, channel: src.channel, fps, codec: h264 ? 'h264' : 'mjpeg', wall, hd } : { src, fps, codec: h264 ? 'h264' : 'mjpeg', wall, hd });
    count(h264 ? 'h264' : 'mjpeg');
    meterStart();
  };

  open(canH264());
  return () => {
    stopped = true;
    clearTimeout(stall);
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
export function framePainter(canvas: HTMLCanvasElement): ((frame: Frame) => void) | null {
  // 2d (no bitmaprenderer): dibuja igual un VideoFrame que un ImageBitmap, en la placa de video
  const ctx = canvas.getContext('2d', { alpha: false, desynchronized: true });
  if (!ctx) return null;
  return (frame) => {
    const [w, h] = frameSize(frame);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    ctx.drawImage(frame, 0, 0);
    frame.close();
  };
}
