/**
 * Índice local de cuentas y contactos para buscar a fondo (por teléfono, contacto, abonado y nombre) y para
 * saber a qué cuenta pertenece una llamada entrante. Corre en el mundo aislado.
 *
 * Se arma con lecturas a Gavriel por el puente de gavriel-api.ts (la sesión de la página, solo en memoria de la página):
 * la lista de cuentas (de a 100) y, por cada una, sus contactos. Son unos 1.700 pedidos una sola vez; después se
 * refresca cada 24 horas. Va despacio a propósito (3 en paralelo, con pausa y espera ante un 429) para no cargar el
 * servidor de producción, y queda guardado en `chrome.storage.local`. Una sola pestaña lo arma a la vez (candado).
 */
import { ROTATION_DAYS, contactsDue } from '../shared/contact-rotation';
import { GAPI_REQUEST_EVENT, GAPI_RESULT_EVENT } from '../shared/constants';
import { createRpcClient } from '../shared/page-rpc';
import { isRecord } from '../shared/schema';
import {
  type IndexRow,
  type IndexedAccount,
  type SearchResult,
  accountsByPhone,
  buildIndex,
  parseAccountsPage,
  parseContacts,
  search,
} from '../shared/account-search';

export interface ApiReply {
  status: number;
  body?: unknown;
}
export interface SavedIndex {
  updatedAt: number;
  complete: boolean;
  accounts: IndexedAccount[];
  /** Último intento de armado (con éxito o no) y cuántos fallaron seguidos: con eso se espera cada vez más antes de reintentar. */
  lastAttemptAt?: number | undefined;
  failures?: number | undefined;
  /** Por qué falló el último armado (para mostrarlo desde cualquier pestaña, no solo desde la que armaba). */
  lastError?: string | undefined;
}
export interface IndexStore {
  load: () => Promise<SavedIndex | null>;
  save: (data: SavedIndex) => Promise<void>;
  /** Borra el índice guardado (sesión vencida o cambio de usuario: no quedan datos de clientes de otra sesión). */
  clear?: () => Promise<void>;
  /**
   * Corre `fn` con exclusión entre pestañas: una sola arma el índice y las demás esperan su turno (y después, al ver el
   * índice al día, no arman nada). El candado lo suelta el navegador al terminar `fn` o al cerrarse la pestaña: no hay
   * vencimientos ni renovaciones. Sin soporte (`navigator.locks`) corre `fn` directamente.
   */
  exclusive: (fn: () => Promise<void>) => Promise<void>;
}
export interface IndexDeps {
  request: (path: string) => Promise<ApiReply | null>;
  store: IndexStore;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  /** Estado en palabras (se deja en <html data-gv-index> para diagnosticar). */
  onStatus?: (status: string) => void;
}

export interface AccountIndex {
  /** Carga lo guardado y, si hace falta, arma o refresca el índice en segundo plano. */
  start: () => Promise<void>;
  search: (query: string) => SearchResult[];
  byPhone: (number: string) => SearchResult[];
  /** La cuenta con ese número de abonado, o null si no está o si hay más de una (no se adivina). */
  byNumber: (number: string) => IndexedAccount | null;
  /**
   * Vuelve a leer lo guardado (otra pestaña lo armó o lo avanzó); no hace nada si esta pestaña lo está armando. Con `meta` (la
   * versión chica que avisa el cambio) no lee los ≈470 KB de datos si ya los tiene o si lo guardado tiene menos cuentas.
   */
  reload: (meta?: unknown) => Promise<void>;
  /** Cuentas ya indexadas (0 si todavía no hay nada). */
  size: () => number;
  /** Avance del armado, o null si no está armando. */
  progress: () => { done: number; total: number } | null;
}

