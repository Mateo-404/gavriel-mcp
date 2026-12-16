/**
 * Colchón de reproducción (jitter buffer) para el video en vivo de Miguel. Los cuadros llegan a ráfagas (la nube de
 * Hik-Partner Pro y el proxy de Miguel los juntan: medido en la 3260, huecos de 3–4 s y después varios cuadros juntos); si se
 * dibujan apenas llegan, el video se tilda y salta.
 *
 * Igual que el buffer de WebRTC (video_stream_buffer_controller) y reproductores como videocall-codecs: se mide cada cuánto
 * llega un cuadro (intervalo) y cuánto se desvía (jitter, promedio móvil exponencial); se retiene una reserva de ~3× el
 * jitter (entre MIN y MAX) y se suelta a ritmo parejo. Si la reserva crece de más (se acumuló atraso), se suelta un poco más
 * rápido hasta volver; si se vacía, se espera a juntar la reserva otra vez. Se guardan los cuadros COMPRIMIDOS (no los
 * VideoFrame): el decodificador tiene pocos cuadros propios y retenerlos lo traba.
 */
export const MIN_DELAY_MS = 150;
export const MAX_DELAY_MS = 2000;
/** Más que esto en la reserva: se tira hasta el próximo cuadro clave (nunca crece sin límite). */
export const MAX_QUEUE = 120;
const WINDOW_MS = 3000;
/** Atraso por encima de la reserva que hace soltar un 20 % más rápido (una ráfaga normal no lo dispara). */
const LAG_MS = 1500;

export interface PacerDeps<T> {
  release: (item: T) => void;
  now?: () => number;
  schedule?: (fn: () => void, ms: number) => unknown;
  cancel?: (handle: unknown) => void;
}

export interface Pacer<T> {
  push: (item: T, key: boolean) => void;
  stop: () => void;
  /** Reserva buscada en este momento (ms), para diagnóstico. */
  delay: () => number;
}

export function createPacer<T>({ release, now = () => performance.now(), schedule = (fn, ms) => setTimeout(fn, ms), cancel = (h) => clearTimeout(h as ReturnType<typeof setTimeout>) }: PacerDeps<T>): Pacer<T> {
  const queue: { item: T; key: boolean }[] = [];
  const arrivals: number[] = [];
  let interval = 125;
  let jitter = 0;
  let last = 0;
  let since = 0;
  let playing = false;
  let timer: unknown = null;
  let stopped = false;

  const target = (): number => Math.min(MAX_DELAY_MS, Math.max(MIN_DELAY_MS, 3 * jitter));
  const buffered = (): number => queue.length * interval;

  const tick = (): void => {
    timer = null;
    if (stopped) return;
    const next = queue.shift();
    if (!next) {
      playing = false; // se vació: se junta la reserva de nuevo
      return;
    }
    release(next.item);
    // con atraso acumulado (más del doble de la reserva) se suelta un 25 % más rápido hasta volver
    const pace = buffered() > target() + LAG_MS ? interval * 0.8 : interval;
    timer = schedule(tick, pace);
  };

  return {
    push(item, key) {
      if (stopped) return;
      const t = now();
      if (last) {
        const gap = t - last;
        jitter += (Math.abs(gap - interval) - jitter) / 16; // promedio móvil (como el estimador de RFC 3550)
      }
      last = t;
      arrivals.push(t);
      since ||= t;
      while (arrivals.length && t - arrivals[0]! >= WINDOW_MS) arrivals.shift();
      // cuadros en una ventana FIJA de 3 s (con ráfagas, medir de punta a punta da un intervalo de menos y la reserva se vacía)
      const span = Math.max(t - since, 1);
      if (arrivals.length >= 4) interval = Math.min(1000, Math.max(33, Math.min(span, WINDOW_MS) / arrivals.length));
      if (queue.length >= MAX_QUEUE) {
        // demasiado atraso: se descarta todo y se retoma en el próximo cuadro clave
        if (!key) return;
        queue.length = 0;
      }
      queue.push({ item, key });
      if (!playing && buffered() >= target()) {
        playing = true;
        tick();
      }
    },
    stop() {
      stopped = true;
      if (timer !== null) cancel(timer);
      queue.length = 0;
    },
    delay: target,
  };
}
