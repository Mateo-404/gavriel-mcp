/**
 * Escucha pasiva de dos respuestas que Gavriel ya recibe (mundo de la página, world: MAIN):
 * el historial de llamadas (`/api/sip/calls`) y la cuenta (`/api/accounts/<id>`).
 *
 * No hace pedidos propios (los de lectura van por gavriel-api.ts), no envía el token a ningún lado y no cambia lo que recibe la página:
 * `fetch` devuelve la misma respuesta (se lee una copia) y en XHR solo se agrega un oyente de fin.
 * Lo que sale hacia el mundo aislado es mínimo y ya filtrado (ver shared/gavriel-data.ts): nombre,
 * dirección, contactos y llamadas; nunca cabeceras, tokens ni las URLs firmadas de las grabaciones.
 *
 * Como el script aislado puede arrancar después de que llegaron los datos, se guarda la última
 * versión de cada respuesta y se reenvía cuando el aislado lo pide (evento de repetición).
 */
import { alarmGate } from '../shared/alarm-gate';
import { fault } from '../shared/fault';
import { ATTR } from '../shared/html-attrs';
import { asRecord } from '../shared/schema';
import { accountIdFromLocation } from '../shared/routes';
import { TAP_EVENT, TAP_REPLAY_EVENT } from '../shared/constants';
import { ResponseCache, isApiPath, isMutation, listTtl, sanitizeHeaders, warmPaths } from '../shared/dedupe';
import { DEFAULT_EVENTS_TEMPLATE, PREFETCH_GAP_MS, PrefetchPlan, eventsTemplateOf, nextEventsPage, prefetchPaths, rankPending } from '../shared/account-prefetch';
import { type LiveEntry, LiveVersions, accountDetailOf, canReuse, canReuseAccount, liveAccountOf, parseFrame } from '../shared/live-cache';
import { fixEmptySort } from '../shared/request-fixes';
import { parsePending } from '../shared/event-alerts';
import { classifyUrl, parseAccount, parseCalls } from '../shared/gavriel-data';
import { accountEventsOf, parseAccountEvents } from '../shared/account-events';
import { SERVED_PROPS, serveFromCache } from './xhr-dedupe';
import { BURST_PATHS, BurstTable, burstMode, burstPath } from '../shared/burst-cache';
import { HIDE_MS, type Hidden, filterClosed, isCloseWrite, newestByAccount } from '../shared/closing-hide';

declare global {
  interface XMLHttpRequest {
    __gvUrl?: string;
    __gvMethod?: string;
    __gvAuth?: string | undefined;
    __gvAborted?: boolean;
    __gvNoWait?: boolean;
    /** Precarga de la extensión (no enseña el molde de la URL de eventos). */
    __gvWarm?: boolean;
    /** Ya lleva `Cache-Control: no-cache` (no se agrega dos veces si el pedido vuelve a pasar por send). */
    __gvBypass?: boolean;
  }
}

/**
 * Última cabecera de sesión que la propia página mandó. Vive solo en esta variable (mundo de la página):
 * no se guarda, no se escribe en el DOM ni sale al mundo aislado. Solo la usa gavriel-api.ts para lecturas.
 */
let lastAuth: string | undefined;
export const getAuthHeader = (): string | undefined => lastAuth;

/** Interruptor de Ajustes (bridge.ts lo refleja en <html>). */
const dedupeOn = (): boolean => document.documentElement.hasAttribute(ATTR.dedupe);

/** Tarjeta de evento del panel de Gavriel. */
const PANEL_CARD = '.monitoring-panel-event-card';
/** Id de la cuenta de una tarjeta del panel: `item.account.id` en las props de React (unos pocos niveles arriba). */
export function accountIdOfCard(card: Element): string | null {
  try {
    const key = Object.keys(card).find((k) => k.startsWith('__reactFiber'));
    let fiber = key ? (card as unknown as Record<string, { return?: unknown; memoizedProps?: unknown } | undefined>)[key] : undefined;
    for (let depth = 0; fiber && depth < 6; depth++) {
      const id = asRecord(asRecord(asRecord(fiber.memoizedProps)?.item)?.account)?.id;
      if (typeof id === 'string' && /^c[a-z0-9]{20,32}$/.test(id)) return id;
      fiber = fiber.return as typeof fiber;
    }
  } catch {
    /* sin React: nada */
  }
  return null;
}

