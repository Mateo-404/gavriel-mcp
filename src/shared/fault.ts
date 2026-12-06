/**
 * Errores inesperados que la extensión ataja para no romper Gavriel: se cuentan en vez de perderse en silencio.
 *
 * Antes cada `catch {}` se tragaba la falla y nadie se enteraba. Ahora `fault('lugar', error)`:
 *  - suma uno al contador de ese lugar y lo deja en `<html data-gv-errors="net-tap:2 sip:1">` (solo nombres y números, nunca
 *    datos de clientes ni el mensaje del error, que podría traerlos);
 *  - la primera vez de cada lugar lo avisa en la consola con console.warn, para depurar.
 * Los dos mundos (aislado y página) escriben el mismo atributo: leen, suman lo suyo y escriben (el hilo es uno solo).
 * Lo ESPERABLE no se cuenta (JSON ajeno roto, contexto invalidado al recargar la extensión): eso sigue con su catch silencioso.
 */
import { ATTR } from './html-attrs';

const warned = new Set<string>();
const SCOPE = /^[a-z][a-z0-9-]{0,30}$/;
const MAX_SCOPES = 20;

export function parseFaults(text: string | null): Map<string, number> {
  const out = new Map<string, number>();
  for (const part of (text ?? '').split(' ')) {
    const m = /^([a-z][a-z0-9-]{0,30}):(\d{1,9})$/.exec(part);
    if (m) out.set(m[1]!, Number(m[2]));
  }
  return out;
}

export function formatFaults(counts: ReadonlyMap<string, number>): string {
  return [...counts].map(([scope, n]) => `${scope}:${n}`).join(' ');
}

export function fault(scope: string, error?: unknown, doc: Document | undefined = globalThis.document): void {
  try {
    if (!SCOPE.test(scope)) scope = 'otro';
    if (!warned.has(scope)) {
      warned.add(scope);
      console.warn(`[Gavriel Tools] ${scope}:`, error instanceof Error ? error.name : typeof error);
    }
    const root = doc?.documentElement;
    if (!root) return;
    const counts = parseFaults(root.getAttribute(ATTR.errors));
    if (!counts.has(scope) && counts.size >= MAX_SCOPES) return;
    counts.set(scope, (counts.get(scope) ?? 0) + 1);
    root.setAttribute(ATTR.errors, formatFaults(counts));
  } catch {
    /* el reporte de errores nunca puede fallar hacia afuera */
  }
}