export const STALE_MS = 24 * 60 * 60 * 1000;
const PAGE_SIZE = 100;
const WORKERS = 3;
const GAP_MS = 120;
/** Ante un 429 (límite de pedidos): pausa inicial, pausa máxima, ritmo máximo entre pedidos y cuántos pedidos buenos seguidos hacen falta para acelerar. */
const RATE_LIMIT_PAUSE_MS = 5000;
const RATE_LIMIT_MAX_PAUSE_MS = 60_000;
const MAX_GAP_MS = 2000;
const CALM_AFTER = 40;
const SAVE_EVERY = 150;
const MAX_ATTEMPTS = 4;
/** Fallos seguidos de contactos (cuentas distintas) que cortan el armado: el servidor está caído, no es una cuenta rara. */
const MAX_CONSECUTIVE_FAILS = 5;
/** Hasta cuántas cuentas sueltas se pueden saltear y aun así dar el índice por completo (conservan sus contactos anteriores). */
const MAX_SKIPPED = 20;
/** Un armado incompleto de hace menos de esto se retoma: las cuentas que ya tienen contactos no se vuelven a pedir. */
const RESUME_MS = 60 * 60 * 1000;

/** Espera entre armados fallidos: 2, 4, 8… minutos hasta una hora (así un error sostenido no martilla al servidor en cada recarga). */
export const retryDelayMs = (failures: number): number => Math.min(60, 2 ** Math.max(1, failures)) * 60_000;

const defaultSleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Pedido al mundo de la página: se espera la respuesta con el mismo id o se da por perdido. */
export function createApiRequester(timeoutMs = 20000): (path: string) => Promise<ApiReply | null> {
  const call = createRpcClient<{ status?: number; body?: unknown }>({ request: GAPI_REQUEST_EVENT, result: GAPI_RESULT_EVENT }, timeoutMs);
  return async (path) => {
    const reply = await call({ path });
    return reply ? { status: Number(reply.status ?? 0), body: reply.body } : null;
  };
}

