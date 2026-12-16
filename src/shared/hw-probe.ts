/**
 * Prueba del decodificador de video por hardware de este Chrome: codifica un cuadro chico por software y lo decodifica con
 * `prefer-hardware` (~20-50 ms, una vez por versión de Chrome; el resultado queda en localStorage). Así el video arranca
 * directo con el decodificador que anda, sin esperar a que falle uno real (eso costaba un cuadro clave entero, varios segundos).
 */
import { probeKey } from './hw-video';

export type HwProbe = 'ok' | 'fails' | 'unsupported';

const STORE = 'gv-h264-hw';
const CODEC = 'avc1.42c01f'; // H.264 Baseline, el del video de Hikvision

async function encodeOneFrame(): Promise<EncodedVideoChunk | null> {
  let chunk: EncodedVideoChunk | null = null;
  const enc = new VideoEncoder({ output: (c) => void (chunk ??= c), error: () => undefined });
  try {
    enc.configure({ codec: CODEC, width: 320, height: 240, bitrate: 300_000, framerate: 10, avc: { format: 'annexb' }, hardwareAcceleration: 'prefer-software' });
    const canvas = new OffscreenCanvas(320, 240);
    const g = canvas.getContext('2d');
    if (!g) return null;
    g.fillStyle = '#3a7';
    g.fillRect(0, 0, 320, 240);
    const frame = new VideoFrame(canvas, { timestamp: 0 });
    enc.encode(frame, { keyFrame: true });
    frame.close();
    await enc.flush();
    return chunk;
  } catch {
    return null;
  } finally {
    if (enc.state !== 'closed') enc.close();
  }
}

/** ¿Decodifica por hardware? `unsupported`: el navegador no tiene WebCodecs o no se pudo armar la prueba. */
export async function probeHardwareDecode(): Promise<HwProbe> {
  if (typeof VideoDecoder === 'undefined' || typeof VideoEncoder === 'undefined' || typeof OffscreenCanvas === 'undefined') return 'unsupported';
  const support = await VideoDecoder.isConfigSupported({ codec: CODEC, hardwareAcceleration: 'prefer-hardware' }).catch(() => null);
  if (!support?.supported) return 'fails';
  const chunk = await encodeOneFrame();
  if (!chunk) return 'unsupported';
  let frames = 0;
  let failed = false;
  const dec = new VideoDecoder({
    output: (f) => {
      frames++;
      f.close();
    },
    error: () => void (failed = true),
  });
  try {
    dec.configure({ codec: CODEC, hardwareAcceleration: 'prefer-hardware', optimizeForLatency: true });
    dec.decode(chunk);
    await dec.flush();
  } catch {
    failed = true;
  } finally {
    if (dec.state !== 'closed') dec.close();
  }
  return !failed && frames > 0 ? 'ok' : 'fails';
}

/** El resultado guardado para este navegador (null si cambió la versión o nunca se probó). */
export function storedProbe(userAgent = navigator.userAgent): HwProbe | null {
  try {
    const raw = JSON.parse(localStorage.getItem(STORE) ?? 'null') as { key?: string; result?: HwProbe } | null;
    return raw?.key === probeKey(userAgent, '') && (raw.result === 'ok' || raw.result === 'fails' || raw.result === 'unsupported') ? raw.result : null;
  } catch {
    return null;
  }
}

export function storeProbe(result: HwProbe, userAgent = navigator.userAgent): void {
  try {
    localStorage.setItem(STORE, JSON.stringify({ key: probeKey(userAgent, ''), result }));
  } catch {
    /* sin almacenamiento: se vuelve a probar la próxima vez */
  }
}

/** El guardado o, si no hay, la prueba (y se guarda). */
export async function hardwareDecode(): Promise<HwProbe> {
  const saved = storedProbe();
  if (saved) return saved;
  const result = await probeHardwareDecode();
  storeProbe(result);
  return result;
}
