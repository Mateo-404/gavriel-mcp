/**
 * Pedidos repetidos en ráfaga (mundo de la página, lo usa content/net-tap.ts). Lógica pura.
 *
 * Medido en vivo el 5/12/2026 en el panel (120 s): Gavriel pide `GET /api/events/accounts-with-pending-events` dos veces
 * seguidas al cargar y en ráfagas (17,0 s · 19,9 s · 24,9 s). Regla, a prueba de alarmas viejas:
 *  - Un GET idéntico a otro que TODAVÍA NO VOLVIÓ espera esa respuesta en vez de salir de nuevo, siempre que desde que salió
 *    el primero no haya llegado ningún aviso del socket ni ninguna escritura (la huella `stamp`). Vale para cualquier /api/.
 *  - Ya respondido: solo las rutas de BURST_PATHS se reutilizan, menos de BURST_MS después, con la misma huella y el socket
 *    vivo. Con cualquier aviso (un evento nuevo) se pide de verdad.
 *
 * Por qué 15 s (v0.71.0, leído en el código de Gavriel): el panel pide la lista cada 20 s, cada vez que la ventana recupera el
 * foco (Alt+Tab al softphone o a la música) y con cada aviso del socket. Con el socket vivo y callado esos pedidos traen lo mismo.
 * Cualquier aviso (pending-events-update, intervention-update…) cambia la huella y el pedido sale; si el socket se corta, también.
 */
import type { CachedResponse } from './dedupe';

export const BURST_MS = 15_000;
export const BURST_PATHS: ReadonlySet<string> = new Set(['/api/events/accounts-with-pending-events']);
const MAX_ENTRIES = 30;

export interface BurstEntry {
  stamp: string;
  done: Promise<CachedResponse | null>;
  /** null mientras viaja; la respuesta (o null si no sirve para compartir) cuando volvió. */
  result: CachedResponse | null | undefined;
  /** Cuándo volvió. */
  at: number;
}

export type BurstMode = 'wait' | 'hit' | 'send';

export function burstMode(entry: BurstEntry | undefined, stamp: string, now: number, reuseAnswered: boolean): BurstMode {
  if (!entry || entry.stamp !== stamp) return 'send';
  if (entry.result === undefined) return 'wait';
  return reuseAnswered && entry.result !== null && now - entry.at < BURST_MS ? 'hit' : 'send';
}

/** Ruta de un GET a la API de Gavriel (misma página), o null. */
export function burstPath(url: string, base: string): { key: string; path: string } | null {
  try {
    const u = new URL(url, base);
    if (u.origin !== new URL(base).origin || !u.pathname.startsWith('/api/')) return null;
    return { key: u.href, path: u.pathname };
  } catch {
    return null;
  }
}

export class BurstTable {
  private entries = new Map<string, BurstEntry>();

  get(key: string): BurstEntry | undefined {
    return this.entries.get(key);
  }

  /** Anota un pedido que sale; `settle` se llama cuando vuelve. */
  start(key: string, stamp: string): (result: CachedResponse | null, now: number) => void {
    let resolve!: (r: CachedResponse | null) => void;
    const entry: BurstEntry = { stamp, done: new Promise((r) => (resolve = r)), result: undefined, at: 0 };
    const settle = (result: CachedResponse | null, now: number): void => {
      if (entry.result !== undefined) return;
      entry.result = result;
      entry.at = now;
      resolve(result);
    };
    this.settlers.set(entry, settle);
    const old = this.entries.get(key);
    if (old) this.release(old);
    this.entries.delete(key); // al final del orden de inserción: los más viejos se descartan primero
    this.entries.set(key, entry);
    if (this.entries.size > MAX_ENTRIES) {
      const oldest = this.entries.keys().next().value as string;
      this.release(this.entries.get(oldest)!);
      this.entries.delete(oldest);
    }
    return (result, now) => {
      settle(result, now);
      this.settlers.delete(entry);
    };
  }

  /** Vacía todo (una escritura): los que esperaban salen de verdad. */
  clear(): void {
    for (const entry of this.entries.values()) this.release(entry);
    this.entries.clear();
  }

  private settlers = new Map<BurstEntry, (result: CachedResponse | null, now: number) => void>();

  /** Una entrada que se descarta sin haber vuelto libera a sus esperas (salen a la red). */
  private release(entry: BurstEntry): void {
    this.settlers.get(entry)?.(null, 0);
    this.settlers.delete(entry);
  }
}