export function createAccountIndex({ request, store, sleep = defaultSleep, now = Date.now, onStatus = () => {} }: IndexDeps): AccountIndex {
  let rows: IndexRow[] = [];
  let accounts: IndexedAccount[] = [];
  /** Esta pestaña está armando el índice ahora (no solo esperando su turno). */
  let building = false;
  let queued = false;
  /** Versión de lo que hay en memoria (`updatedAt:cantidad:completo`): si lo guardado es igual, no se reconstruye el índice. */
  let loadedKey = '';
  let progress: { done: number; total: number } | null = null;

  const keyOf = (saved: SavedIndex): string => `${saved.updatedAt}:${saved.accounts.length}:${saved.complete}`;
  const fresh = (saved: SavedIndex | null): saved is SavedIndex => !!saved && saved.complete && now() - saved.updatedAt <= STALE_MS;

  /**
   * Las filas de búsqueda (`buildIndex`, ≈5 ms con 1.844 cuentas) se arman de forma perezosa: `setAccounts` solo marca que cambiaron,
   * y se rehacen en un momento ocioso de la página o en la primera búsqueda, lo que pase antes. Así el armado, que refresca cada 150
   * contactos, no mete un tirón de 5 ms en el hilo principal cada vez.
   */
  let dirty = false;
  let idleQueued = false;
  const currentRows = (): IndexRow[] => {
    if (dirty) {
      rows = buildIndex(accounts);
      dirty = false;
    }
    return rows;
  };
  /** Índice por número de abonado (byNumber), perezoso: se rearma solo cuando cambia la lista. */
  let numbers = new Map<string, IndexedAccount[]>();
  let numbersFor: readonly IndexedAccount[] | null = null;
  const setAccounts = (list: IndexedAccount[]): void => {
    accounts = list;
    dirty = true;
    const idle = (globalThis as { requestIdleCallback?: (cb: () => void, options?: { timeout: number }) => number }).requestIdleCallback;
    if (!idle || idleQueued) return;
    idleQueued = true;
    idle(() => {
      idleQueued = false;
      currentRows();
    }, { timeout: 3000 });
  };
  /** Adopta lo guardado si es distinto (o más completo) que lo que hay en memoria. */
  const adopt = (saved: SavedIndex): boolean => {
    const key = keyOf(saved);
    if (key === loadedKey || saved.accounts.length < accounts.length) return false;
    loadedKey = key;
    setAccounts(saved.accounts);
    return true;
  };

  /** GET con reintentos: 429 y errores de red esperan más cada vez; sin sesión todavía, espera a que la página cargue. */
  let lastStatus = 0;
  /**
   * Límite de pedidos del servidor (429): una pausa COMÚN a los tres trabajadores (si uno recibe un 429, ninguno insiste), cada
   * vez más larga (5, 10, 20, 40 s) y un ritmo entre pedidos que se duplica mientras dure y se recupera de a poco al normalizarse.
   */
  let pausedUntil = 0;
  let gap = GAP_MS;
  let calm = 0;
  const waitIfPaused = async (): Promise<void> => {
    const ms = pausedUntil - now();
    if (ms > 0) await sleep(ms);
  };
  const throttled = (attempt: number): void => {
    pausedUntil = Math.max(pausedUntil, now() + Math.min(RATE_LIMIT_PAUSE_MS * 2 ** (attempt - 1), RATE_LIMIT_MAX_PAUSE_MS));
    gap = Math.min(gap * 2, MAX_GAP_MS);
    calm = 0;
  };
  /** Pausa entre pedidos: se acorta de a poco (cada CALM_AFTER pedidos buenos seguidos) hasta volver al ritmo normal. */
  const pace = async (): Promise<void> => {
    if (gap > GAP_MS && ++calm >= CALM_AFTER) {
      gap = Math.max(GAP_MS, Math.floor(gap / 2));
      calm = 0;
    }
    await sleep(gap);
  };
  /** Igual que `get` pero devuelve también el estado de ESTE pedido (con 3 trabajadores a la vez, `lastStatus` no sirve para eso). */
  const getWithStatus = async (path: string): Promise<{ body: unknown | undefined; status: number }> => {
    let status = 0;
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      await waitIfPaused();
      const reply = await request(path);
      status = reply?.status ?? 0;
      if (reply && reply.status >= 200 && reply.status < 300) return { body: reply.body, status };
      if (reply && reply.status >= 400 && reply.status < 500 && reply.status !== 429) return { body: undefined, status }; // no se reintenta
      if (status === 429) throttled(attempt); // espera la pausa común antes del próximo intento
      else await sleep(attempt * 1500);
    }
    return { body: undefined, status };
  };
  const get = async (path: string): Promise<unknown | undefined> => {
    const reply = await getWithStatus(path);
    lastStatus = reply.status;
    return reply.body;
  };

  /** Pone en la cola de armado a esta pestaña; cuando le toca, si otra ya dejó el índice al día, no hace nada. */
  async function build(): Promise<void> {
    if (queued) return;
    queued = true;
    onStatus('esperando su turno para armar el índice');
    try {
      await store.exclusive(async () => {
        const saved = await store.load();
        if (saved) adopt(saved);
        const previous: SavedIndex | null = saved; // (`fresh` es un guardia de tipo: esta copia no se estrecha)
        if (fresh(saved)) return onStatus(`guardado por otra pestaña: ${saved.accounts.length} cuentas`);
        // Si el último armado falló, se espera cada vez más antes de reintentar (no se vuelve a pedir todo en cada recarga)
        const failures = previous?.failures ?? 0;
        if (previous && failures > 0 && previous.lastAttemptAt && now() - previous.lastAttemptAt < retryDelayMs(failures)) {
          const minutes = Math.ceil((retryDelayMs(failures) - (now() - previous.lastAttemptAt)) / 60_000);
          return onStatus(`el último armado falló (${failures} seguidos${previous.lastError ? `: ${previous.lastError}` : ''}): reintenta en ${minutes} min`);
        }
        await crawl(previous);
      });
    } finally {
      queued = false;
    }
  }

  async function crawl(previous: SavedIndex | null = null): Promise<void> {
    building = true;
    const failuresBefore = previous?.failures ?? 0;
    /** Un armado fallido deja anotado el intento (con los datos que haya) para que el próximo espere más. */
    const markFailed = async (why: string, sessionExpired = false): Promise<void> => {
      onStatus(why);
      if (sessionExpired) {
        // Sesión vencida (la lista de cuentas o una racha de 401 seguidos lo dicen; un 403 o 404 de UNA cuenta no): no se guardan
        // datos de clientes que ya no corresponden
        accounts = [];
        rows = [];
        dirty = false;
        loadedKey = '';
        await store.clear?.();
        return;
      }
      await store.save({ updatedAt: 0, complete: false, accounts, lastAttemptAt: now(), failures: failuresBefore + 1, lastError: why.slice(0, 200) });
    };
    try {
      onStatus('pidiendo la lista de cuentas');
      const first = await get(`/api/accounts?page=1&limit=${PAGE_SIZE}`);
      if (first === undefined) return await markFailed('falló la lista de cuentas (sin sesión o error)', lastStatus === 401 || lastStatus === 403);
      const firstPage = parseAccountsPage(first);
      const list = [...firstPage.accounts];
      for (let page = 2; page <= firstPage.pages; page++) {
        onStatus(`lista de cuentas ${page}/${firstPage.pages}`);
        await pace();
        const body = await get(`/api/accounts?page=${page}&limit=${PAGE_SIZE}`);
        if (body === undefined) return await markFailed(`falló la página ${page} de la lista`, lastStatus === 401 || lastStatus === 403); // incompleto: se reintenta más tarde
        list.push(...parseAccountsPage(body).accounts);
      }
      onStatus(`lista lista: ${list.length} cuentas`);
      // Cuentas ya conocidas conservan sus contactos mientras se refrescan
      const known = new Map(accounts.map((a) => [a.id, a]));
      for (const account of list) account.contacts = known.get(account.id)?.contacts ?? [];
      setAccounts(list);
      // Con solo la lista ya se puede buscar por abonado y nombre: se guarda enseguida para las otras pestañas
      await store.save({ updatedAt: now(), complete: false, accounts: list, lastAttemptAt: now(), failures: failuresBefore });
      // Retomar: si el armado anterior quedó a medias hace poco, las cuentas que ya tienen contactos no se vuelven a pedir
      const resume = !!previous && !previous.complete && !!previous.lastAttemptAt && now() - previous.lastAttemptAt < RESUME_MS;
      // Con un índice completo anterior, rotación semanal: solo las cuentas nuevas y una séptima parte (ver contact-rotation.ts)
      const pending = resume ? list.filter((a) => a.contacts.length === 0) : contactsDue(list, new Set(known.keys()), previous?.complete === true && now() - previous.updatedAt < ROTATION_DAYS * 86_400_000, now());
      progress = { done: list.length - pending.length, total: list.length };

      let cursor = 0;
      let aborted = false;
      let sessionExpired = false;
      let skipped = 0;
      let unreadable = 0;
      let consecutive = 0;
      let consecutiveAuth = 0;
      let sinceSave = 0;
      /** Qué contestó el servidor en cada pedido de contactos que falló (estado → cuántos): para saber por qué se cortó. */
      const failStatuses = new Map<number, number>();
      const worker = async (): Promise<void> => {
        while (!aborted && cursor < pending.length) {
          const account = pending[cursor++]!;
          const { body, status } = await getWithStatus(`/api/account-contacts?accountId=${encodeURIComponent(account.id)}`);
          if (body === undefined) {
            failStatuses.set(status, (failStatuses.get(status) ?? 0) + 1);
            if (status === 401) {
              // Sin sesión: una racha de 401 seguidos es sesión vencida (se corta y se borra lo guardado)
              skipped++;
              if (++consecutiveAuth >= MAX_CONSECUTIVE_FAILS) aborted = sessionExpired = true;
            } else if (status >= 400 && status < 500 && status !== 429) {
              // Esa cuenta no se puede leer (403 sin permiso, 404 inexistente…): se deja sin contactos y se sigue; no corta nada
              unreadable++;
              consecutive = consecutiveAuth = 0;
              account.contacts = [];
            } else {
              // Red caída, error del servidor o límite de pedidos: se saltea (conserva sus contactos anteriores); varias seguidas cortan
              skipped++;
              consecutiveAuth = 0;
              if (++consecutive >= MAX_CONSECUTIVE_FAILS) aborted = true;
            }
            continue;
          }
          consecutive = consecutiveAuth = 0;
          account.contacts = parseContacts(body);
          progress = { done: Math.min(list.length, (progress?.done ?? 0) + 1), total: list.length };
          onStatus(`contactos ${progress.done}/${progress.total}`);
          if (++sinceSave >= SAVE_EVERY) {
            sinceSave = 0;
            setAccounts(list);
            await store.save({ updatedAt: now(), complete: false, accounts: list, lastAttemptAt: now(), failures: failuresBefore });
          }
          await pace();
        }
      };
      await Promise.all(Array.from({ length: WORKERS }, worker));
      setAccounts(list);
      const statusText = [...failStatuses].map(([status, n]) => `${status || 'sin respuesta'}×${n}`).join(', ');
      if (aborted) return await markFailed(`incompleto: fallaron ${skipped} pedidos de contactos (estados: ${statusText})`, sessionExpired);
      const complete = skipped <= MAX_SKIPPED;
      await store.save({ updatedAt: complete ? now() : 0, complete, accounts: list, lastAttemptAt: now(), failures: complete ? 0 : failuresBefore + 1 });
      const notes = [skipped ? `${skipped} sin actualizar` : '', unreadable ? `${unreadable} sin permiso o inexistentes` : ''].filter(Boolean).join(', ');
      onStatus(!complete ? `incompleto: ${skipped} cuentas sin contactos (estados: ${statusText})` : `completo: ${list.length} cuentas${notes ? ` (${notes})` : ''}`);
    } finally {
      building = false;
      progress = null;
    }
  }

  return {
    async start() {
      const saved = await store.load();
      if (saved) adopt(saved);
      if (fresh(saved)) onStatus(`guardado: ${saved.accounts.length} cuentas`);
      else void build();
    },
    async reload(meta) {
      if (building) return;
      if (isRecord(meta)) {
        const hinted = `${Number(meta.updatedAt ?? 0)}:${Number(meta.count ?? -1)}:${meta.complete === true}`;
        const count = Number(meta.count ?? -1);
        const news = typeof meta.lastError === 'string' && meta.lastError && Number(meta.failures ?? 0) > 0;
        if (!news && (hinted === loadedKey || (count >= 0 && count < accounts.length))) return;
      }
      const saved = await store.load();
      if (saved && adopt(saved)) onStatus(`${saved.complete ? 'completo' : 'parcial'} (armado por otra pestaña): ${saved.accounts.length} cuentas`);
      // Si el armado de otra pestaña falló, se ve el motivo desde esta también
      if (saved?.failures && saved.lastError) onStatus(`el armado de otra pestaña falló (${saved.failures} seguidos): ${saved.lastError}`);
    },
    search: (query) => search(currentRows(), query),
    byPhone: (number) => accountsByPhone(currentRows(), number),
    byNumber(number) {
      const wanted = String(number).trim();
      if (!wanted) return null;
      // Mapa número → cuentas, armado una vez por lista (antes: recorrer las ≈1.800 cuentas por cada tarjeta seleccionada)
      if (numbersFor !== accounts) {
        numbers = new Map();
        for (const a of accounts) {
          const key = a.number.trim();
          const list = numbers.get(key);
          if (list) list.push(a);
          else numbers.set(key, [a]);
        }
        numbersFor = accounts;
      }
      const found = numbers.get(wanted);
      return found?.length === 1 ? found[0]! : null;
    },
    size: () => accounts.length,
    progress: () => progress,
  };
}

