/**
 * La mascota: qué ánimo tiene según lo que pasa. Lógica pura (el dibujo y las animaciones son los SVG de static/mascot
 * y los elige content/mascot.ts).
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

export const SLEEP_AFTER_MS = 120_000;
