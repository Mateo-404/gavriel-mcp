/**
 * Fondo: único lugar que habla con Miguel (ver shared/miguel.ts). La clave sale de `chrome.storage.local` en cada pedido y
 * nunca se manda a la pestaña: la pestaña solo recibe los datos.
 *
 * - Pedidos JSON por mensaje (`MIGUEL_MESSAGE`), contra la lista cerrada `allowedRequest`, de a uno por vez y con caché por
 *   ruta (Miguel pide no más de un pedido por segundo sostenido).
 * - Eficiencia: la misma lectura pedida a la vez se hace una sola vez (`inflight`); lo que casi no cambia (paneles, ficha,
 *   equipos) se guarda también en chrome.storage.session, porque el service worker se duerme a los 30 s y perdería la caché en
 *   memoria; la separación entre pedidos sube de 250 ms a 1 s cuando hay ráfagas largas (tope de Miguel: ~1 por segundo
 *   sostenido). Los avisos de cambios de la mensajería llegan por el SSE de Miguel (`/api/mensajes/eventos`): un solo
 *   stream compartido por todas las pestañas, sin polling.
 * - Video en vivo por un puerto (`MIGUEL_VIDEO_PORT`): el MJPEG de la app operador se lee acá y se pasan los cuadros JPEG a
 *   la pestaña, con un tope de cuadros por segundo. Al cerrarse el puerto se corta la conexión.
 */
import { fromGavriel } from './notifications';
import { bytesToBase64 } from './shared/font-bytes';
import { asRecord } from './shared/schema';
import { DEFAULT_MIGUEL_URL, MIGUEL_EVENTS_PATH, MIGUEL_EVENTS_PORT, MIGUEL_KEY, MIGUEL_MESSAGE, MIGUEL_URL, MIGUEL_VIDEO_PORT, allowedRequest, cacheMs, isMiguelKey, normalizeBase, videoPath } from './shared/miguel';

export interface MiguelReply {
  ok: boolean;
  status: number;
  data?: unknown;
  error?: string;
}

const MIN_GAP_MS = 250;
const SUSTAINED_GAP_MS = 1000;
const MAX_STREAMS = 12;
const fromExtension = (sender: chrome.runtime.MessageSender): boolean => sender.id === chrome.runtime.id && (sender.url ?? '').startsWith(chrome.runtime.getURL(''));

async function config(): Promise<{ base: string; key: string } | null> {
  const got = await chrome.storage.local.get([MIGUEL_KEY, MIGUEL_URL]);
  const key = got[MIGUEL_KEY];
  const base = normalizeBase(got[MIGUEL_URL] ?? DEFAULT_MIGUEL_URL);
  return base && isMiguelKey(key) ? { base, key } : null;
}

type Cached = { at: number; reply: MiguelReply };
const cache = new Map<string, Cached>();
/** Lecturas en vuelo: dos pedidos iguales a la vez comparten la misma respuesta. */
const inflight = new Map<string, Promise<MiguelReply>>();
const SESSION_PREFIX = 'mgc:';
const PERSIST_FROM_MS = 60_000;
const sessionStore = (): chrome.storage.StorageArea | undefined => chrome.storage?.session;
/** Pedidos de los últimos segundos (para espaciar las ráfagas largas). */
let recent: number[] = [];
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

/** Lo estable (vigencia ≥ 2 min: paneles, ficha, equipos) se puede usar vencido hasta 3 veces su vigencia mientras se pide de nuevo detrás. */
const STALE_FACTOR = 3;

async function fromCache(path: string, ttl: number): Promise<{ reply: MiguelReply; fresh: boolean } | undefined> {
  const usable = ttl >= 2 * 60_000 ? ttl * STALE_FACTOR : ttl; // la red (batería) y el armado nunca se muestran vencidos
  let e = cache.get(path);
  if (!e) {
    const key = SESSION_PREFIX + path;
    const got = (await sessionStore()?.get(key).catch(() => undefined)) as Record<string, Cached | undefined> | undefined;
    const s = got?.[key];
    if (s && typeof s.at === 'number' && s.reply?.ok === true) cache.set(path, (e = s));
  }
  if (!e) return undefined;
  const age = Date.now() - e.at;
  return age < ttl ? { reply: e.reply, fresh: true } : age < usable ? { reply: e.reply, fresh: false } : undefined;
}

function remember(path: string, ttl: number, reply: MiguelReply): void {
  const entry = { at: Date.now(), reply };
  cache.set(path, entry);
  if (ttl >= PERSIST_FROM_MS) void sessionStore()?.set({ [SESSION_PREFIX + path]: entry }).catch(() => undefined);
}

async function forgetAll(): Promise<void> {
  cache.clear();
  inflight.clear();
  const all = (await sessionStore()?.get(null).catch(() => ({}))) ?? {};
  const keys = Object.keys(all).filter((k) => k.startsWith(SESSION_PREFIX));
  if (keys.length) await sessionStore()?.remove(keys).catch(() => undefined);
}

