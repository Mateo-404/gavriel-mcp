/**
 * Cuenta recién cerrada: al cerrar la intervención, Gavriel vuelve a pedir `accounts-with-pending-events` antes de que el servidor
 * termine de procesar el cierre y la cuenta aparece un instante en NUEVO. La extensión la saca de esa respuesta mientras no traiga
 * ningún evento posterior al último que se conocía de ella (un evento nuevo la vuelve a mostrar al instante).
 *
 * Se olvida sola: cuando una respuesta ya no la trae (el servidor terminó) o a los `HIDE_MS`.
 */
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

export const HIDE_MS = 30_000;

export interface Hidden {
  /** Hora (del servidor, ms) del evento más nuevo de la cuenta al cerrar; sin dato, la hora local del cierre. */
  base: number;
  until: number;
}

const listOf = (json: unknown): unknown[] | null => (Array.isArray(json) ? json : isRecord(json) && Array.isArray(json.data) ? json.data : null);

const accountIdOf = (item: unknown): string => (isRecord(item) && isRecord(item.account) && typeof item.account.id === 'string' ? item.account.id : '');

/** Hora del evento más nuevo del ítem (NaN si no trae ninguna). */
export function newestAt(item: unknown): number {
  let max = Number.NaN;
  if (!isRecord(item) || !isRecord(item.events_by_code)) return max;
  for (const group of Object.values(item.events_by_code)) {
    if (!isRecord(group) || !isRecord(group.last_event)) continue;
    const at = Date.parse(String(group.last_event.receivedAt ?? group.last_event.createdAt ?? ''));
    if (!Number.isNaN(at) && !(at <= max)) max = at;
  }
  return max;
}

/** Evento más nuevo de cada cuenta de la respuesta. */
export function newestByAccount(json: unknown): Map<string, number> {
  const out = new Map<string, number>();
  for (const item of listOf(json) ?? []) {
    const id = accountIdOf(item);
    const at = newestAt(item);
    if (id && !Number.isNaN(at)) out.set(id, at);
  }
  return out;
}

/**
 * Saca de la respuesta las cuentas ocultas sin eventos nuevos. Devuelve null si no hay nada que cambiar. Borra de `hidden` las que
 * vencieron, las que ya no vienen y las que trajeron un evento nuevo.
 */
export function filterClosed(json: unknown, hidden: Map<string, Hidden>, now: number): unknown {
  for (const [id, h] of hidden) if (now > h.until) hidden.delete(id);
  if (hidden.size === 0) return null;
  const list = listOf(json);
  if (!list) return null;
  const present = new Set<string>();
  const kept = list.filter((item) => {
    const id = accountIdOf(item);
    const h = hidden.get(id);
    if (!h) return true;
    present.add(id);
    const at = newestAt(item);
    if (!Number.isNaN(at) && at > h.base) {
      hidden.delete(id); // entró algo nuevo: se muestra
      return true;
    }
    return false;
  });
  for (const id of [...hidden.keys()]) if (!present.has(id)) hidden.delete(id); // el servidor ya la sacó
  if (kept.length === list.length) return null;
  return Array.isArray(json) ? kept : { ...(json as Record<string, unknown>), data: kept };
}

/** `PATCH /api/interventions/<id>` con `currentStatus: 'closed'`. */
export function isCloseWrite(method: string, url: string, body: unknown): boolean {
  if (method.toUpperCase() !== 'PATCH') return false;
  let path: string;
  try {
    path = new URL(url, 'https://app.gavriel.com.ar').pathname;
  } catch {
    return false;
  }
  if (!/^\/api\/interventions\/[^/]+$/.test(path)) return false;
  return typeof body === 'string' && /"currentStatus"\s*:\s*"closed"/.test(body);
}