/** Formato compacto para guardar: una cuenta es `[id, número, nombre, estado, teléfono, [[nombre, tel, tel2], …]]`. */
export type PackedAccount = [string, string, string, string, string, [string, string, string][]];

export const packAccounts = (accounts: readonly IndexedAccount[]): PackedAccount[] =>
  accounts.map((a) => [a.id, a.number, a.name, a.status, a.phone, a.contacts.map((c) => [c.name, c.phone, c.phone2] as [string, string, string])]);

export const unpackAccounts = (packed: readonly PackedAccount[]): IndexedAccount[] =>
  packed.map(([id, number, name, status, phone, contacts]) => ({
    id,
    number,
    name,
    status,
    phone,
    contacts: contacts.map(([cname, cphone, cphone2]) => ({ name: cname, phone: cphone, phone2: cphone2 })),
  }));

export const INDEX_META_KEY = 'accountIndexMeta';
const INDEX_DATA_KEY = 'accountIndexData';
const LOCK_NAME = 'gv-account-index';

/**
 * Almacén real. Los datos van compactos en `accountIndexData` y la versión en `accountIndexMeta`; se guardan en la misma
 * operación, y las otras pestañas escuchan solo la meta (chica) para saber cuándo volver a leer. La exclusión entre pestañas
 * es un Web Lock del origen de Gavriel: la suelta el navegador solo, incluso si la pestaña se cierra a mitad del armado.
 */
