/**
 * Silencio del micrófono que pertenece a la ronda de contactos, no a cada llamada (issue #35).
 *
 * - Al cortar se recuerda si quedó silenciado y en qué ronda (cuenta). El micrófono igual se reactiva al cortar, como siempre,
 *   para que una llamada fuera de la ronda nunca arranque muda.
 * - Al empezar una llamada de esa misma ronda, si se había cortado silenciado, se vuelve a silenciar.
 * - Una ronda de otra cuenta (o una llamada sin ronda) arranca con sonido y olvida lo anterior.
 */
export interface RoundMuteMemory {
  /** Cuenta de la ronda en la que se cortó silenciado, o null. */
  round: string | null;
}

export const EMPTY_ROUND_MUTE: RoundMuteMemory = { round: null };

/** Se cortó la llamada: qué recordar. */
export function onCallEnd(muted: boolean, round: string | null): RoundMuteMemory {
  return { round: muted && round ? round : null };
}

/** Empieza una llamada: ¿hay que silenciarla? Devuelve también la memoria que queda. */
export function onCallStart(memory: RoundMuteMemory, round: string | null): { mute: boolean; memory: RoundMuteMemory } {
  const mute = memory.round !== null && memory.round === round;
  return { mute, memory: mute ? memory : EMPTY_ROUND_MUTE };
}
