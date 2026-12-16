/**
 * Colchón de reproducción (jitter buffer) para el video en vivo de Miguel.
 *
 * Medido el 16/12/2026 directo contra Miguel (sin la extensión): la nube de Hik-Partner Pro entrega a ráfagas, con huecos de
 * 0,7 a 3 s aun con 4 cámaras abiertas. Dibujar apenas llega = video que se tilda y salta.
 *
 * Como un `<video>` con mpegts.js en modo en vivo (lo que usa la app de Miguel) y el buffer de WebRTC:
 * - Cada cuadro se suelta según su hora de captura (PTS, en µs): la cadencia es la real de la cámara, no la de llegada.
 * - La reserva sale de cuánto se atrasó cada cuadro respecto de su propio PTS (llegada − PTS) en los últimos 20 s: la
 *   diferencia entre el más atrasado (percentil 98) y el más puntual es justo lo que hay que guardar para no quedarse sin
 *   cuadros; +15 %, entre 300 ms y 4 s. Baja sola si la conexión mejora. (Medir huecos por cuadro no sirve: en una ráfaga
 *   31 de 32 cuadros llegan con hueco 0 y el hueco de 3 s queda fuera de cualquier percentil.)
 * - Sincronía en vivo (liveSync de mpegts.js): con reserva de más se reproduce hasta un 10 % más rápido y con reserva de
 *   menos un 10 % más lento; así nunca se acumula atraso ni se vacía de golpe (el ojo no nota ±10 %).
 * - Si se vacía, se espera a juntar la reserva otra vez (el último cuadro queda en pantalla).
 * Se guardan los cuadros COMPRIMIDOS: el decodificador tiene pocos cuadros propios y retenerlos lo traba.
 */
export const MIN_DELAY_MS = 300;
export const MAX_DELAY_MS = 4000;
/** Más que esto en la reserva: se tira hasta el próximo cuadro clave (nunca crece sin límite). */
export const MAX_QUEUE = 240;
const HISTORY_MS = 20_000;
/** Paso entre dos cuadros (ms) cuando el PTS falta o salta (cámara reiniciada, vuelta del contador). */
const FALLBACK_STEP_MS = 100;

export interface PacerDeps<T> {
  release: (item: T) => void;
  now?: () => number;
  schedule?: (fn: () => void, ms: number) => unknown;
  cancel?: (handle: unknown) => void;
}

export interface Pacer<T> {
  /** `pts` en microsegundos (o null si el cuadro no lo trae). */
  push: (item: T, key: boolean, pts?: number | null) => void;
  stop: () => void;
  /** Reserva buscada en este momento (ms), para diagnóstico. */
  delay: () => number;
}

interface Entry<T> {
  item: T;
  key: boolean;
  pts: number | null;
}

export function createPacer<T>({ release, now = () => performance.now(), schedule = (fn, ms) => setTimeout(fn, ms), cancel = (h) => clearTimeout(h as ReturnType<typeof setTimeout>) }: PacerDeps<T>): Pacer<T> {
  const queue: Entry<T>[] = [];
  const lags: { at: number; lag: number }[] = [];
  let lastArrival = 0;
  let virtualPts = 0;
  let playing = false;
  let timer: unknown = null;
  let stopped = false;
  let prevPts: number | null = null;
  let target = MIN_DELAY_MS;
  let started = false;

  /** Paso en ms entre dos PTS; si falta o es raro (negativo, > 1 s), un paso fijo. */
  const step = (a: number | null, b: number | null): number => {
    if (a === null || b === null) return FALLBACK_STEP_MS;
    const ms = (b - a) / 1000;
    return ms > 0 && ms <= 1000 ? ms : FALLBACK_STEP_MS;
  };
  /** Cuánto video hay guardado (ms), sumando los pasos entre cuadros. */
  const buffered = (): number => {
    let total = 0;
    for (let i = 1; i < queue.length; i++) total += step(queue[i - 1]!.pts, queue[i]!.pts);
    return total;
  };
  const retarget = (t: number): void => {
    while (lags.length && t - lags[0]!.at > HISTORY_MS) lags.shift();
    if (lags.length < 5) return;
    const sorted = lags.map((g) => g.lag).sort((a, b) => a - b);
    const spread = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.98))]! - sorted[0]!;
    target = Math.min(MAX_DELAY_MS, Math.max(MIN_DELAY_MS, spread * 1.15));
  };

  const tick = (): void => {
    timer = null;
    if (stopped) return;
    const next = queue.shift();
    if (!next) {
      playing = false; // se vació: se junta la reserva de nuevo (el último cuadro sigue en pantalla)
      return;
    }
    release(next.item);
    const following = queue[0];
    if (!following) {
      playing = false;
      return;
    }
    const have = buffered();
    const rate = have > target * 1.5 ? 1.1 : have < target * 0.5 ? 0.9 : 1;
    timer = schedule(tick, step(next.pts, following.pts) / rate);
  };

  return {
    push(item, key, pts = null) {
      if (stopped) return;
      const t = now();
      // el PTS volvió para atrás o saltó (cámara reiniciada): se arranca de nuevo desde este cuadro clave
      const jumped = pts !== null && prevPts !== null && (pts < prevPts - 1_000_000 || pts > prevPts + 10_000_000);
      if (jumped) {
        lags.length = 0;
        if (key) queue.length = 0;
      }
      // reloj de la cámara en ms (sin PTS, uno virtual a paso fijo)
      virtualPts = pts !== null ? pts / 1000 : virtualPts + FALLBACK_STEP_MS;
      if (lastArrival || pts !== null) lags.push({ at: t, lag: t - virtualPts });
      lastArrival = t;
      prevPts = pts;
      retarget(t);
      if (queue.length >= MAX_QUEUE) {
        if (!key) return; // demasiado atraso: se descarta todo y se retoma en el próximo cuadro clave
        queue.length = 0;
      }
      queue.push({ item, key, pts });
      // Arranca con la reserva entera solo la primera vez; si se vació (Miguel se quedó mudo), vuelve apenas junta la mínima
      // y la marcha lenta (−10 %) rehace el resto: esperar 4 s más después de un hueco largo era otro corte.
      if (!playing && buffered() >= (started ? MIN_DELAY_MS : target)) {
        started = true;
        playing = true;
        tick();
      }
    },
    stop() {
      stopped = true;
      if (timer !== null) cancel(timer);
      queue.length = 0;
    },
    delay: () => target,
  };
}
