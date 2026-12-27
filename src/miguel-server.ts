/**
 * Fondo: único lugar que habla con Miguel (ver shared/miguel.ts). La clave sale de `chrome.storage.local` en cada pedido y
 * nunca se manda a la pestaña: la pestaña solo recibe los datos.
 *
 * - Pedidos JSON por mensaje (`MIGUEL_MESSAGE`), contra la lista cerrada `allowedRequest`, con caché por ruta. Las salidas van
 *   espaciadas (Miguel pide no más de un pedido por segundo sostenido) pero una lectura no espera la respuesta de la anterior.
 * - Eficiencia: la misma lectura pedida a la vez se hace una sola vez (`inflight`); lo que casi no cambia (paneles, ficha,
 *   equipos) se guarda también en chrome.storage.session, porque el service worker se duerme a los 30 s y perdería la caché en
 *   memoria; la separación entre pedidos sube de 100 ms a 1 s cuando hay ráfagas largas (tope de Miguel: ~1 por segundo
 *   sostenido). Los avisos de cambios de la mensajería llegan por el SSE de Miguel (`/api/mensajes/eventos`): un solo
 *   stream compartido por todas las pestañas, sin polling.
 * - Video en vivo por un puerto (`MIGUEL_VIDEO_PORT`): el MJPEG de la app operador se lee acá y se pasan los cuadros JPEG a
 *   la pestaña, con un tope de cuadros por segundo. Al cerrarse el puerto se corta la conexión.
 */
import { fromGavriel } from './notifications';
import { bytesToBase64 } from './shared/font-bytes';
import { TsDemuxer } from './shared/ts-demux';
import { MjpegParser } from './shared/mjpeg';
import { asRecord } from './shared/schema';
import { DEFAULT_MIGUEL_URL, MIGUEL_EVENTS_PATH, MIGUEL_EVENTS_PORT, MIGUEL_KEY, MIGUEL_MESSAGE, MIGUEL_URL, MIGUEL_VIDEO_PORT, allowedRequest, cacheMs, isMiguelKey, normalizeBase, videoPath } from './shared/miguel';
import { snapshotPath, videoSrcPath, type VideoSrc } from './shared/miguel-video';

export interface MiguelReply {
  ok: boolean;
  status: number;
  data?: unknown;
  error?: string;
}

const MIN_GAP_MS = 100;
const SUSTAINED_GAP_MS = 1000;
/** Tantas como cuadros puede tener la pared (MAX_CHANNELS): un grabador de 16 canales entra entero. */
export const MAX_STREAMS = 16;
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
/** Turno de salida (solo el espaciado) y última escritura: lo que sale después de una escritura espera que termine. */
let turn: Promise<unknown> = Promise.resolve();
let lastWrite: Promise<unknown> = Promise.resolve();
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
  const takeTurn = async (): Promise<void> => {
    recent = recent.filter((t) => Math.abs(Date.now() - t) < 10_000);
    const gap = recent.length >= 6 ? SUSTAINED_GAP_MS : MIN_GAP_MS;
    const wait = Math.min(gap, lastAt + gap - Date.now()); // con tope: si el reloj de la PC se atrasa no queda esperando de más
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastAt = Date.now();
    recent.push(lastAt);
  };
  const run = async (): Promise<MiguelReply> => {
    if (rejectedKey === cfg.key) return { ok: false, status: 401, error: ERRORS[401]! }; // la rechazaron mientras esperaba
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
  const slot = Promise.all([turn, lastWrite]).then(takeTurn);
  turn = slot;
  const p = slot.then(run);
  if (method !== 'GET') lastWrite = p.catch(() => undefined);
  if (method === 'GET') {
    inflight.set(path, p);
    void p.finally(() => inflight.delete(path));
  }
  return hit ? hit.reply : p; // copia vencida al instante; la nueva queda para el próximo pedido
}

/**
 * Una sola conexión a Miguel por cámara (grabador + canal), repartida entre todos los que la miran (cuadro de Gavriel,
 * pared, otras pestañas): cada uno recibe a su propio ritmo y el cuadro se codifica una sola vez. Se corta al irse el último.
 */
/** `wall`: lo pidió el operador (F, la pared): tiene prioridad sobre el video de fondo de los cuadros de Gavriel. */
interface Viewer { port: chrome.runtime.Port; fps: number; last: number; wall: boolean }
/** `gop`: en H.264, los mensajes desde el último cuadro clave (quien se suma arranca ahí, sin esperar el próximo). */
interface Feed { viewers: Set<Viewer>; ac: AbortController; gop: object[]; started?: boolean; idle?: ReturnType<typeof setTimeout> }
/**
 * Sin nadie mirando, la conexión sigue viva este rato: reabrir la cámara (salir y volver a la pared, pasar de una a todas)
 * arranca al instante desde el último cuadro clave, en vez de esperar de nuevo a Miguel (hasta ~13 s en Hik-Partner Pro).
 */
