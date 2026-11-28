/**
 * Cierre rápido de las cuentas seleccionadas en el panel: las únicas llamadas a la API de Gavriel que hace la extensión además
 * de las lecturas del índice. Son exactamente las mismas que hace la propia página cuando cerrás una intervención a mano:
 *
 *   1. GET   /api/intervention-categories/active          → categorías (se busca la «90»)
 *   2. POST  /api/interventions/bulk-transition           → «En intervención» para las cuentas elegidas
 *   3. GET   /api/interventions/account/<id>              → la intervención abierta de cada cuenta
 *   4. PATCH /api/interventions/<id>  { currentStatus:'closed', categoryId, resolution }
 *
 * `validateAction` es la lista cerrada: el mundo de la página (que tiene la cabecera de sesión) solo ejecuta un pedido que pase
 * por acá, con el cuerpo exacto y sin campos de más. Cualquier otra ruta, método o cuerpo se descarta sin hacer nada.
 */

/** Cuántas cuentas como máximo por acción (un clic no puede cerrar «todo el panel»). */
export const MAX_ACCOUNTS = 20;
export const MAX_RESOLUTION = 300;

export type ActionRequest =
  | { method: 'GET'; path: string }
  | { method: 'POST'; path: string; body: { accountIds: string[]; targetStatus: 'in_progress' } }
  | { method: 'PATCH'; path: string; body: { currentStatus: 'closed'; categoryId: string; resolution: string } };

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const isId = (value: unknown): value is string => typeof value === 'string' && ID.test(value);
const onlyKeys = (value: object, keys: string[]): boolean => {
  const have = Object.keys(value).sort();
  return have.length === keys.length && [...keys].sort().every((key, i) => key === have[i]);
};
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

export const categoriesPath = (): string => '/api/intervention-categories/active';
export const accountInterventionsPath = (accountId: string): string => `/api/interventions/account/${accountId}`;
export const transitionPath = (): string => '/api/interventions/bulk-transition';
export const closePath = (interventionId: string): string => `/api/interventions/${interventionId}`;

/** Devuelve el pedido ya validado y reconstruido (nunca el objeto original), o null si no está permitido. */
export function validateAction(raw: unknown): ActionRequest | null {
  if (!isRecord(raw) || typeof raw.method !== 'string' || typeof raw.path !== 'string') return null;
  const { method, path } = raw;

  if (method === 'GET') {
    if ('body' in raw && raw.body !== undefined) return null;
    if (path === categoriesPath()) return { method, path };
    const account = /^\/api\/interventions\/account\/([^/?#]+)$/.exec(path);
    return account && isId(account[1]) ? { method, path } : null;
  }

  if (method === 'POST') {
    if (path !== transitionPath() || !isRecord(raw.body) || !onlyKeys(raw.body, ['accountIds', 'targetStatus'])) return null;
    const { accountIds, targetStatus } = raw.body;
    if (targetStatus !== 'in_progress' || !Array.isArray(accountIds)) return null;
    if (accountIds.length < 1 || accountIds.length > MAX_ACCOUNTS || !accountIds.every(isId)) return null;
    if (new Set(accountIds).size !== accountIds.length) return null;
    return { method, path, body: { accountIds: [...accountIds] as string[], targetStatus } };
  }

  if (method === 'PATCH') {
    const target = /^\/api\/interventions\/([^/?#]+)$/.exec(path);
    if (!target || !isId(target[1]) || !isRecord(raw.body) || !onlyKeys(raw.body, ['currentStatus', 'categoryId', 'resolution'])) return null;
    const { currentStatus, categoryId, resolution } = raw.body;
    if (currentStatus !== 'closed' || !isId(categoryId)) return null;
    if (typeof resolution !== 'string' || resolution.trim() === '' || resolution.length > MAX_RESOLUTION) return null;
    return { method, path, body: { currentStatus, categoryId, resolution } };
  }

  return null;
}

// ---------- Lectura de las respuestas de Gavriel (forma verificada en el código de la página) ----------

export interface Category {
  id: string;
  name: string;
}

/** La lista de categorías puede venir como arreglo o dentro de `data`; se queda con las que tienen id y nombre. */
export function parseCategories(body: unknown): Category[] {
  const list = Array.isArray(body) ? body : isRecord(body) && Array.isArray(body.data) ? body.data : [];
  const out: Category[] = [];
  for (const item of list) {
    if (!isRecord(item)) continue;
    const id = item.id;
    const name = item.name ?? item.label ?? item.description;
    if (isId(id) && typeof name === 'string') out.push({ id, name: name.trim() });
  }
  return out;
}

/** La categoría cuyo nombre empieza con el código (por ejemplo «90»). Si hay más de una, no adivina: devuelve null. */
export function pickCategoryByCode(categories: readonly Category[], code: string): Category | null {
  const found = categories.filter((c) => new RegExp(`^\\s*${code}(\\b|\\s|[-–.:)])`).test(c.name));
  return found.length === 1 ? found[0]! : null;
}

export interface Intervention {
  id: string;
  closedAt: string | null;
  currentStatus: string;
  createdAt: string;
}

export function parseInterventions(body: unknown): Intervention[] {
  const list = Array.isArray(body) ? body : isRecord(body) && Array.isArray(body.data) ? body.data : [];
  const out: Intervention[] = [];
  for (const item of list) {
    if (!isRecord(item) || !isId(item.id)) continue;
    out.push({
      id: item.id,
      closedAt: typeof item.closedAt === 'string' ? item.closedAt : null,
      currentStatus: typeof item.currentStatus === 'string' ? item.currentStatus : '',
      createdAt: typeof item.createdAt === 'string' ? item.createdAt : '',
    });
  }
  return out;
}

/**
 * La intervención que hay que cerrar: la única abierta (sin `closedAt`) y en progreso. Con ninguna o con más de una no se
 * adivina nada: devuelve null y la cuenta queda sin tocar.
 */
export function pickOpenIntervention(list: readonly Intervention[]): Intervention | null {
  const open = list.filter((i) => i.closedAt === null && i.currentStatus === 'in_progress');
  return open.length === 1 ? open[0]! : null;
}
