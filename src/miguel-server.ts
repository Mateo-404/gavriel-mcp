/**
 * Fondo: único lugar que habla con Miguel (ver shared/miguel.ts). La clave sale de `chrome.storage.local` en cada pedido y
 * nunca se manda a la pestaña: la pestaña solo recibe los datos.
 *
 * - Pedidos JSON por mensaje (`MIGUEL_MESSAGE`), contra la lista cerrada `allowedRequest`, de a uno por vez y con caché por
 *   ruta (Miguel pide no más de un pedido por segundo sostenido).
 * - Video en vivo por un puerto (`MIGUEL_VIDEO_PORT`): el MJPEG de la app operador se lee acá y se pasan los cuadros JPEG a
 *   la pestaña, con un tope de cuadros por segundo. Al cerrarse el puerto se corta la conexión.
 */
import { fromGavriel } from './notifications';
import { bytesToBase64 } from './shared/font-bytes';
import { asRecord } from './shared/schema';
import { DEFAULT_MIGUEL_URL, FRAME_RULE_ID, MIGUEL_KEY, frameRule, MIGUEL_MESSAGE, MIGUEL_URL, MIGUEL_VIDEO_PORT, allowedRequest, cacheMs, isMiguelKey, normalizeBase, videoPath } from './shared/miguel';

export interface MiguelReply {
  ok: boolean;
  status: number;
  data?: unknown;
  error?: string;
}

const MIN_GAP_MS = 250;
const MAX_STREAMS = 12;
const fromExtension = (sender: chrome.runtime.MessageSender): boolean => sender.id === chrome.runtime.id && (sender.url ?? '').startsWith(chrome.runtime.getURL(''));

async function config(): Promise<{ base: string; key: string } | null> {
  const got = await chrome.storage.local.get([MIGUEL_KEY, MIGUEL_URL]);
  const key = got[MIGUEL_KEY];
  const base = normalizeBase(got[MIGUEL_URL] ?? DEFAULT_MIGUEL_URL);
  return base && isMiguelKey(key) ? { base, key } : null;
}

const cache = new Map<string, { at: number; reply: MiguelReply }>();
let queue: Promise<unknown> = Promise.resolve();
let lastAt = 0;
/** Tras un 401 no se insiste hasta que cambie la clave. */
let rejectedKey: string | null = null;

const ERRORS: Readonly<Record<number, string>> = {
  401: 'La clave de Miguel no sirve (vencida o borrada): cargá otra en Ajustes › Miguel.',
  403: 'Miguel no te deja hacer esto con tu clave.',
  404: 'Miguel no tiene ese dato.',
  429: 'Miguel pidió esperar unos minutos (demasiados pedidos).',
};

