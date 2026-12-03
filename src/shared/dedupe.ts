/**
 * Cache corto en memoria para el segundo pedido idéntico de la cuenta.
 *
 * Medido al abrir una cuenta: Gavriel pide `GET /api/accounts/<id>` (360 KB sin comprimir, ~1,1 s)
 * y, cuando termina, lo vuelve a pedir igual (~1,5 s más). La tarjeta «Localización y contacto» recién
 * aparece cuando llega el segundo, sin que haya ninguna escritura entre ambos. Se responde el segundo
 * desde memoria.
 *
 * Reglas de seguridad: solo `GET` de la cuenta, solo respuestas 2xx, 10 s de vida, la clave incluye la
 * sesión (cabecera Authorization), cualquier escritura (POST/PUT/PATCH/DELETE) a /api/ lo borra todo, y
 * al responder desde memoria se quitan las cabeceras de renovación de token (no se devuelve uno viejo).
 */
export const DEDUPE_TTL_MS = 10_000;
const TOKEN_HEADERS = new Set(['x-new-token', 'x-token-expires-in', 'x-token-expires-at']);

export interface CachedResponse {
  status: number;
  statusText: string;
  text: string;
  /** Cabeceras ya filtradas, en el formato de getAllResponseHeaders(). */
  headers: string;
  at: number;
}

export const isMutation = (method: string): boolean => !/^(GET|HEAD|OPTIONS)$/i.test(method);

export function isApiPath(url: string): boolean {
  try {
    return new URL(url, 'https://app.gavriel.com.ar').pathname.startsWith('/api/');
  } catch {
    return false;
  }
}

/** Quita las cabeceras de renovación de token de un bloque «nombre: valor\r\n…». */
export function sanitizeHeaders(raw: string): string {
  return raw
    .split(/\r?\n/)
    .filter((line) => line && !TOKEN_HEADERS.has(line.split(':')[0]!.trim().toLowerCase()))
    .join('\r\n') + '\r\n';
}

export function headerValue(raw: string, name: string): string | null {
  const wanted = name.toLowerCase();
  for (const line of raw.split(/\r?\n/)) {
    const at = line.indexOf(':');
    if (at > 0 && line.slice(0, at).trim().toLowerCase() === wanted) return line.slice(at + 1).trim();
  }
  return null;
}

/** Cuánto vive en memoria una lista pesada que casi no cambia (ver `isHeavyList`). */
export const HEAVY_TTL_MS = 120_000;

/**
 * Listas pesadas que Gavriel vuelve a pedir completas cada vez que se entra a la pantalla (medido el 3/12/2026, primera visita):
 *   /api/accounts?limit=100          444 KB · 1,5 s  (Tickets: desplegable de cuentas)
 *   /api/cloud-devices-inventory     966 KB · 2,0 s  (Dispositivos)
 *   /api/accounts/map-markers        249 KB · 0,9 s  (Mapa)
 *   /api/connections?page=1&limit=30&sortBy=name&sortDirection=asc   79 KB · 0,6 s  (Eventos: filtro)
 * Lista cerrada de pedidos EXACTOS (ruta y consulta idénticas): ninguna lista de eventos ni de cuentas con filtros o páginas.
 */
const HEAVY_LISTS = new Set([
  '/api/accounts?limit=100',
  '/api/users?limit=100', // Tickets: desplegable de usuarios (39 KB)
  '/api/cloud-devices-inventory',
  // '/api/accounts/map-markers' NO: servido desde memoria, el Mapa no dibuja los marcadores (probado en vivo el 3/12/2026)
  '/api/connections?page=1&limit=30&sortBy=name&sortDirection=asc',
  // Dashboard (medido el 3/12/2026): históricos que tardan 1,2 a 1,7 s en el servidor
  '/api/monitoring/all-connections-events-chart',
  '/api/monitoring/bridge-health-logs?limit=100&sortBy=checkTimestamp&sortDirection=desc',
  '/api/monitoring/connection-health-logs?limit=100&sortBy=checkTimestamp&sortDirection=desc',
]);