export const LINGER_MS = 20_000;
/** Sin cabeceras de Miguel en este tiempo: colgado. */
export const RESPONSE_TIMEOUT_MS = 20_000;
/** Conexión abierta pero muda (Hik-Partner Pro tarda hasta ~13 s en el primer cuadro clave): colgada. */
export const SILENCE_TIMEOUT_MS = 25_000;
const MAX_GOP = 300;
/**
 * Con structured clone (Chrome 148+, `message_serialization` en el manifiesto) los cuadros viajan como bytes: sin base64 (33 %
 * menos y sin convertir ida y vuelta en cada cuadro). En un Chrome anterior los mensajes siguen en JSON y van en base64.
 */
const RAW_BYTES = Number(/Chrome\/(\d+)/.exec(navigator.userAgent)?.[1] ?? 0) >= 148;
const pack = (bytes: Uint8Array): Uint8Array | string => (RAW_BYTES ? bytes : bytesToBase64(bytes));
const feeds = new Map<string, Feed>();

function closeFeed(key: string, feed: Feed): void {
  clearTimeout(feed.idle);
  if (feeds.get(key) === feed) feeds.delete(key);
  feed.ac.abort();
}

function dropViewer(key: string, v: Viewer): void {
  const feed = feeds.get(key);
  if (!feed?.viewers.delete(v) || feed.viewers.size) return;
  clearTimeout(feed.idle);
  feed.idle = setTimeout(() => !feed.viewers.size && closeFeed(key, feed), LINGER_MS);
}

/** Mensaje a quien pierde su cámara para dejarle lugar a la pared: suelta y vuelve el video de Gavriel (sin probar MJPEG). */
export const YIELDED = { error: 'Cámara cedida a la pared de cámaras.', status: 503 };

/**
 * Lugar para una cámara nueva: primero se cierran las que nadie mira; si no alcanza y la pide la pared (`wall`), se le quita
 * a los cuadros de Gavriel de fondo (en cualquier pestaña), que vuelven a su propio video. La pared nunca le saca a otra pared.
 */
export function makeRoom(wall = false): boolean {
  for (const [key, feed] of feeds) if (feeds.size >= MAX_STREAMS && !feed.viewers.size) closeFeed(key, feed);
  if (wall) {
    for (const [key, feed] of feeds) {
      if (feeds.size < MAX_STREAMS) break;
      if ([...feed.viewers].some((v) => v.wall)) continue;
      tell(feed, YIELDED);
      closeFeed(key, feed);
    }
  }
  return feeds.size < MAX_STREAMS;
}

function tell(feed: Feed, message: object): void {
  for (const v of feed.viewers) {
    try {
      v.port.postMessage(message);
    } catch {
      /* la pestaña se fue: lo saca su onDisconnect */
    }
  }
}

async function runFeed(key: string, path: string, feed: Feed): Promise<void> {
  /** `status`: el de Miguel (403 = sin permiso de video: quien mira no reintenta). */
  const end = (error: string, status = 0): void => {
    if (!feed.ac.signal.aborted) tell(feed, { error, ...(status ? { status } : {}) });
    closeFeed(key, feed);
  };
  const cfg = await config();
  if (!cfg) return end('Falta configurar Miguel (Ajustes › Miguel).');
  // Miguel colgado (visto el 16/12/2026: ni cabeceras en minutos): sin respuesta o callado un rato, se corta y se avisa
  let hung = false;
  let guard: ReturnType<typeof setTimeout> | undefined;
  const arm = (ms: number): void => {
    clearTimeout(guard);
    guard = setTimeout(() => {
      hung = true;
      feed.ac.abort();
    }, ms);
  };
  arm(RESPONSE_TIMEOUT_MS);
  try {
    const r = await fetch(cfg.base + path, { headers: { Authorization: `Bearer ${cfg.key}` }, credentials: 'omit', cache: 'no-store', signal: feed.ac.signal });
    if (!r.ok || !r.body) {
      const data = await r.json().catch(() => null);
      // con 403 va el motivo de Miguel (sin permiso, o «solo con alerta» y la cuenta no tiene una)
      return end(String(asRecord(data)?.error ?? ERRORS[r.status] ?? `Sin video (${r.status}).`).slice(0, 200), r.status);
    }
    const reader = r.body.getReader();
    arm(SILENCE_TIMEOUT_MS);
    if (path.includes('fmt=ts')) {
      // H.264 (lo que usa la app operador de Miguel): se separan los cuadros y van todos (no se pueden saltear: dependen del anterior)
      const demux = new TsDemuxer();
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        arm(SILENCE_TIMEOUT_MS);
        for (const au of demux.push(value)) {
          const message = { h264: pack(au.data), key: au.key, pts: au.pts, codec: demux.codec };
          feed.started = true;
          if (au.key) feed.gop = [message];
          else if (feed.gop.length && feed.gop.length < MAX_GOP) feed.gop.push(message);
          else if (feed.gop.length) feed.gop = [];
          tell(feed, message);
        }
      }
      return end('Se cortó el video.');
    }
    const parser = new MjpegParser();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      arm(SILENCE_TIMEOUT_MS);
      const now = Date.now();
      let due = false;
      for (const v of feed.viewers) if (now - v.last >= 1000 / v.fps) due = true;
      const frame = parser.push(value, due);
      if (!frame) continue;
      const message = { frame: pack(frame) };
      for (const v of feed.viewers) {
        if (now - v.last < 1000 / v.fps) continue;
        v.last = now;
        try {
          v.port.postMessage(message);
        } catch {
          /* idem */
        }
      }
    }
    end('Se cortó el video.');
  } catch {
    if (hung) {
      tell(feed, { error: 'Miguel no responde.', status: 504 });
      return closeFeed(key, feed);
    }
    end('Miguel no responde.');
  } finally {
    clearTimeout(guard);
  }
}