export async function miguelRequest(method: string, path: string, body?: unknown): Promise<MiguelReply> {
  if (!allowedRequest(method, path)) return { ok: false, status: 0, error: 'Pedido no permitido.' };
  const cfg = await config();
  if (!cfg) return { ok: false, status: 0, error: 'Falta configurar Miguel (Ajustes › Miguel).' };
  if (rejectedKey === cfg.key) return { ok: false, status: 401, error: ERRORS[401]! };
  const ttl = method === 'GET' ? cacheMs(path) : 0;
  const hit = cache.get(path);
  if (ttl && hit && Date.now() - hit.at < ttl) return hit.reply;
  const run = async (): Promise<MiguelReply> => {
    const wait = lastAt + MIN_GAP_MS - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastAt = Date.now();
    try {
      const r = await fetch(cfg.base + path, {
        method,
        headers: { Authorization: `Bearer ${cfg.key}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        credentials: 'omit',
        cache: 'no-store',
      });
      if (r.status === 401) rejectedKey = cfg.key;
      const data: unknown = (r.headers.get('content-type') ?? '').includes('json') ? await r.json().catch(() => null) : null;
      const reply: MiguelReply = r.ok ? { ok: true, status: r.status, data } : { ok: false, status: r.status, error: ERRORS[r.status] ?? (typeof asRecord(data)?.error === 'string' ? String(asRecord(data)!.error) : `Miguel respondió ${r.status}.`) };
      if (r.ok && ttl) cache.set(path, { at: Date.now(), reply });
      return reply;
    } catch {
      return { ok: false, status: 0, error: 'Miguel no responde.' };
    }
  };
  const p = queue.then(run, run);
  queue = p.catch(() => undefined);
  return p;
}

/** Cuadros JPEG dentro de un MJPEG (entre FFD8 y FFD9); devuelve los completos y lo que sobra. */
export function splitJpegs(buf: Uint8Array): { frames: Uint8Array[]; rest: Uint8Array } {
  const frames: Uint8Array[] = [];
  let i = 0;
  let start = -1;
  for (; i < buf.length - 1; i++) {
    if (buf[i] === 0xff && buf[i + 1] === 0xd8 && start < 0) start = i;
    else if (start >= 0 && buf[i] === 0xff && buf[i + 1] === 0xd9) {
      frames.push(buf.slice(start, i + 2));
      start = -1;
      i++;
    }
  }
  return { frames, rest: start >= 0 ? buf.slice(start) : new Uint8Array(0) };
}

let streams = 0;

function serveVideo(port: chrome.runtime.Port): void {
  const ac = new AbortController();
  port.onDisconnect.addListener(() => ac.abort());
  port.onMessage.addListener((raw: unknown) => {
    const m = asRecord(raw);
    const path = videoPath(String(m?.serial ?? ''), Number(m?.channel));
    const fps = Math.min(10, Math.max(0.5, Number(m?.fps) || 4));
    if (!path || streams >= MAX_STREAMS) {
      port.postMessage({ error: path ? 'Demasiadas cámaras abiertas a la vez.' : 'Cámara inválida.' });
      return;
    }
    void (async () => {
      const cfg = await config();
      if (!cfg) return port.postMessage({ error: 'Falta configurar Miguel (Ajustes › Miguel).' });
      streams++;
      try {
        const r = await fetch(cfg.base + path, { headers: { Authorization: `Bearer ${cfg.key}` }, credentials: 'omit', cache: 'no-store', signal: ac.signal });
        if (!r.ok || !r.body) {
          const data = await r.json().catch(() => null);
          port.postMessage({ error: ERRORS[r.status] ?? String(asRecord(data)?.error ?? `Sin video (${r.status}).`) });
          return;
        }
        const reader = r.body.getReader();
        let pending: Uint8Array = new Uint8Array(0);
        let lastSent = 0;
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          const joined = new Uint8Array(pending.length + value.length);
          joined.set(pending);
          joined.set(value, pending.length);
          const { frames, rest } = splitJpegs(joined);
          pending = rest.length > 3_000_000 ? new Uint8Array(0) : rest; // un cuadro roto no crece sin fin
          const last = frames.at(-1);
          if (last && Date.now() - lastSent >= 1000 / fps) {
            lastSent = Date.now();
            port.postMessage({ frame: bytesToBase64(last) });
          }
        }
        port.postMessage({ error: 'Se cortó el video.' });
      } catch {
        if (!ac.signal.aborted) port.postMessage({ error: 'Miguel no responde.' });
      } finally {
        streams--;
      }
    })();
  });
}

/** La regla que deja embeber Miguel en Gavriel: puesta si hay dirección, clave y permiso del sitio; si no, quitada. */
async function syncFrameRule(): Promise<void> {
  const api = chrome.declarativeNetRequest;
  if (!api?.updateSessionRules) return; // navegadores sin reglas de sesión: Mensajería abre Miguel en otra pestaña
  try {
    const cfg = await config();
    const allowed = cfg ? await chrome.permissions.contains({ origins: [`${cfg.base}/*`] }) : false;
    await api.updateSessionRules({ removeRuleIds: [FRAME_RULE_ID], ...(cfg && allowed ? { addRules: [frameRule(cfg.base)] } : {}) });
  } catch (error) {
    console.warn('[Gavriel Tools] Miguel: no se pudo preparar la regla del cuadro:', error);
  }
}

export function installMiguelServer(): void {
  void syncFrameRule();
  chrome.permissions?.onAdded?.addListener(() => void syncFrameRule());
  chrome.permissions?.onRemoved?.addListener(() => void syncFrameRule());
  chrome.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
    const m = asRecord(message);
    if (m?.type !== MIGUEL_MESSAGE) return false;
    if (!fromGavriel(sender) && !fromExtension(sender)) {
      sendResponse({ ok: false, status: 0, error: 'Origen no permitido.' });
      return false;
    }
    void miguelRequest(String(m.method), String(m.path), m.body).then(sendResponse);
    return true;
  });
  chrome.runtime.onConnect.addListener((port) => {
    if (port.name !== MIGUEL_VIDEO_PORT) return;
    if (!fromGavriel(port.sender) && !(port.sender && fromExtension(port.sender))) return port.disconnect();
    serveVideo(port);
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && (MIGUEL_KEY in changes || MIGUEL_URL in changes)) {
      cache.clear();
      rejectedKey = null;
      void syncFrameRule();
    }
  });
}
