/**
 * Cierre rápido de las cuentas seleccionadas en el panel: las únicas llamadas a la API de Gavriel que hace la extensión además
 * de las lecturas del índice. Son exactamente las mismas que hace la propia página cuando cerrás una intervención a mano:
 *
 *   1. GET   /api/intervention-categories/active          → categorías (se busca la «90»)
 *   2. POST  /api/interventions/bulk-transition           → «En intervención» para las cuentas elegidas
 *   3. GET   /api/interventions/account/<id>/open         → la intervención abierta de cada cuenta (≈5 KB)
 *   4. PATCH /api/interventions/<id>  { currentStatus:'closed', categoryId, resolution }
 *
 * `validateAction` es la lista cerrada: el mundo de la página (que tiene la cabecera de sesión) solo ejecuta un pedido que pase
 * por acá, con el cuerpo exacto y sin campos de más. Cualquier otra ruta, método o cuerpo se descarta sin hacer nada.
 */
import { isRecord } from './schema';

/** Cuántas cuentas como máximo por acción (un clic no puede cerrar «todo el panel»). */
export const MAX_ACCOUNTS = 20;
export const MAX_RESOLUTION = 300;

export type ActionRequest =
  | { method: 'GET'; path: string }
  | { method: 'POST'; path: string; body: { accountIds: string[]; targetStatus: 'in_progress' } }
  | { method: 'PATCH'; path: string; body: { currentStatus: 'closed'; categoryId: string; resolution: string } }
  /** Pasar la intervención a «En observación» (lo mismo que arrastrar la tarjeta a esa columna en el panel). */
  | { method: 'PATCH'; path: string; body: { currentStatus: 'observation'; observationComment?: string } };

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const isId = (value: unknown): value is string => typeof value === 'string' && ID.test(value);
const onlyKeys = (value: object, keys: string[]): boolean => {
  const have = Object.keys(value).sort();
  return have.length === keys.length && [...keys].sort().every((key, i) => key === have[i]);
};

export const categoriesPath = (): string => '/api/intervention-categories/active';
/** La intervención abierta de la cuenta (liviana). La lista completa `/interventions/account/<id>` no se usa: pesa megas. */
export const accountOpenPath = (accountId: string): string => `/api/interventions/account/${accountId}/open`;
export const transitionPath = (): string => '/api/interventions/bulk-transition';
export const closePath = (interventionId: string): string => `/api/interventions/${interventionId}`;

/** Devuelve el pedido ya validado y reconstruido (nunca el objeto original), o null si no está permitido. */
export function validateAction(raw: unknown): ActionRequest | null {
  if (!isRecord(raw) || typeof raw.method !== 'string' || typeof raw.path !== 'string') return null;
  const { method, path } = raw;

  if (method === 'GET') {
    if ('body' in raw && raw.body !== undefined) return null;
    if (path === categoriesPath()) return { method, path };
    const account = /^\/api\/interventions\/account\/([^/?#]+)\/open$/.exec(path);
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
    if (target && isId(target[1]) && isRecord(raw.body) && raw.body.currentStatus === 'observation') {
      if (onlyKeys(raw.body, ['currentStatus'])) return { method, path, body: { currentStatus: 'observation' } };
      const comment = raw.body.observationComment;
      if (!onlyKeys(raw.body, ['currentStatus', 'observationComment']) || typeof comment !== 'string' || comment.trim() === '' || comment.length > MAX_RESOLUTION) return null;
      return { method, path, body: { currentStatus: 'observation', observationComment: comment } };
    }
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

/** Por qué una cuenta está en observación, según su intervención abierta (solo lectura, para el cartelito de la tarjeta). */
export interface ObservationInfo {
  /** Quién la tiene asignada (usuario de Gavriel), si se informa. */
  by: string | null;
  /** Cuándo se la pasó a observación (ISO). */
  since: string | null;
  /** Lo que se escribió como motivo; null si quedó vacío o con solo un punto. */
  reason: string | null;
}

/**
 * De `GET /interventions/account/<id>/open`: solo si la intervención abierta está en observación. El motivo es la descripción de la
 * última acción «en observación» de `interventionActions` (si no hay ninguna con ese nombre, la última acción a secas).
 */
export function parseObservation(body: unknown): ObservationInfo | null {
  if (!isRecord(body) || !isRecord(body.openIntervention)) return null;
  const open = body.openIntervention;
  if (typeof open.currentStatus === 'string' && open.currentStatus !== 'observation') return null;
  const actions = Array.isArray(open.interventionActions) ? open.interventionActions.filter(isRecord) : [];
  const named = actions.filter((a) => typeof a.action === 'string' && /observaci/i.test(a.action));
  const last = (named.length > 0 ? named : actions).slice().sort((a, b) => String(a.createdAt ?? '').localeCompare(String(b.createdAt ?? ''))).at(-1);
  const text = typeof last?.description === 'string' ? last.description.replace(/\s+/g, ' ').trim() : '';
  const user = isRecord(open.assignedUser) && typeof open.assignedUser.username === 'string' ? open.assignedUser.username.trim() : '';
  return {
    by: user || null,
    since: typeof last?.createdAt === 'string' ? last.createdAt : typeof open.updatedAt === 'string' ? open.updatedAt : null,
    reason: /^[\s.\-–—_,;:]*$/.test(text) ? null : text.slice(0, 300),
  };
}

export interface Intervention {
  id: string;
  closedAt: string | null;
  currentStatus: string;
}

/** Lo que contesta `GET /interventions/account/<id>/open` (unos 5 KB; la lista completa de la cuenta llega a pesar 5 MB). */
export interface OpenState {
  /** La intervención abierta de la cuenta, o null si no tiene (evento nuevo todavía sin atender). */
  open: Intervention | null;
  /** Eventos pendientes de la cuenta, si la respuesta lo informa. */
  pending: number | null;
}

/** `{ openIntervention: {...} | null, pendingEventsCount }`. Con cualquier otra forma devuelve null: no se adivina. */
export function parseOpenState(body: unknown): OpenState | null {
  if (!isRecord(body) || !('openIntervention' in body)) return null;
  const pending = typeof body.pendingEventsCount === 'number' && Number.isFinite(body.pendingEventsCount) ? body.pendingEventsCount : null;
  const raw = body.openIntervention;
  if (raw === null) return { open: null, pending };
  if (!isRecord(raw) || !isId(raw.id)) return null;
  return {
    open: { id: raw.id, closedAt: typeof raw.closedAt === 'string' ? raw.closedAt : null, currentStatus: typeof raw.currentStatus === 'string' ? raw.currentStatus : '' },
    pending,
  };
}