/**
 * Cuadro de espera: la última foto que Miguel tiene guardada de ese canal (la devuelve al instante; el H.264 de Hik-Partner
 * Pro tarda hasta ~13 s en su primer cuadro clave). Una sola por conexión nueva, nunca en bucle, y solo si todavía no llegó video.
 */
/** Una foto que tarda más que esto la sacó Miguel en el momento (la guardada sale al instante). */
const SNAP_FRESH_MS = 3000;
async function sendSnapshot(feed: Feed, path: string): Promise<void> {
  const cfg = await config();
  if (!cfg) return;
  try {
    const asked = Date.now();
    const r = await fetch(cfg.base + path, { headers: { Authorization: `Bearer ${cfg.key}` }, credentials: 'omit', signal: feed.ac.signal });
    if (!r.ok || !(r.headers.get('content-type') ?? '').startsWith('image/')) return;
    const bytes = new Uint8Array(await r.arrayBuffer());
    if (bytes.length < 100 || bytes.length > 2_000_000 || feed.started || feed.ac.signal.aborted) return;
    // Miguel no dice de cuándo es: si contestó al instante es la guardada (de hasta 10 min); si tardó, la sacó recién
    const fresh = Date.now() - asked > SNAP_FRESH_MS;
    const message = { frame: pack(bytes), still: true, ...(fresh ? { takenAt: Date.now() } : {}) };
    for (const v of feed.viewers) {
      try {
        v.port.postMessage(message);
      } catch {
        /* la pestaña se fue */
      }
    }
  } catch {
    /* sin foto: se espera el video */
  }
}

export function serveVideo(port: chrome.runtime.Port): void {
  let joined: { key: string; v: Viewer } | null = null;
  port.onDisconnect.addListener(() => joined && dropViewer(joined.key, joined.v));
  port.onMessage.addListener((raw: unknown) => {
    if (joined) return;
    const m = asRecord(raw);
    const h264 = m?.codec === 'h264';
    const hd = m?.hd !== false;
    const path = m?.src !== undefined ? videoSrcPath(m.src, h264, hd) : videoPath(String(m?.serial ?? ''), Number(m?.channel), h264, hd);
    const fps = Math.min(10, Math.max(0.5, Number(m?.fps) || 4));
    const wall = m?.wall === true;
    if (!path) return port.postMessage({ error: 'Cámara inválida.' });
    let feed = feeds.get(path);
    if (!feed) {
      if (!makeRoom(wall)) return port.postMessage({ error: 'Demasiadas cámaras abiertas a la vez.' });
      feed = { viewers: new Set(), ac: new AbortController(), gop: [] };
      feeds.set(path, feed);
      void runFeed(path, path, feed);
      const src: VideoSrc = m?.src !== undefined ? (m.src as VideoSrc) : { kind: 'hpp', serial: String(m?.serial ?? ''), channel: Number(m?.channel) };
      const snap = h264 ? snapshotPath(src) : null;
      if (snap) void sendSnapshot(feed, snap);
    }
    clearTimeout(feed.idle); // alguien vuelve a mirar: sigue la misma conexión
    const v: Viewer = { port, fps, last: 0, wall };
    feed.viewers.add(v);
    joined = { key: path, v };
    for (const message of feed.gop) port.postMessage(message); // H.264: arranca en el último cuadro clave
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
