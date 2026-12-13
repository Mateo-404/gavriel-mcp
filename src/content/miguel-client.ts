/**
 * Cliente de Miguel en la pestaña de Gavriel: todo pasa por el fondo (miguel-server.ts), que es el único que tiene la clave.
 * Desde acá solo salen rutas y datos; la clave nunca está en la página.
 */
import { MIGUEL_MESSAGE, MIGUEL_VIDEO_PORT, type Method } from '../shared/miguel';
import { asRecord } from '../shared/schema';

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

/**
 * Video en vivo de una cámara (MJPEG de la app operador de Miguel) en un <img>: cada cuadro llega del fondo y se muestra con
 * una URL de blob que se libera al llegar el siguiente. Devuelve la función para cortarlo.
 */
export function playCamera(img: HTMLImageElement, serial: string, channel: number, fps: number, onError: (message: string) => void): () => void {
  let port: chrome.runtime.Port | null = null;
  let url = '';
  let stopped = false;
  try {
    port = chrome.runtime.connect({ name: MIGUEL_VIDEO_PORT });
  } catch {
    onError('La extensión se actualizó: recargá la pestaña.');
    return () => {};
  }
  port.onMessage.addListener((raw: unknown) => {
    const m = asRecord(raw);
    if (stopped || !m) return;
    if (typeof m.frame === 'string') {
      const bin = atob(m.frame);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const next = URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' }));
      img.src = next;
      if (url) URL.revokeObjectURL(url);
      url = next;
    } else if (typeof m.error === 'string') onError(m.error);
  });
  port.onDisconnect.addListener(() => {
    if (!stopped) onError('Se cortó el video.');
  });
  port.postMessage({ serial, channel, fps });
  return () => {
    stopped = true;
    port?.disconnect();
    if (url) URL.revokeObjectURL(url);
    url = '';
  };
}
