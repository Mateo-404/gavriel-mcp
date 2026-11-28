/**
 * Índice local de cuentas y contactos para buscar a fondo (por teléfono, contacto, abonado y nombre) y para
 * saber a qué cuenta pertenece una llamada entrante. Corre en el mundo aislado.
 *
 * Se arma con lecturas a Gavriel por el puente de gavriel-api.ts (la sesión de la página, solo en memoria de la página):
 * la lista de cuentas (de a 100) y, por cada una, sus contactos. Son unos 1.700 pedidos una sola vez; después se
 * refresca cada 24 horas. Va despacio a propósito (3 en paralelo, con pausa y espera ante un 429) para no cargar el
 * servidor de producción, y queda guardado en `chrome.storage.local`. Una sola pestaña lo arma a la vez (candado).
 */
import { GAPI_REQUEST_EVENT, GAPI_RESULT_EVENT } from '../shared/constants';
import { createRpcClient } from '../shared/page-rpc';
import {
  type IndexRow,
  type IndexedAccount,
  type IndexedContact,
  type SearchResult,
  accountsByPhone,
  buildIndex,
  parseAccountsPage,
  parseContacts,
  parseContactsBulk,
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
  lastAttemptAt?: number;
  failures?: number;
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
  /** Vuelve a leer lo guardado (otra pestaña lo armó o lo avanzó); no hace nada si esta pestaña lo está armando. */
  reload: () => Promise<void>;
  /** Cuentas ya indexadas (0 si todavía no hay nada). */
  size: () => number;
  /** Avance del armado, o null si no está armando. */
  progress: () => { done: number; total: number } | null;
}

