/**
 * «Vigía», la mascota de la extensión: qué ánimo tiene según lo que pasa. Lógica pura (el dibujo y las animaciones
 * están en content/mascot.ts y en el CSS).
 */

export type Mood = 'ring' | 'alert' | 'happy' | 'call' | 'music' | 'sleep' | 'idle';

export interface Sense {
  /** Hay una llamada entrante sin atender. */
  ringing: boolean;
  /** Hay una llamada en curso. */
  calling: boolean;
  /** Suena música en Spotify / YouTube Music. */
  music: boolean;
  /** Se celebra algo (cerraste una intervención, le hiciste una caricia). */
  cheering: boolean;
  /** Entró un evento nuevo. */
  alerting: boolean;
  /** Hace rato que no tocás nada. */
  sleepy: boolean;
}

/** Prioridad: lo urgente primero (llamada, evento), después lo festivo y por último lo tranquilo. */
export function moodOf(s: Sense): Mood {
  if (s.ringing) return 'ring';
  if (s.alerting) return 'alert';
  if (s.cheering) return 'happy';
  if (s.calling) return 'call';
  if (s.music) return 'music';
  if (s.sleepy) return 'sleep';
  return 'idle';
}

/** Frases del globito (se elige una al azar al entrar en cada ánimo). */
export const QUIPS: Readonly<Record<Mood, readonly string[]>> = {
  ring: ['¡Llamada entrante!', '¡Atendé, atendé!'],
  alert: ['¡Evento nuevo!', 'Ojo, entró algo…'],
  happy: ['¡Bien hecho!', '¡Una menos!', '¡Así se hace!', '¡Eso!'],
  call: ['Te acompaño en la llamada', 'Todo bajo control'],
  music: ['¡Qué buen tema!', '♪ ♪ ♪', 'Esta me gusta'],
  sleep: ['zzz…'],
  idle: [],
};

export const PET_QUIPS: readonly string[] = ['¡Hola!', 'Acá estoy', 'Me hacés cosquillas', 'Guardia lista', '¿Un cafecito?', 'Vigilando…'];
export const WAKE_QUIP = '¡Buen día!';

export const QUIRKS = ['look-left', 'look-right', 'hop', 'wave', 'stretch'] as const;
export type Quirk = (typeof QUIRKS)[number];

/** Gesto tranquilo al azar (`rand` entre 0 y 1). */
export const pickQuirk = (rand: number): Quirk => QUIRKS[Math.min(QUIRKS.length - 1, Math.max(0, Math.floor(rand * QUIRKS.length)))]!;

/** Cuánto falta para el próximo gesto: entre 12 y 30 segundos. */
export const nextQuirkDelay = (rand: number): number => 12_000 + Math.round(Math.min(1, Math.max(0, rand)) * 18_000);

export const SLEEP_AFTER_MS = 120_000;