export async function miguelRequest(method: string, path: string, body?: unknown): Promise<MiguelReply> {
  if (!allowedRequest(method, path)) return { ok: false, status: 0, error: 'Pedido no permitido.' };
  const cfg = await config();
  if (!cfg) return { ok: false, status: 0, error: 'Falta configurar Miguel (Ajustes › Miguel).' };
  if (rejectedKey === cfg.key) return { ok: false, status: 401, error: ERRORS[401]! };
  const ttl = method === 'GET' ? cacheMs(path) : 0;
  const hit = ttl ? await fromCache(path, ttl) : undefined;
  if (hit?.fresh) return hit.reply;
  if (method === 'GET') {
    const same = inflight.get(path);
    if (same) return hit ? hit.reply : same;
  }
  const run = async (): Promise<MiguelReply> => {
    recent = recent.filter((t) => Date.now() - t < 10_000);
    const gap = recent.length >= 6 ? SUSTAINED_GAP_MS : MIN_GAP_MS;
    const wait = lastAt + gap - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastAt = Date.now();
    recent.push(lastAt);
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
      if (r.ok && ttl) remember(path, ttl, reply); // las escrituras de la mensajería no tocan lo cacheado (paneles, ficha, equipos)
      return reply;
    } catch {
      return { ok: false, status: 0, error: 'Miguel no responde.' };
    }
  };
  const p = queue.then(run, run);
  queue = p.catch(() => undefined);
  if (method === 'GET') {
    inflight.set(path, p);
    void p.finally(() => inflight.delete(path));
  }
  return hit ? hit.reply : p; // copia vencida al instante; la nueva queda para el próximo pedido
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

// --- Avisos de cambios de la mensajería (SSE de Miguel, un solo stream para todas las pestañas) ---------------------------

const subscribers = new Set<chrome.runtime.Port>();
let upstream: AbortController | null = null;
const broadcast = (message: object): void => {
  for (const port of subscribers) {
    try {
      port.postMessage(message);
    } catch {
      subscribers.delete(port);
    }
  }
};
const sleep = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => (clearTimeout(t), resolve()), { once: true });
  });

async function runEvents(ac: AbortController): Promise<void> {
  let delay = 5000;
  while (!ac.signal.aborted) {
    const cfg = await config();
    if (!cfg || rejectedKey === cfg.key) return void broadcast({ down: true, fatal: cfg ? ERRORS[401] : 'Falta configurar Miguel.' });
    try {
      const r = await fetch(cfg.base + MIGUEL_EVENTS_PATH, { headers: { Authorization: `Bearer ${cfg.key}`, Accept: 'text/event-stream' }, credentials: 'omit', cache: 'no-store', signal: ac.signal });
      if (r.status === 401) {
        rejectedKey = cfg.key;
        return void broadcast({ down: true, fatal: ERRORS[401] });
      }
      if (!r.ok || !r.body) throw new Error(String(r.status));
      broadcast({ up: true });
      delay = 5000;
      const reader = r.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        for (let i = buf.indexOf('\n\n'); i >= 0; i = buf.indexOf('\n\n')) {
          if (/^event: cambio$/m.test(buf.slice(0, i))) broadcast({ cambio: true });
          buf = buf.slice(i + 2);
        }
        if (buf.length > 10_000) buf = '';
      }
    } catch {
      if (ac.signal.aborted) return;
    }
    broadcast({ down: true });
    await sleep(delay, ac.signal);
    delay = Math.min(delay * 2, 60_000);
  }
}

function serveEvents(port: chrome.runtime.Port): void {
  subscribers.add(port);
  if (!upstream) {
    const ac = new AbortController();
    upstream = ac;
    void runEvents(ac).finally(() => {
      if (upstream === ac) upstream = null;
    });
  }
  port.onDisconnect.addListener(() => {
    subscribers.delete(port);
    if (subscribers.size === 0) {
      upstream?.abort();
      upstream = null;
    }
  });
}

export function installMiguelServer(): void {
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
    if (port.name !== MIGUEL_VIDEO_PORT && port.name !== MIGUEL_EVENTS_PORT) return;
    if (!fromGavriel(port.sender) && !(port.sender && fromExtension(port.sender))) return port.disconnect();
    if (port.name === MIGUEL_EVENTS_PORT) serveEvents(port);
    else serveVideo(port);
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && (MIGUEL_KEY in changes || MIGUEL_URL in changes)) {
      void forgetAll();
      rejectedKey = null;
      upstream?.abort(); // se reconecta con la clave nueva
      upstream = null;
      if (subscribers.size) {
        const ac = new AbortController();
        upstream = ac;
        void runEvents(ac).finally(() => {
          if (upstream === ac) upstream = null;
        });
      }
    }
  });
}