export function isHeavyList(url: string): boolean {
  try {
    const u = new URL(url, 'https://app.gavriel.com.ar');
    return u.origin === 'https://app.gavriel.com.ar' && HEAVY_LISTS.has(`${u.pathname}${u.search}`);
  } catch {
    return false;
  }
}

/**
 * Precarga al pasar el mouse por el menú lateral: qué listas pesadas pide cada pantalla al entrar. Solo pedidos de la lista cerrada
 * (todos son `isHeavyList`), nunca el Dashboard (consultas lentas del servidor) ni nada con filtros.
 */
const INVENTORY = '/api/cloud-devices-inventory';
const WARM_BY_ROUTE: Readonly<Record<string, readonly string[]>> = {
  '/': [INVENTORY],
  '/devices-inventory': [INVENTORY],
  '/tickets': ['/api/accounts?limit=100', '/api/users?limit=100'],
  '/events': ['/api/connections?page=1&limit=30&sortBy=name&sortDirection=asc'],
};
export const warmPaths = (href: string | null): readonly string[] => (href ? (WARM_BY_ROUTE[href] ?? []) : []);

/** Permisos del usuario: se piden en casi todas las pantallas y cada ~20 s en el panel; casi nunca cambian. */
export const ACCESS_TTL_MS = 300_000;
/**
 * Catálogos chicos que casi no cambian y que Gavriel vuelve a pedir en cada visita (medido el 3/12/2026, ~0,2 s cada uno), sin consulta:
 * categorías y estados de tickets, empresas técnicas y de monitoreo (Cuentas), provincias (Jurisdicciones) y los permisos.
 */
const CATALOG_PATHS = new Set([
  '/api/me/access',
  '/api/ticket-categories',
  '/api/tickets/status-options',
  '/api/accounts/technical-companies',
  '/api/accounts/monitoring-companies',
  '/api/states',
]);
export const isAccessPath = (url: string): boolean => {
  try {
    const u = new URL(url, 'https://app.gavriel.com.ar');
    return u.origin === 'https://app.gavriel.com.ar' && !u.search && CATALOG_PATHS.has(u.pathname);
  } catch {
    return false;
  }
};

/**
 * La lista de eventos de la pantalla «Eventos» se pide 3 veces idéntica en ~3 s al entrar (medido el 3/12/2026). Vive 4 s: solo
 * junta los repetidos. Excluye todo pedido con `accountId` (eventos de una cuenta), que siempre se pide de verdad.
 */
export const EVENTS_TTL_MS = 4_000;
export const isEventsList = (url: string): boolean => {
  try {
    const u = new URL(url, 'https://app.gavriel.com.ar');
    return u.origin === 'https://app.gavriel.com.ar' && u.pathname === '/api/events' && !u.searchParams.has('accountId');
  } catch {
    return false;
  }
};

/** Vida en memoria de una lista sin token en la clave, o null si no corresponde guardarla. */
export function listTtl(url: string): number | null {
  if (isHeavyList(url)) return HEAVY_TTL_MS;
  if (isAccessPath(url)) return ACCESS_TTL_MS;
  if (isEventsList(url)) return EVENTS_TTL_MS;
  return null;
}

export class ResponseCache {
  private entries = new Map<string, CachedResponse>();

  constructor(private readonly ttlMs: number = DEDUPE_TTL_MS) {}

  /** La clave junta la URL absoluta y la sesión: otra sesión nunca ve esta respuesta. */
  static key(url: string, authorization: string | undefined): string {
    return `${new URL(url, 'https://app.gavriel.com.ar').href}\n${authorization ?? ''}`;
  }

  get(key: string, now = Date.now()): CachedResponse | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    if (now - entry.at >= this.ttlMs) {
      this.entries.delete(key);
      return undefined;
    }
    return entry;
  }

  set(key: string, response: Omit<CachedResponse, 'at'>, now = Date.now()): void {
    if (response.status < 200 || response.status >= 300) return;
    this.entries.set(key, { ...response, headers: sanitizeHeaders(response.headers), at: now });
    if (this.entries.size > 10) this.entries.delete(this.entries.keys().next().value as string);
  }

  clear(): void {
    this.entries.clear();
  }
}