export function chromeIndexStore(): IndexStore {
  let legacyCleaned = false;
  return {
    async load() {
      try {
        const data = (await chrome.storage.local.get([INDEX_META_KEY, INDEX_DATA_KEY, 'accountIndex'])) as Record<string, unknown>;
        const meta = data[INDEX_META_KEY] as { updatedAt?: number; complete?: boolean; lastAttemptAt?: number; failures?: number; lastError?: string } | undefined;
        const packed = data[INDEX_DATA_KEY];
        if (!meta || !Array.isArray(packed)) {
          // Versión anterior: el objeto completo en una sola clave. Se aprovecha para no volver a pedir todo (se migra al guardar)
          const old = data.accountIndex as { updatedAt?: number; complete?: boolean; accounts?: IndexedAccount[] } | undefined;
          return old && Array.isArray(old.accounts) ? { updatedAt: Number(old.updatedAt ?? 0), complete: old.complete === true, accounts: old.accounts } : null;
        }
        return {
          updatedAt: Number(meta.updatedAt ?? 0),
          complete: meta.complete === true,
          accounts: unpackAccounts(packed as PackedAccount[]),
          lastAttemptAt: Number(meta.lastAttemptAt ?? 0) || undefined,
          failures: Number(meta.failures ?? 0) || undefined,
          lastError: typeof meta.lastError === 'string' && meta.lastError ? meta.lastError : undefined,
        };
      } catch {
        return null;
      }
    },
    async save(data) {
      try {
        await chrome.storage.local.set({
          [INDEX_META_KEY]: { updatedAt: data.updatedAt, complete: data.complete, count: data.accounts.length, lastAttemptAt: data.lastAttemptAt ?? 0, failures: data.failures ?? 0, lastError: data.lastError ?? '' },
          [INDEX_DATA_KEY]: packAccounts(data.accounts),
        });
        if (!legacyCleaned) {
          // Claves de versiones anteriores (objeto completo y candado con vencimiento): ya no se usan; se limpian una sola vez
          legacyCleaned = true;
          await chrome.storage.local.remove(['accountIndex', 'accountIndexLock']);
        }
      } catch {
        /* sin espacio o sin contexto: se rearma la próxima vez */
      }
    },
    async clear() {
      try {
        await chrome.storage.local.remove([INDEX_META_KEY, INDEX_DATA_KEY, 'accountIndex', 'accountIndexLock']);
      } catch {
        /* sin contexto */
      }
    },
    async exclusive(fn) {
      const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
      if (!locks) return fn();
      await locks.request(LOCK_NAME, fn);
    },
  };
}
