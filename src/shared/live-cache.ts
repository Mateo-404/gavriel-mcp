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
import { asRecord } from './schema';
export const LIVE_MAX_AGE_MS = 60_000;
export const SOCKET_ALIVE_MS = 35_000;

/**
 * Tormenta de eventos (19/12/2026, cuenta «gran tortola»): un sensor que repite E130/R130 cada 1 a 2 s manda un aviso del socket
 * por evento y, como cada aviso invalida la copia de ESA cuenta, Gavriel vuelve a pedir y a dibujar todos los eventos (y la
 * intervención abierta) sin parar: la pantalla nunca termina de cargar. Con `STORM_NOTICES` avisos de la cuenta en
 * `STORM_WINDOW_MS` se tolera una copia de hasta `STORM_MAX_AGE_MS` (la lista se refresca a lo sumo cada 4 s). Los avisos sin
 * cuenta (`pending-events-update` llega con CADA evento y no dice de qué cuenta es) tampoco la invalidan durante la tormenta; los
 * cortes del socket y las escrituras siguen invalidando al instante (vacían toda la caché).
 */
export const STORM_NOTICES = 3;
export const STORM_WINDOW_MS = 10_000;
export const STORM_MAX_AGE_MS = 4_000;
/**
 * También es tormenta si la PÁGINA pide los datos de la cuenta una y otra vez (visto en vivo en «gran tortola»: sus eventos no
 * llegan como aviso propio, pero los avisos sin cuenta y de otras cuentas hacen que Gavriel vuelva a pedir todas las páginas de
 * eventos cada 1–2 s, y «Cargar más» nunca termina porque cada recarga cancela la página siguiente).
 */
export const STORM_REQUESTS = 8;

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
const obj = asRecord;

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

/**
 * Ficha de la cuenta (`GET /api/accounts/<id>`): medido el 18/12/2026 en el celular, 980 KB SIN comprimir (el 96 % es
 * `interventions`, el historial completo: 828 en una cuenta) y 4 s por red; la pantalla entera espera a que llegue.
 * Volver a abrir la misma cuenta la reutiliza hasta 3 min si no llegó ningún aviso del socket DE ESA CUENTA, el socket
 * sigue vivo y no hubo escrituras (net-tap.ts las borra todas). Los avisos sin cuenta no la invalidan: hablan de eventos,
 * no de la ficha.
 */
export const ACCOUNT_MAX_AGE_MS = 180_000;

/** Id de la ficha de una cuenta (`/api/accounts/<id>`, sin consulta), o null. */
export function accountDetailOf(url: string): string | null {
  try {
    const u = new URL(url, 'https://app.gavriel.com.ar');
    if (u.origin !== 'https://app.gavriel.com.ar' || u.search) return null;
    const m = /^\/api\/accounts\/((?=[A-Za-z_-]*\d)[A-Za-z0-9_-]{1,64})$/.exec(u.pathname);
    return m ? m[1]! : null;
  } catch {
    return null;
  }
}

export class LiveVersions {
  /** Cortes del socket: mientras estuvo caído pudo perderse cualquier aviso. */
  private drops = 0;
  private global = 0;
  private per = new Map<string, number>();
  /** Instantes de los últimos avisos de cada cuenta (solo los de la ventana de tormenta). */
  private recent = new Map<string, number[]>();
  /** Instantes de los últimos pedidos de la página para cada cuenta. */
  private asked = new Map<string, number[]>();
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

  /** El socket se cerró: nada guardado sirve. */
  drop(): void {
    this.drops++;
    this.bump(null);
  }

  /** Huella de la ficha de una cuenta: cambia con avisos de esa cuenta o un corte del socket (no con avisos sin cuenta). */
  stampAccount(accountId: string): string {
    return `${this.drops}:${this.per.get(accountId) ?? 0}`;
  }

  bump(accountId: string | null, now = 0): void {
    this.total++;
    if (!accountId) {
      this.global++;
      return;
    }
    this.per.set(accountId, (this.per.get(accountId) ?? 0) + 1);
    const times = this.recent.get(accountId) ?? [];
    times.push(now);
    while (times.length && now - times[0]! > STORM_WINDOW_MS) times.shift();
    this.recent.set(accountId, times);
    if (this.per.size > 5000) this.per.clear(), this.recent.clear(), this.global++, this.drops++; // tope: si se vacía, todo vuelve a pedirse
  }

  /** La página pidió datos de la pantalla de esta cuenta (eventos o intervención abierta). */
  request(accountId: string, now: number): void {
    const times = this.asked.get(accountId) ?? [];
    times.push(now);
    while (times.length && now - times[0]! > STORM_WINDOW_MS) times.shift();
    this.asked.set(accountId, times);
    if (this.asked.size > 200) this.asked.clear();
  }

  /** ¿Esta cuenta está en tormenta (muchos avisos propios, o muchos pedidos de la página, en pocos segundos)? */
  isStorm(accountId: string, now: number): boolean {
    const count = (times: number[] | undefined): number => (times ?? []).filter((t) => now - t <= STORM_WINDOW_MS).length;
    return count(this.recent.get(accountId)) >= STORM_NOTICES || count(this.asked.get(accountId)) >= STORM_REQUESTS;
  }

  /** Huella de todo el socket: cambia con CUALQUIER aviso (de cualquier cuenta o sin cuenta). */
  stampAll(): string {
    return String(this.total);
  }

  /** Huella del estado de una cuenta: cambia si llegó algo de esa cuenta o algo sin cuenta. */
  stamp(accountId: string): string {
    return `${this.drops}:${this.global}:${this.per.get(accountId) ?? 0}`;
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

export function canReuse(entry: LiveEntry | undefined, currentStamp: string, socketAlive: boolean, now: number, storm = false): boolean {
  if (!entry || !socketAlive) return false;
  if (entry.stamp === currentStamp) return now - entry.at < LIVE_MAX_AGE_MS;
  // Tormenta: se aceptan avisos nuevos (de la cuenta o sin cuenta) con una copia de pocos segundos, salvo que el socket se haya
  // cortado desde que se pidió (primer tramo de la huella)
  const dropsOf = (stamp: string): string => stamp.slice(0, stamp.indexOf(':'));
  return storm && dropsOf(entry.stamp) === dropsOf(currentStamp) && now - entry.at < STORM_MAX_AGE_MS;
}

export function canReuseAccount(entry: LiveEntry | undefined, currentStamp: string, socketAlive: boolean, now: number): boolean {
  return !!entry && socketAlive && entry.stamp === currentStamp && now - entry.at < ACCOUNT_MAX_AGE_MS;
}