export const STALE_MS = 24 * 60 * 60 * 1000;
const PAGE_SIZE = 100;
const WORKERS = 3;
const GAP_MS = 120;
const SAVE_EVERY = 150;
const MAX_ATTEMPTS = 4;
/** Fallos seguidos de contactos (cuentas distintas) que cortan el armado: el servidor está caído, no es una cuenta rara. */
const MAX_CONSECUTIVE_FAILS = 5;
/** Hasta cuántas cuentas sueltas se pueden saltear y aun así dar el índice por completo (conservan sus contactos anteriores). */
const MAX_SKIPPED = 20;
/** Contactos por página del listado completo (`/api/account-contacts?page=&limit=`), tope de páginas y mínimo de cuentas para que valga la pena. */
const BULK_LIMIT = 100;
const BULK_MAX_PAGES = 150;
const BULK_MIN_ACCOUNTS = 30;
/** Cuentas que se vuelven a leer una por una para comprobar que el listado completo coincide (primera, del medio y última). */
const BULK_SAMPLE = 3;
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

  const setAccounts = (list: IndexedAccount[]): void => {
    accounts = list;
    rows = buildIndex(list);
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
  const get = async (path: string): Promise<unknown | undefined> => {
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      const reply = await request(path);
      lastStatus = reply?.status ?? 0;
      if (reply && reply.status >= 200 && reply.status < 300) return reply.body;
      if (reply && reply.status >= 400 && reply.status < 500 && reply.status !== 429) return undefined; // no se reintenta
      await sleep(attempt * 1500);
    }
    return undefined;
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
          return onStatus(`el último armado falló (${failures} seguidos): reintenta en ${minutes} min`);
        }
        await crawl(previous);
      });
    } finally {
      queued = false;
    }
  }

  /** El listado completo de contactos no sirve en esta página (otra forma, sin cuenta por contacto, o no coincide): no se vuelve a probar. */
  let bulkUnsupported = false;

  /**
   * Arma los contactos de TODAS las cuentas con unas decenas de pedidos paginados en lugar de uno por cuenta (~1.700). Solo se
   * confía si cada contacto dice su cuenta y si una muestra de cuentas leída una por una coincide con el listado. Devuelve los
   * contactos por cuenta y cuántos pedidos hicieron falta, o null (con el motivo en el estado) para volver al método por cuenta.
   */
  async function bulkContacts(list: IndexedAccount[]): Promise<{ byAccount: Map<string, IndexedContact[]>; requests: number } | null> {
    const fail = (why: string): null => {
      bulkUnsupported = true;
      onStatus(`contactos en bloque no disponibles (${why}): se piden por cuenta`);
      return null;
    };
    onStatus('probando el listado completo de contactos');
    const merged = new Map<string, IndexedContact[]>();
    let requests = 0;
    let pages = 1;
    for (let page = 1; page <= pages; page++) {
      if (page > 1) await sleep(GAP_MS);
      const body = await get(`/api/account-contacts?page=${page}&limit=${BULK_LIMIT}`);
      requests++;
      if (body === undefined) return fail(`falló la página ${page}, estado ${lastStatus}`);
      const parsed = parseContactsBulk(body);
      if (!parsed) return fail('otra forma de respuesta');
      if (parsed.withoutAccount > 0) return fail('hay contactos sin cuenta');
      if (page === 1) {
        if (parsed.count === 0) return fail('vacío');
        if (!parsed.pages) return fail('sin paginación');
        if (parsed.pages > BULK_MAX_PAGES) return fail(`${parsed.pages} páginas`);
        pages = parsed.pages;
      }
      for (const [id, contacts] of parsed.byAccount) {
        const all = merged.get(id) ?? [];
        for (const contact of contacts) if (all.length < 200) all.push(contact);
        merged.set(id, all);
      }
      onStatus(`contactos en bloque ${page}/${pages}`);
    }
    // Comprobación cruzada: unas pocas cuentas leídas una por una tienen que dar los mismos contactos que el listado
    const picks = [...new Set([0, Math.floor(list.length / 2), list.length - 1])].slice(0, BULK_SAMPLE);
    const key = (contacts: IndexedContact[]): string => contacts.map((c) => `${c.name}|${c.phone}|${c.phone2}`).sort().join('\n');
    for (const index of picks) {
      const account = list[index];
      if (!account) continue;
      await sleep(GAP_MS);
      const body = await get(`/api/account-contacts?accountId=${encodeURIComponent(account.id)}`);
      requests++;
      if (body === undefined) return fail(`no se pudo comprobar una cuenta, estado ${lastStatus}`);
      if (key(parseContacts(body)) !== key(merged.get(account.id) ?? [])) return fail('no coincide con la lectura por cuenta');
    }
    return { byAccount: merged, requests };
  }

  async function crawl(previous: SavedIndex | null = null): Promise<void> {
    building = true;
    const failuresBefore = previous?.failures ?? 0;
    /** Un armado fallido deja anotado el intento (con los datos que haya) para que el próximo espere más. */
    const markFailed = async (why: string): Promise<void> => {
      onStatus(why);
      if (lastStatus === 401 || lastStatus === 403) {
        // Sesión vencida o de otro usuario: no se guardan datos de clientes que ya no corresponden
        accounts = [];
        rows = [];
        loadedKey = '';
        await store.clear?.();
        return;
      }
      await store.save({ updatedAt: 0, complete: false, accounts, lastAttemptAt: now(), failures: failuresBefore + 1 });
    };
    try {
      onStatus('pidiendo la lista de cuentas');
      const first = await get(`/api/accounts?page=1&limit=${PAGE_SIZE}`);
      if (first === undefined) return await markFailed('falló la lista de cuentas (sin sesión o error)');
      const firstPage = parseAccountsPage(first);
      const list = [...firstPage.accounts];
      for (let page = 2; page <= firstPage.pages; page++) {
        onStatus(`lista de cuentas ${page}/${firstPage.pages}`);
        await sleep(GAP_MS);
        const body = await get(`/api/accounts?page=${page}&limit=${PAGE_SIZE}`);
        if (body === undefined) return await markFailed(`falló la página ${page} de la lista`); // incompleto: se reintenta más tarde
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
      const pending = resume ? list.filter((a) => a.contacts.length === 0) : list;
      progress = { done: list.length - pending.length, total: list.length };

      // Camino rápido: todos los contactos en unos pocos pedidos paginados (si el listado completo es de fiar)
      if (pending.length > BULK_MIN_ACCOUNTS && !bulkUnsupported) {
        const bulk = await bulkContacts(list);
        if (bulk) {
          for (const account of list) account.contacts = bulk.byAccount.get(account.id) ?? [];
          setAccounts(list);
          await store.save({ updatedAt: now(), complete: true, accounts: list, lastAttemptAt: now(), failures: 0 });
          return onStatus(`completo: ${list.length} cuentas (contactos en ${bulk.requests} pedidos en vez de ${list.length})`);
        }
        if (lastStatus === 401 || lastStatus === 403) return await markFailed('sesión vencida al pedir los contactos');
      }

      let cursor = 0;
      let aborted = false;
      let skipped = 0;
      let consecutive = 0;
      let sinceSave = 0;
      const worker = async (): Promise<void> => {
        while (!aborted && cursor < pending.length) {
          const account = pending[cursor++]!;
          const body = await get(`/api/account-contacts?accountId=${encodeURIComponent(account.id)}`);
          if (body === undefined) {
            // Una cuenta que falla se saltea (conserva sus contactos anteriores); varias seguidas o la sesión vencida cortan todo
            skipped++;
            if (lastStatus === 401 || lastStatus === 403 || ++consecutive >= MAX_CONSECUTIVE_FAILS) aborted = true;
            continue;
          }
          consecutive = 0;
          account.contacts = parseContacts(body);
          progress = { done: Math.min(list.length, (progress?.done ?? 0) + 1), total: list.length };
          onStatus(`contactos ${progress.done}/${progress.total}`);
          if (++sinceSave >= SAVE_EVERY) {
            sinceSave = 0;
            setAccounts(list);
            await store.save({ updatedAt: now(), complete: false, accounts: list, lastAttemptAt: now(), failures: failuresBefore });
          }
          await sleep(GAP_MS);
        }
      };
      await Promise.all(Array.from({ length: WORKERS }, worker));
      setAccounts(list);
      if (aborted) return await markFailed(`incompleto: fallaron ${skipped} pedidos de contactos seguidos`);
      const complete = skipped <= MAX_SKIPPED;
      await store.save({ updatedAt: complete ? now() : 0, complete, accounts: list, lastAttemptAt: now(), failures: complete ? 0 : failuresBefore + 1 });
      onStatus(
        !complete
          ? `incompleto: ${skipped} cuentas sin contactos`
          : `completo: ${list.length} cuentas${skipped ? ` (${skipped} sin actualizar)` : ''}`,
      );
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
    async reload() {
      if (building) return;
      const saved = await store.load();
      if (saved && adopt(saved)) onStatus(`${saved.complete ? 'completo' : 'parcial'} (armado por otra pestaña): ${saved.accounts.length} cuentas`);
    },
    search: (query) => search(rows, query),
    byPhone: (number) => accountsByPhone(rows, number),
    byNumber(number) {
      const wanted = String(number).trim();
      if (!wanted) return null;
      const found = accounts.filter((a) => a.number.trim() === wanted);
      return found.length === 1 ? found[0]! : null;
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
        const meta = data[INDEX_META_KEY] as { updatedAt?: number; complete?: boolean; lastAttemptAt?: number; failures?: number } | undefined;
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
        };
      } catch {
        return null;
      }
    },
    async save(data) {
      try {
        await chrome.storage.local.set({
          [INDEX_META_KEY]: { updatedAt: data.updatedAt, complete: data.complete, count: data.accounts.length, lastAttemptAt: data.lastAttemptAt ?? 0, failures: data.failures ?? 0 },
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
