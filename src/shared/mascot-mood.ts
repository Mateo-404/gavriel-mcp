/**
 * La mascota: qué hace en cada momento. Lógica pura (el dibujo y las animaciones son los SVG de static/mascot y los
 * muestra content/mascot.ts).
 *
 * Tiene dos capas:
 *  - Una **rutina propia**, independiente de vos (como el lofi de Claude): cada tanto cambia de actividad, con una
 *    elegida al azar entre tomar café, leer, programar, pensar, meditar, dormir…
 *  - **Reacciones** a lo que pasa en Gavriel (llamada, evento nuevo, intervención cerrada, música), que pasan por encima
 *    de la rutina mientras duran.
 */

export type Reaction = 'ring' | 'alert' | 'happy' | 'call' | 'music';
export type Activity = 'idle' | 'coffee' | 'reading' | 'coding' | 'thinking' | 'meditating' | 'sleep';
export type Mood = Reaction | Activity;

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
}

/** Prioridad: lo urgente primero (llamada, evento), después lo festivo; sin nada de eso, sigue su rutina. */
export function moodOf(s: Sense, activity: Activity): Mood {
  if (s.ringing) return 'ring';
  if (s.alerting) return 'alert';
  if (s.cheering) return 'happy';
  if (s.calling) return 'call';
  if (s.music) return 'music';
  return activity;
}

/** Actividades de la rutina y su peso (cuánto se repiten). */
export const ACTIVITIES: readonly { id: Activity; weight: number }[] = [
  { id: 'idle', weight: 3 },
  { id: 'coffee', weight: 2 },
  { id: 'reading', weight: 2 },
  { id: 'coding', weight: 2 },
  { id: 'thinking', weight: 1 },
  { id: 'meditating', weight: 1 },
  { id: 'sleep', weight: 1 },
];

const clamp01 = (n: number): number => Math.min(0.999999, Math.max(0, Number.isFinite(n) ? n : 0));

/** Próxima actividad al azar (`rand` entre 0 y 1), nunca la misma que la anterior. */
export function nextActivity(previous: Activity, rand: number): Activity {
  const pool = ACTIVITIES.filter((a) => a.id !== previous);
  const total = pool.reduce((sum, a) => sum + a.weight, 0);
  let point = clamp01(rand) * total;
  for (const a of pool) {
    point -= a.weight;
    if (point < 0) return a.id;
  }
  return pool[pool.length - 1]!.id;
}

/** Cuánto dura una actividad: entre 45 s y 2 min. */
export const activityDuration = (rand: number): number => 45_000 + Math.round(clamp01(rand) * 75_000);
