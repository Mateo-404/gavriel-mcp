/**
 * Caché por evento para la pantalla de una cuenta (mundo de la página, ver content/net-tap.ts).
 *
 * Medido el 3/12/2026: con una cuenta abierta Gavriel vuelve a pedir `GET /api/events?…accountId=<id>` (92 KB) y
 * `GET /api/interventions/account/<id>/open` con CADA aviso del socket de CUALQUIER cuenta (≈1 por segundo): 2,5 MB por minuto.
 * El 96 % de esos avisos (`events-update`) traen la cuenta a la que se refieren y son de otras cuentas.
 *
 * Regla (a prueba de errores, ante la duda se pide de verdad):
 *  - Cada aviso del socket sube una versión: la de su cuenta si la trae, o la GLOBAL si no se sabe de qué cuenta es.
 *  - Una respuesta guardada solo se reutiliza si desde que se PIDIÓ no subió ni la versión de esa cuenta ni la global,
 *    el socket está vivo (algún mensaje en los últimos 35 s) y tiene menos de 60 s.
 *  - Cualquier escritura vacía todo (net-tap.ts).
 */
export const LIVE_MAX_AGE_MS = 60_000;
export const SOCKET_ALIVE_MS = 35_000;

/** Aviso de socket.io v4 (`42["nombre",{…}]`, con espacio de nombres o número de respuesta opcionales). */
export function parseFrame(data: unknown): { name: string; accountId: string | null } | null {
  if (typeof data !== 'string' || !data.startsWith('42') || data.length > 200_000) return null;
  const m = /^42(?:\/[^,[]*,)?\d*(\[[\s\S]*\])$/.exec(data);
  if (!m) return null;
  try {
    const parsed: unknown = JSON.parse(m[1]!);
    if (!Array.isArray(parsed) || typeof parsed[0] !== 'string') return null;
    return { name: parsed[0], accountId: accountOf(parsed[1]) };
  } catch {
    return null;
  }
}

const str = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 && v.length < 100 ? v : null);
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' ? (v as Record<string, unknown>) : null);

/** Cuenta del aviso, si la dice claramente (en cualquier otro caso null = «puede ser de cualquiera»). */
function accountOf(payload: unknown): string | null {
  const p = obj(payload);
  if (!p) return null;
  const top = str(p.accountId);
  const inner = str(obj(p.event)?.accountId) ?? str(obj(p.account)?.id) ?? str(obj(p.intervention)?.accountId);
  // Si dice dos cuentas distintas no se confía en ninguna
  if (top && inner && top !== inner) return null;
  return top ?? inner;
}

/** Cuenta de un pedido de la pantalla de la cuenta que se puede guardar, o null. Solo estas dos rutas. */
export function liveAccountOf(url: string): string | null {
  try {
    const u = new URL(url, 'https://app.gavriel.com.ar');
    if (u.origin !== 'https://app.gavriel.com.ar') return null;
    if (u.pathname === '/api/events') return str(u.searchParams.get('accountId'));
    const open = /^\/api\/interventions\/account\/([A-Za-z0-9_-]{1,64})\/open$/.exec(u.pathname);
    return open ? open[1]! : null;
  } catch {
    return null;
  }
}

export class LiveVersions {
  private global = 0;
  private per = new Map<string, number>();
  private lastFrameAt = -Infinity;
  /** Avisos recibidos en total (cualquier cuenta): la huella de stampAll(), en O(1). */
  private total = 0;

  /** Cualquier mensaje del socket (también los de vida) muestra que está conectado. */
  alive(now: number): void {
    this.lastFrameAt = now;
  }

  isAlive(now: number): boolean {
    return now - this.lastFrameAt < SOCKET_ALIVE_MS;
  }

  bump(accountId: string | null): void {
    this.total++;
    if (!accountId) {
      this.global++;
      return;
    }
    this.per.set(accountId, (this.per.get(accountId) ?? 0) + 1);
    if (this.per.size > 5000) this.per.clear(), this.global++; // tope: si se vacía, todo vuelve a pedirse
  }

  /** Huella de todo el socket: cambia con CUALQUIER aviso (de cualquier cuenta o sin cuenta). */
  stampAll(): string {
    return String(this.total);
  }

  /** Huella del estado de una cuenta: cambia si llegó algo de esa cuenta o algo sin cuenta. */
  stamp(accountId: string): string {
    return `${this.global}:${this.per.get(accountId) ?? 0}`;
  }
}

export interface LiveEntry {
  stamp: string;
  at: number;
  status: number;
  statusText: string;
  text: string;
  headers: string;
}

export function canReuse(entry: LiveEntry | undefined, currentStamp: string, socketAlive: boolean, now: number): boolean {
  return !!entry && socketAlive && entry.stamp === currentStamp && now - entry.at < LIVE_MAX_AGE_MS;
}
