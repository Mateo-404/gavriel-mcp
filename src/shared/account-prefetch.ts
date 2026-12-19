/**
 * Precarga de las cuentas más urgentes del panel (autorizado por el usuario el 19/12/2026): abrir una cuenta por primera vez
 * tarda 2–5 s porque Gavriel manda la ficha entera (hasta 980 KB con el historial de intervenciones) y los eventos. Con la
 * lista del panel (`accounts-with-pending-events`, que la página ya pide) se eligen las `PREFETCH_TOP` cuentas que el operador
 * va a abrir primero y se piden de antemano, por la misma vía que la página: quedan en las cachés de net-tap.ts y al abrirlas
 * la pantalla aparece al instante.
 *
 * Sin reventar a Gavriel: solo lecturas, de a UN pedido por vez con `PREFETCH_GAP_MS` entre pedidos, cada cuenta como mucho
 * una vez cada `PREFETCH_EVERY_MS`, y nada con la pestaña oculta, sin sesión o si una precarga recibió 401/403.
 */
import { isRecord } from './schema';

export const PREFETCH_TOP = 8;
export const PREFETCH_GAP_MS = 1_000;
export const PREFETCH_EVERY_MS = 120_000;
/** Lo que pide la pantalla de la cuenta (medido en vivo el 19/12/2026); se reemplaza por lo que la página pida de verdad. */
export const DEFAULT_EVENTS_TEMPLATE = '/api/events?page=1&limit=50&sortBy=receivedAt&sortDirection=desc&accountId={id}&excludeOperationalEvents=true';

const ID = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * Cuentas del panel en orden de urgencia: primero las que no están en observación (nuevas o en atención), y dentro de cada
 * grupo la del evento más reciente. Respuesta inesperada = lista vacía (no se precarga nada).
 */
export function rankPending(body: unknown, top = PREFETCH_TOP): string[] {
  const list = isRecord(body) && Array.isArray(body.data) ? body.data : Array.isArray(body) ? body : [];
  const rows: { id: string; watched: boolean; last: number }[] = [];
  for (const item of list) {
    if (!isRecord(item) || !isRecord(item.account)) continue;
    const id = item.account.id;
    if (typeof id !== 'string' || !ID.test(id)) continue;
    const watched = isRecord(item.intervention) && item.intervention.currentStatus === 'observation';
    let last = 0;
    if (isRecord(item.events_by_code)) {
      for (const group of Object.values(item.events_by_code)) {
        const at = isRecord(group) && isRecord(group.last_event) ? Date.parse(String(group.last_event.receivedAt ?? group.last_event.createdAt ?? '')) : NaN;
        if (at > last) last = at;
      }
    }
    rows.push({ id, watched, last });
  }
  rows.sort((a, b) => Number(a.watched) - Number(b.watched) || b.last - a.last);
  return [...new Set(rows.map((r) => r.id))].slice(0, top);
}

/** Molde de la URL de eventos que pidió la página (`{id}` en lugar de la cuenta), o null si no es ese pedido. */
export function eventsTemplateOf(url: string, origin = 'https://app.gavriel.com.ar'): string | null {
  try {
    const u = new URL(url, origin);
    if (u.origin !== origin || u.pathname !== '/api/events') return null;
    const id = u.searchParams.get('accountId');
    if (!id || !ID.test(id) || u.searchParams.get('page') !== '1') return null;
    const path = u.pathname + u.search;
    return path.replace(`accountId=${encodeURIComponent(id)}`, 'accountId={id}');
  } catch {
    return null;
  }
}

/**
 * Página siguiente de los eventos de una cuenta, si el operador ya está cargando más (página ≥ 2): se pide antes de que llegue
 * al final, así «Cargar más» sale de la copia al instante. Tope de 40 páginas (2.000 eventos).
 */
export function nextEventsPage(url: string, origin = 'https://app.gavriel.com.ar'): string | null {
  try {
    const u = new URL(url, origin);
    if (u.origin !== origin || u.pathname !== '/api/events' || !ID.test(u.searchParams.get('accountId') ?? '')) return null;
    const page = Number(u.searchParams.get('page'));
    if (!Number.isInteger(page) || page < 2 || page >= 40) return null;
    const path = u.pathname + u.search;
    return path.replace(new RegExp(`([?&])page=${page}(?=&|$)`), `$1page=${page + 1}`);
  } catch {
    return null;
  }
}

/** Los pedidos de una cuenta, en el orden en que los hace la pantalla (la ficha primero: es lo que más tarda). */
export function prefetchPaths(accountId: string, eventsTemplate: string = DEFAULT_EVENTS_TEMPLATE): string[] {
  if (!ID.test(accountId)) return [];
  return [`/api/accounts/${accountId}`, `/api/interventions/account/${accountId}/open`, eventsTemplate.replace('{id}', encodeURIComponent(accountId))];
}

/** Planificador: qué cuentas tocan ahora (no repite una antes de `PREFETCH_EVERY_MS`). */
export class PrefetchPlan {
  private lastAt = new Map<string, number>();

  due(ranked: readonly string[], now: number): string[] {
    const out = ranked.filter((id) => now - (this.lastAt.get(id) ?? -Infinity) >= PREFETCH_EVERY_MS);
    for (const id of out) this.lastAt.set(id, now);
    if (this.lastAt.size > 500) this.lastAt.clear();
    return out;
  }
}
