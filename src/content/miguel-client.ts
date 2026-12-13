/**
 * Cliente de Miguel en la pestaña de Gavriel: todo pasa por el fondo (miguel-server.ts), que es el único que tiene la clave.
 * Desde acá solo salen rutas y datos; la clave nunca está en la página.
 */
import { MIGUEL_EVENTS_PORT, MIGUEL_MESSAGE, MIGUEL_VIDEO_PORT, type Method } from '../shared/miguel';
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
 * Cuadros del video en vivo de Miguel ya decodificados (ImageBitmap, fuera del hilo principal), para pintarlos en un canvas.
 * El que recibe el cuadro lo tiene que cerrar (`bitmap.close()`). Devuelve la función para cortarlo.
 */
export function streamFrames(serial: string, channel: number, fps: number, onFrame: (frame: ImageBitmap) => void, onError: (message: string) => void): () => void {
  let port: chrome.runtime.Port | null = null;
  let stopped = false;
  let decoding = false;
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
      if (decoding) return; // si la PC va atrasada se saltea el cuadro en lugar de acumularlos
      decoding = true;
      const bin = atob(m.frame);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }))
        .then((bmp) => (stopped ? bmp.close() : onFrame(bmp)))
        .catch(() => undefined)
        .finally(() => (decoding = false));
    } else if (typeof m.error === 'string') onError(m.error);
  });
  port.onDisconnect.addListener(() => {
    if (!stopped) onError('Se cortó el video.');
  });
  port.postMessage({ serial, channel, fps });
  return () => {
    stopped = true;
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