export function installNetTap(): void {
  const responses = new ResponseCache();
  const prefetching = new Map<string, Promise<void>>(); // precargas en camino, por clave de caché
  const lists = new Map<number, ResponseCache>(); // una caché por vida útil: ver listTtl
  const listCache = (ttl: number): ResponseCache => {
    let c = lists.get(ttl);
    if (!c) lists.set(ttl, (c = new ResponseCache(ttl)));
    return c;
  };
  // Cada escritura sube la generación: una respuesta que salió antes de la escritura no se guarda (traería datos viejos)
  let generation = 0;
  let eventsTemplate = DEFAULT_EVENTS_TEMPLATE;
  /** Solo números y nombres de avisos (nunca datos): para medir en vivo la caché de la cuenta. */
  const liveStats = { acc: 0, glob: 0, reuse: 0, storm: 0, names: new Map<string, number>() };
  const live = new LiveVersions(); // pantalla de la cuenta: caché por evento (ver shared/live-cache.ts)
  const liveCache = new Map<string, LiveEntry>();
  /** Fichas de cuenta (hasta ~1 MB cada una): pocas. */
  const accountCache = new Map<string, LiveEntry>();
  const dropAll = (): void => {
    generation++;
    responses.clear();
    for (const c of lists.values()) c.clear();
    liveCache.clear();
    accountCache.clear();
    bursts.clear();
    live.bump(null);
  };
  const bursts = new BurstTable();
  let sockets = 0;
  // Aviso de tiempo real caído: si el socket ya funcionó y no llega nada (ni el ping de ~25 s) en SOCKET_ALIVE_MS, se marca <html>.
  // El sondeo de Gavriel cada 20 s lo disimula y su «Hace N s» recién aparece a los 30 s sin datos.
  setInterval(() => {
    if (sockets === 0) return;
    document.documentElement.toggleAttribute(ATTR.socketDown, !live.isAlive(Date.now()));
    const names = [...liveStats.names].map(([n, c]) => `${n}=${c}`).join(',');
    document.documentElement.setAttribute(ATTR.liveStats, `cuenta:${liveStats.acc} global:${liveStats.glob} reuso:${liveStats.reuse} tormenta:${liveStats.storm} ${names}`);
  }, 5000);

  // Se escuchan (solo lectura) los avisos del socket que la propia página ya tiene abierto: no se abre otro ni se envía nada.
  // Se engancha la primera vez que la página usa el socket (socket.io manda un «ping» cada ~25 s).
  const wsSend = typeof WebSocket === 'undefined' ? undefined : WebSocket.prototype.send;
  if (wsSend) WebSocket.prototype.send = function (this: WebSocket & { __gvLive?: boolean }, ...a: Parameters<WebSocket['send']>) {
    try {
      if (!this.__gvLive && new URL(this.url).host === 'app.gavriel.com.ar') {
        this.__gvLive = true;
        // Un socket nuevo es una reconexión: lo guardado puede venir de antes del corte (Gavriel además invalida todo)
        if (sockets++ > 0) dropAll();
        this.addEventListener('message', (event: MessageEvent) => {
          live.alive(Date.now());
          const frame = parseFrame(event.data);
          if (frame) {
            live.bump(frame.accountId, Date.now()); // sin cuenta clara: global (todo se vuelve a pedir)
            if (frame.accountId) liveStats.acc++;
            else liveStats.glob++;
            if (/^[a-z-]{1,40}$/.test(frame.name) && (liveStats.names.has(frame.name) || liveStats.names.size < 12)) liveStats.names.set(frame.name, (liveStats.names.get(frame.name) ?? 0) + 1);
          }
        });
        this.addEventListener('close', () => live.drop());
      }
    } catch (error) {
      fault('net-socket', error); // sin caché por evento
    }
    return wsSend!.apply(this, a);
  };

  // Gavriel escribe en la consola con cada aviso del socket: con el modo liviano se silencian log/info/debug (warn y error siguen)
  try {
    const c = (globalThis as unknown as { console: Record<'log' | 'info' | 'debug', (...x: unknown[]) => void> }).console;
    for (const level of ['log', 'info', 'debug'] as const) {
      const original = c[level];
      c[level] = function (...x: unknown[]) {
        if (document.documentElement.hasAttribute(ATTR.lite)) return;
        return original.apply(this, x);
      };
    }
  } catch {
    /* consola intacta */
  }
  const latest = new Map<string, string>(); // 'calls' | 'account:<id>' -> detalle ya serializado

  const emit = (key: string, detail: string): void => {
    latest.set(key, detail);
    if (latest.size > 20) latest.delete(latest.keys().next().value as string); // las cuentas viejas se olvidan
    document.dispatchEvent(new CustomEvent(TAP_EVENT, { detail }));
  };

  // Cuenta recién cerrada (ver shared/closing-hide.ts): no vuelve a NUEVO por un instante mientras Gavriel procesa el cierre
  const hiddenClosed = new Map<string, Hidden>();
  let newestSeen = new Map<string, number>();
  const noteClose = (method: string, url: string, body: unknown): ((ok: boolean) => void) | null => {
    if (!isCloseWrite(method, url, body)) return null;
    const id = accountIdFromLocation(location.pathname, location.search);
    if (!id) return null;
    const now = Date.now();
    hiddenClosed.set(id, { base: newestSeen.get(id) ?? now, until: now + HIDE_MS });
    return (ok) => {
      if (!ok) hiddenClosed.delete(id);
    };
  };
  const filtered = new WeakMap<XMLHttpRequest, { raw: string; text: string }>();
  /** Texto de la lista del panel sin las cuentas recién cerradas (el mismo texto si no hay nada que sacar). */
  const pendingText = (raw: string): string => {
    if (hiddenClosed.size === 0 || !raw) return raw;
    try {
      const out = filterClosed(JSON.parse(raw), hiddenClosed, Date.now());
      return out === null ? raw : JSON.stringify(out);
    } catch (error) {
      fault('net-closing', error);
      return raw;
    }
  };
  const isPendingXhr = (xhr: XMLHttpRequest): boolean => !!xhr.__gvUrl && (xhr.__gvMethod ?? 'GET').toUpperCase() === 'GET' && classifyUrl(xhr.__gvUrl) === 'pending';
  for (const prop of ['responseText', 'response'] as const) {
    const desc = Object.getOwnPropertyDescriptor(XMLHttpRequest.prototype, prop);
    const get = desc?.get;
    if (!desc || !get) continue;
    Object.defineProperty(XMLHttpRequest.prototype, prop, {
      ...desc,
      get(this: XMLHttpRequest) {
        const value: unknown = get.call(this);
        if (this.readyState !== 4 || !isPendingXhr(this) || (hiddenClosed.size === 0 && !filtered.has(this))) return value;
        try {
          if (prop === 'response' && this.responseType === 'json') {
            const out = value === null || hiddenClosed.size === 0 ? null : filterClosed(value, hiddenClosed, Date.now());
            return out ?? value;
          }
          if (typeof value !== 'string') return value;
          const memo = filtered.get(this);
          if (memo?.raw === value) return memo.text;
          const text = pendingText(value);
          filtered.set(this, { raw: value, text });
          return text;
        } catch (error) {
          fault('net-closing', error);
          return value;
        }
      },
    });
  }

  const handle = (url: string, body: unknown): void => {
    try {
      const kind = classifyUrl(url);
      if (kind === 'calls') {
        emit('calls', JSON.stringify({ kind, calls: parseCalls(body) }));
      } else if (kind === 'pending') {
        newestSeen = newestByAccount(body);
        const pending = parsePending(body);
        alarmGate.observe(pending, Date.now());
        emit('pending', JSON.stringify({ kind, pending }));
        queueAccounts(rankPending(body)); // precarga de las cuentas más urgentes (ver shared/account-prefetch.ts)
      } else if (kind === 'account') {
        const account = parseAccount(body);
        if (account) emit(`account:${account.id}`, JSON.stringify({ kind, account }));
      } else {
        // Eventos de la cuenta (pantalla de la cuenta): solo lo que usan los mensajes de WhatsApp, ya recortado (shared/account-events.ts)
        const accountId = accountEventsOf(url);
        if (accountId) emit(`events:${accountId}`, JSON.stringify({ kind: 'events', accountId, events: parseAccountEvents(body) }));
      }
    } catch (error) {
      fault('net-tap', error); // una respuesta inesperada nunca debe afectar a la página
    }
  };

  const originalFetch = window.fetch;
  const patchedFetch = function (this: unknown, ...args: Parameters<typeof fetch>): Promise<Response> {
    const result = originalFetch.apply(this, args);
    try {
      const input = args[0];
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url;
      const method = args[1]?.method ?? (input instanceof Request ? input.method : 'GET');
      if (isMutation(method) && isApiPath(url)) {
        const closing = noteClose(method, url, args[1]?.body);
        if (closing) void result.then((r) => closing(r.ok), () => closing(false));
        // el cierre rápido y otras escrituras van por fetch. Se vacía al salir Y al terminar: un GET que salió en medio podría
        // traer datos de antes de que el servidor aplicara la escritura y quedar guardado minutos
        dropAll();
        void result.finally(dropAll).catch(() => {});
      }
      if (classifyUrl(url) || accountEventsOf(url)) {
        void result.then((response) => (response.ok ? response.clone().json().then((b) => handle(url, b)) : undefined)).catch(() => {});
      }
    } catch (error) {
      fault('net-fetch', error);
    }
    return result;
  };
  window.fetch = Object.assign(patchedFetch, originalFetch);

  const open = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (this: XMLHttpRequest, method: string, url: string | URL, ...rest: unknown[]) {
    // Único cambio a un pedido de la página: quitar el `sortBy=` vacío de la lista de cuentas (el servidor lo rechaza con 400)
    const fixed = typeof url === 'string' ? fixEmptySort(url, String(method)) : url;
    this.__gvUrl = String(fixed);
    this.__gvMethod = String(method);
    this.__gvAuth = undefined;
    // Un XHR reutilizado no hereda nada del pedido anterior (ni la marca de «no esperar» ni una respuesta servida de memoria)
    this.__gvNoWait = false;
    this.__gvBypass = false;
    for (const prop of SERVED_PROPS) if (Object.prototype.hasOwnProperty.call(this, prop)) delete (this as unknown as Record<string, unknown>)[prop];
    return (open as (...a: unknown[]) => void).call(this, method, fixed, ...rest);
  } as typeof XMLHttpRequest.prototype.open;

  const setHeader = XMLHttpRequest.prototype.setRequestHeader;
  XMLHttpRequest.prototype.setRequestHeader = function (this: XMLHttpRequest, name: string, value: string) {
    if (name.toLowerCase() === 'authorization') {
      this.__gvAuth = value;
      // solo la sesión de la propia API de Gavriel, en memoria de la página: ver gavriel-api.ts
      if (this.__gvUrl && isApiPath(this.__gvUrl) && new URL(this.__gvUrl, location.href).origin === 'https://app.gavriel.com.ar') {
        const first = !lastAuth;
        lastAuth = value;
        // Al recargar en la pantalla de una cuenta, la página pide sus eventos recién ~1,3 s después de su primer pedido (espera
        // a la ficha): con la sesión ya conocida se adelantan los de esa cuenta.
        if (first) {
          const id = accountIdFromLocation(location.pathname, location.search);
          if (id) queueMicrotask(() => { for (const path of prefetchPaths(id, eventsTemplate)) void warmOne(path); });
        }
      }
    }
    return setHeader.call(this, name, value);
  };

  const abort = XMLHttpRequest.prototype.abort;
  XMLHttpRequest.prototype.abort = function (this: XMLHttpRequest) {
    this.__gvAborted = true; // un pedido en espera de una precarga no se manda ni se responde
    return abort.call(this);
  };

  // Aciertos de caché (solo números) en <html data-gv-cache>: GET a /api/ que pidió la página y cuántos se respondieron de memoria
  const stats = { get: 0, hit: 0 };
  let statsTimer = 0;
  const publish = (): void => {
    if (statsTimer) return;
    statsTimer = window.setTimeout(() => {
      statsTimer = 0;
      document.documentElement.setAttribute(ATTR.cacheStats, `${stats.hit}/${stats.get} ${stats.get ? Math.round((100 * stats.hit) / stats.get) : 0}%`);
    }, 2000);
  };
  const serve = (xhr: XMLHttpRequest, u: string, cached: Parameters<typeof serveFromCache>[2]): boolean => {
    const ok = serveFromCache(xhr, u, isPendingXhr(xhr) ? { ...cached, text: pendingText(cached.text) } : cached);
    if (ok) stats.hit++, publish();
    return ok;
  };
  /** Precargas en vuelo (URL completa → termina): la página que pide lo mismo la espera en vez de pedirlo otra vez. */
  const warmInflight = new Map<string, Promise<void>>();
  /** Si hay una precarga en vuelo de esta URL, el pedido de la página la espera (máx. 8 s) y vuelve a pasar por el send parchado. */
  const joinWarm = (xhr: XMLHttpRequest, key: string, args: Parameters<XMLHttpRequest['send']>): boolean => {
    const pending = xhr.__gvWarm || xhr.__gvNoWait ? undefined : warmInflight.get(key);
    if (!pending) return false;
    void Promise.race([pending, new Promise<void>((r) => setTimeout(r, 8000))]).then(() => {
      if (xhr.__gvAborted || xhr.readyState !== 1) return; // la página lo canceló mientras tanto
      try {
        xhr.__gvNoWait = true; // la segunda vuelta no espera de nuevo: sale de la copia o a la red
        XMLHttpRequest.prototype.send.apply(xhr, args);
      } catch {
        /* el pedido ya no es válido */
      }
    });
    return true;
  };
  /** Anota un pedido que sale a la red (de la página o de la precarga) para que los idénticos lo esperen. */
  const markInflight = (xhr: XMLHttpRequest, key: string): void => {
    let finish!: () => void;
    warmInflight.set(key, new Promise<void>((r) => (finish = r)));
    xhr.addEventListener('loadend', () => {
      warmInflight.delete(key);
      finish();
    }, { once: true });
  };
  const send = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function (this: XMLHttpRequest, ...args: Parameters<XMLHttpRequest['send']>) {
    const url = this.__gvUrl;
    const method = this.__gvMethod ?? 'GET';
    // Cualquier escritura a la API puede cambiar lo guardado: se descarta todo
    if (url && isMutation(method) && isApiPath(url)) {
      dropAll();
      this.addEventListener('loadend', () => dropAll(), { once: true });
      const closing = noteClose(method, url, args[0]);
      if (closing) this.addEventListener('loadend', () => closing(this.status >= 200 && this.status < 300), { once: true }); // y otra vez al terminar (ver el fetch de arriba)
    }
    this.__gvAborted = false;
    // Los GET de la API nunca esperan en la caché HTTP de Chrome: si un pedido idéntico queda en vuelo (lento o colgado), Chrome
    // encola los siguientes detrás de él y la lista de eventos quedaba «cargando» para siempre (visto en vivo el 19/12/2026 en una
    // cuenta con tormenta de eventos). `Cache-Control: no-cache` en el pedido hace que Chrome lo mande directo (como cache: reload).
    if (url && method.toUpperCase() === 'GET' && isApiPath(url) && !this.__gvBypass) {
      this.__gvBypass = true;
      try {
        setHeader.call(this, 'Cache-Control', 'no-cache');
      } catch {
        /* ya enviado: sigue como estaba */
      }
    }
    if (url && !this.__gvNoWait && method.toUpperCase() === 'GET' && isApiPath(url)) stats.get++, publish();
    // Leer la respuesta (también la servida de memoria, que dispara los mismos eventos): antes de cualquier atajo de la caché
    if (url && (classifyUrl(url) || accountEventsOf(url))) {
      this.addEventListener('load', () => {
        try {
          if (this.status < 200 || this.status >= 300) return;
          const body = this.responseType === '' || this.responseType === 'text' ? JSON.parse(this.responseText) : this.response;
          handle(url, body);
        } catch (error) {
          fault('net-tap', error);
        }
      });
    }
    // Ficha de la cuenta (980 KB sin comprimir): volver a abrirla la reutiliza mientras no llegue nada de esa cuenta (ver live-cache.ts)
    const detail = url && method.toUpperCase() === 'GET' && dedupeOn() ? accountDetailOf(url) : null;
    if (url && detail) {
      const key = new URL(url, location.href).href;
      const now = Date.now();
      const stamp = live.stampAccount(detail);
      const entry = accountCache.get(key);
      if (canReuseAccount(entry, stamp, live.isAlive(now), now) && serve(this, url, entry!)) return;
      if (joinWarm(this, key, args)) return;
      if (!this.__gvWarm) markInflight(this, key);
      const gen = generation;
      this.addEventListener('load', () => {
        try {
          if (gen !== generation || this.status < 200 || this.status >= 300) return;
          if (this.responseType !== '' && this.responseType !== 'text' && this.responseType !== 'json') return;
          accountCache.delete(key);
          accountCache.set(key, {
            stamp,
            at: Date.now(),
            status: this.status,
            statusText: this.statusText,
            text: this.responseType === 'json' ? JSON.stringify(this.response) : this.responseText,
            headers: sanitizeHeaders(this.getAllResponseHeaders()),
          });
          if (accountCache.size > 6) accountCache.delete(accountCache.keys().next().value as string);
        } catch (error) {
          fault('net-cache', error);
        }
      });
      // y sigue: el segundo pedido idéntico en 10 s (más abajo) vale aunque el socket no esté
    }
    // Pantalla de la cuenta: eventos e intervención abierta se reutilizan mientras no llegue un aviso que pueda tocar esta cuenta
    const liveAccount = url && method.toUpperCase() === 'GET' && dedupeOn() ? liveAccountOf(url) : null;
    if (url && liveAccount) {
      if (!this.__gvWarm) eventsTemplate = eventsTemplateOf(url) ?? eventsTemplate; // la precarga pide lo mismo que la página
      const key = new URL(url, location.href).href;
      const now = Date.now();
      const stamp = live.stamp(liveAccount);
      const entry = liveCache.get(key);
      if (!this.__gvWarm) live.request(liveAccount, now);
      const storm = live.isStorm(liveAccount, now);
      if (storm) liveStats.storm++;
      if (canReuse(entry, stamp, live.isAlive(now), now, storm) && serve(this, url, entry!)) return void liveStats.reuse++;
      if (joinWarm(this, key, args)) return;
      if (!this.__gvWarm) markInflight(this, key);
      // En tormenta Gavriel vuelve a pedir la lista cada 1–2 s y cada vez CANCELA el pedido anterior (p. ej. «Cargar más»): ese
      // pedido se termina por la vía de la precarga (que nunca se cancela) y queda guardado para el próximo intento de la página.
      // El operador está cargando más eventos: la página siguiente se pide antes de que llegue al final
      const next = this.__gvWarm ? null : nextEventsPage(url);
      if (next) this.addEventListener('loadend', () => {
        if (!warmQueue.includes(next)) warmQueue.push(next);
        void runWarm();
      }, { once: true });
      if (!this.__gvWarm && storm) {
        const again = url;
        this.addEventListener('abort', () => {
          if (!warmQueue.includes(again)) warmQueue.unshift(again);
          void runWarm();
        }, { once: true });
      }
      const gen = generation;
      this.addEventListener('load', () => {
        try {
          if (gen !== generation || this.status < 200 || this.status >= 300) return;
          if (this.responseType !== '' && this.responseType !== 'text' && this.responseType !== 'json') return;
          liveCache.set(key, {
            stamp, // la huella de CUANDO SE PIDIÓ: si llegó un aviso mientras viajaba, no se reutiliza
            at: Date.now(),
            status: this.status,
            statusText: this.statusText,
            text: this.responseType === 'json' ? JSON.stringify(this.response) : this.responseText,
            headers: sanitizeHeaders(this.getAllResponseHeaders()),
          });
          if (liveCache.size > 40) liveCache.delete(liveCache.keys().next().value as string);
        } catch (error) {
          fault('net-cache', error);
        }
      });
      return send.apply(this, args);
    }
    // La cuenta (10 s, segundo pedido idéntico) y las listas de la lista cerrada (ver listTtl) se responden desde memoria
    // Ojo: classifyUrl toma como «cuenta» cualquier /api/accounts/<texto> (p. ej. map-markers o technical-companies): la lista cerrada manda primero
    const ttl = url && method.toUpperCase() === 'GET' && dedupeOn() ? listTtl(url) : null;
    const cache = url && method.toUpperCase() === 'GET' && dedupeOn() ? (ttl ? listCache(ttl) : classifyUrl(url) === 'account' ? responses : undefined) : undefined;
    if (url && cache) {
      // Gavriel rota el token en cada pedido (medido el 3/12/2026): con el token en la clave estas listas nunca coincidían entre
      // visitas. Se guardan sin él: viven solo en esta pestaña, poco tiempo, y cualquier escritura (login/logout incluidos) las vacía.
      // La cuenta tampoco lleva el token en la clave (rota en cada pedido y nunca coincidía): vive 10 s y las escrituras la vacían
      const key = ResponseCache.key(url, undefined);
      const hit = cache.get(key);
      if (hit && serve(this, url, hit)) return; // el segundo pedido idéntico se responde desde memoria
      const pending = hit || this.__gvNoWait ? undefined : prefetching.get(key);
      if (pending) {
        // Hay una precarga en camino de esta misma lista: se espera (máximo 3 s) en vez de pedirla dos veces; si no sirve, se manda de verdad
        const args2 = args;
        const waitMax = new Promise<void>((resolve) => setTimeout(resolve, 3000));
        void Promise.race([pending, waitMax]).then(() => {
          if (this.__gvAborted || this.readyState !== 1) return; // la página lo canceló mientras tanto
          const ready = cache.get(key);
          try {
            if (ready && serve(this, url, ready)) return;
            this.__gvNoWait = true;
            XMLHttpRequest.prototype.send.apply(this, args2); // por el send parchado: guarda la respuesta como cualquier otra
          } catch {
            /* el pedido ya no es válido */
          }
        });
        return;
      }
      const gen = generation;
      this.addEventListener('load', () => {
        try {
          if (gen !== generation) return; // hubo una escritura mientras viajaba: podría traer datos viejos
          // Solo texto o JSON: un arraybuffer o un blob no se puede guardar como texto (se serviría vacío)
          if (this.responseType !== '' && this.responseType !== 'text' && this.responseType !== 'json') return;
          cache.set(key, {
            status: this.status,
            statusText: this.statusText,
            text: this.responseType === '' || this.responseType === 'text' ? this.responseText : JSON.stringify(this.response),
            headers: this.getAllResponseHeaders(),
          });
        } catch (error) {
          fault('net-cache', error);
        }
      });
    }
    let settle: ReturnType<typeof bursts.start> | null = null;
    // Ráfagas (ver shared/burst-cache.ts): un GET idéntico a otro que todavía viaja lo espera; pending-events, además, se reutiliza
    // hasta 15 s si no llegó ningún aviso del socket. Solo lo que no cubre otro caché
    const burst = url && !cache && !this.__gvNoWait && method.toUpperCase() === 'GET' && dedupeOn() ? burstPath(url, location.href) : null;
    if (url && burst) {
      const now = Date.now();
      const stamp = `${generation}:${live.stampAll()}`;
      const entry = bursts.get(burst.key);
      const mode = burstMode(entry, stamp, now, BURST_PATHS.has(burst.path) && live.isAlive(now));
      if (mode === 'hit' && serve(this, url, entry!.result!)) return;
      if (mode === 'wait') {
        const args2 = args;
        const waitMax = new Promise<null>((resolve) => setTimeout(() => resolve(null), 5000));
        void Promise.race([entry!.done, waitMax]).then((ready) => {
          if (this.__gvAborted || this.readyState !== 1) return; // la página lo canceló mientras tanto
          try {
            if (ready && serve(this, url, ready)) return;
            this.__gvNoWait = true;
            XMLHttpRequest.prototype.send.apply(this, args2); // no sirvió: sale de verdad
          } catch {
            /* el pedido ya no es válido */
          }
        });
        return;
      }
      settle = bursts.start(burst.key, stamp);
      const gen = generation;
      this.addEventListener('loadend', () => {
        try {
          const ok = gen === generation && this.status >= 200 && this.status < 300 && (this.responseType === '' || this.responseType === 'text' || this.responseType === 'json');
          settle?.(
            ok
              ? {
                  status: this.status,
                  statusText: this.statusText,
                  text: this.responseType === 'json' ? JSON.stringify(this.response) : this.responseText,
                  headers: sanitizeHeaders(this.getAllResponseHeaders()),
                  at: Date.now(),
                }
              : null,
            Date.now(),
          );
        } catch (error) {
          fault('net-burst', error);
          settle?.(null, Date.now());
        }
      });
    }
    try {
      return send.apply(this, args);
    } catch (error) {
      settle?.(null, Date.now()); // sin loadend: las ráfagas que esperaban este pedido no se quedan 5 s colgadas
      throw error;
    }
  };

  // Precarga: al dejar el mouse 250 ms sobre un ítem del menú se piden (una vez, solo lectura) las listas pesadas de esa pantalla, con la
  // misma sesión que usa la propia página, y quedan en la caché. Solo con el ajuste prendido, solo si hace falta y sin repetir.
  // Cómo le fue a la precarga, en <html data-gv-warm> (solo números: sin rutas ni token), para medir en vivo que no provoca 401.
  // Si el servidor rechaza una precarga (401/403), se apaga sola hasta recargar la pestaña: nunca insiste con una sesión dudosa
  const warm = { ok: 0, auth: 0, other: 0, off: false };
  const noteWarm = (status: number): void => {
    if (status >= 200 && status < 300) warm.ok++;
    else if (status === 401 || status === 403) {
      warm.auth++;
      warm.off = true;
    } else warm.other++;
    try {
      document.documentElement.setAttribute(ATTR.warm, `ok:${warm.ok} 401:${warm.auth} otros:${warm.other}${warm.off ? ' apagada' : ''}`);
    } catch {
      /* solo diagnóstico */
    }
  };
  const prefetch = (path: string): void => {
    const ttl = listTtl(path);
    if (!ttl || !lastAuth || !dedupeOn() || warm.off) return;
    const key = ResponseCache.key(path, undefined);
    if (listCache(ttl).get(key) || prefetching.has(key)) return;
    try {
      const xhr = new XMLHttpRequest();
      xhr.open('GET', path);
      xhr.setRequestHeader('Authorization', lastAuth);
      xhr.setRequestHeader('Accept', 'application/json, text/plain, */*');
      const done = new Promise<void>((resolve) => {
        const finish = (): void => {
          if (prefetching.get(key) === done) prefetching.delete(key); // nunca borra una precarga más nueva de la misma lista
          resolve();
        };
        xhr.addEventListener('loadend', () => {
          noteWarm(xhr.status);
          finish();
        });
        // Nunca se cancela (ver warmOne): a los 15 s solo se deja de esperar
        setTimeout(finish, 15_000);
      });
      xhr.send(); // el send parchado ya guarda la respuesta; `prefetching` se anota después para que no se espere a sí mismo
      prefetching.set(key, done);
    } catch (error) {
      fault('net-warm', error); // sin precarga
    }
  };
  // Precarga de las cuentas más urgentes del panel: de a un pedido por vez, separados, con la misma sesión y por el send parchado
  // (que guarda las respuestas en las cachés de la ficha y de la pantalla de la cuenta). Autorizada por el usuario el 19/12/2026.
  const plan = new PrefetchPlan();
  const warmQueue: string[] = [];
  let warmRunning = false;
  const warmOne = (path: string): Promise<void> =>
    new Promise<void>((resolve) => {
      if (!lastAuth || !dedupeOn() || warm.off || document.hidden) return resolve();
      try {
        const xhr = new XMLHttpRequest();
        xhr.__gvWarm = true;
        xhr.open('GET', path);
        xhr.setRequestHeader('Authorization', lastAuth);
        xhr.setRequestHeader('Accept', 'application/json, text/plain, */*');
        // Nunca se cancela: cancelar un pedido deja trabado al service worker de Gavriel con esa URL y la página espera para
        // siempre el mismo pedido (visto en vivo el 19/12/2026). A los 60 s solo se deja de esperar y sigue la cola.
        const key = new URL(path, location.href).href;
        if (warmInflight.has(key)) return resolve(); // la página (u otra precarga) ya lo está pidiendo
        let finish!: () => void;
        warmInflight.set(key, new Promise<void>((r) => (finish = r)));
        const timer = setTimeout(() => {
          warmInflight.delete(key);
          finish();
          resolve();
        }, 60_000);
        xhr.addEventListener('loadend', () => {
          clearTimeout(timer);
          warmInflight.delete(key);
          finish();
          if (xhr.status) noteWarm(xhr.status);
          resolve();
        });
        xhr.send();
      } catch (error) {
        fault('net-warm', error);
        resolve();
      }
    });
  const runWarm = async (): Promise<void> => {
    if (warmRunning) return;
    warmRunning = true;
    try {
      for (let path = warmQueue.shift(); path; path = warmQueue.shift()) {
        await warmOne(path);
        await new Promise((r) => setTimeout(r, PREFETCH_GAP_MS));
      }
    } finally {
      warmRunning = false;
    }
  };
  const queueAccounts = (ranked: string[]): void => {
    if (!lastAuth || !dedupeOn() || warm.off) return;
    for (const id of plan.due(ranked, Date.now())) for (const p of prefetchPaths(id, eventsTemplate)) if (!warmQueue.includes(p)) warmQueue.push(p);
    void runWarm();
  };
  // Intención: el mouse sobre una tarjeta del panel (120 ms) o el clic adelanta la cuenta de esa tarjeta al frente de la cola, así la
  // pantalla de la cuenta encuentra sus pedidos ya en viaje o resueltos. Solo se lee `item.account.id` de las props de React.
  const hovered = new Map<string, number>();
  let cardTimer: ReturnType<typeof setTimeout> | undefined;
  let cardEl: Element | null = null;
  const warmCard = (card: Element): void => {
    const id = accountIdOfCard(card);
    if (!id || !lastAuth || !dedupeOn() || warm.off) return;
    const now = Date.now();
    if (now - (hovered.get(id) ?? 0) < 60_000) return;
    hovered.set(id, now);
    if (hovered.size > 100) hovered.clear();
    // Los tres a la vez (son los mismos que la pantalla pide juntos al abrirse), sin esperar la cola
    for (const path of prefetchPaths(id, eventsTemplate)) {
      const at = warmQueue.indexOf(path);
      if (at >= 0) warmQueue.splice(at, 1);
      void warmOne(path);
    }
  };
  document.addEventListener('pointerover', (event) => {
    const card = (event.target as Element | null)?.closest?.(PANEL_CARD) ?? null;
    if (card === cardEl) return;
    cardEl = card;
    clearTimeout(cardTimer);
    if (card) cardTimer = setTimeout(() => warmCard(card), 120);
  }, { passive: true });
  document.addEventListener('pointerdown', (event) => {
    const card = (event.target as Element | null)?.closest?.(PANEL_CARD);
    if (card) warmCard(card);
  }, { passive: true, capture: true });
  let warmTimer: ReturnType<typeof setTimeout> | undefined;
  let warmHref: string | null = null;
  document.addEventListener(
    'pointerover',
    (event) => {
      const link = (event.target as Element | null)?.closest?.('nav a[href]');
      const href = link?.getAttribute('href') ?? null;
      if (href === warmHref) return;
      warmHref = href;
      clearTimeout(warmTimer);
      const paths = warmPaths(href);
      if (paths.length > 0) warmTimer = setTimeout(() => paths.forEach(prefetch), 250);
    },
    { passive: true },
  );

  // El script aislado pide la repetición al arrancar (puede haber llegado tarde)
  document.addEventListener(TAP_REPLAY_EVENT, () => {
    for (const detail of latest.values()) document.dispatchEvent(new CustomEvent(TAP_EVENT, { detail }));
  });
}
