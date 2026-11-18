/**
 * El «cerebro» de la mascota (lógica pura; el escenario y el movimiento están en content/mascot.ts).
 *
 * Vive en la franja libre del centro de la barra de arriba y tiene dos capas:
 *  - **Rutina propia**, independiente de vos (como el lofi de Claude): camina hasta otro lugar de la franja y se pone a
 *    hacer algo (café, leer, programar, pensar, meditar, dormir…), o solo pasea; de madrugada duerme y toma más café.
 *  - **Reacciones** a Gavriel, que interrumpen la rutina: corre hacia la campana cuando entra un evento, va al centro con
 *    una llamada entrante, atiende el teléfono en una llamada, festeja cuando cerrás una intervención y se acerca al
 *    reproductor a bailar cuando suena música.
 */

export type Reaction = 'ring' | 'alert' | 'happy' | 'call' | 'music';
export type Activity = 'idle' | 'coffee' | 'reading' | 'coding' | 'thinking' | 'meditating' | 'sleep' | 'yawn' | 'peek';
export type Mood = Reaction | Activity;
/** Salidas: cosas que hace en un lugar del bosque (pescar, fogata) o con un vehículo (bici, avioneta). */
export type Trip = 'bike' | 'plane' | 'fish' | 'campfire';
/** Todo lo que se puede dibujar: ánimos, salidas, caminar, saludar, bailar y la caricia. */
export type Pose = Mood | Trip | 'walk' | 'wave' | 'dance' | 'pet';

/** De noche: de las 20 a las 6. */
export const isNight = (hour: number): boolean => hour >= 20 || hour < 6;

/** Salidas y su peso de día y de noche (de noche no se vuela ni se anda en bici; se prende la fogata). */
export const TRIPS: readonly { id: Trip; day: number; night: number }[] = [
  { id: 'bike', day: 3, night: 0 },
  { id: 'plane', day: 2, night: 0 },
  { id: 'fish', day: 3, night: 1 },
  { id: 'campfire', day: 1, night: 4 },
];
/** Probabilidad de salir de excursión en vez de hacer una actividad ahí. */
export const TRIP_CHANCE = 0.4;

/** Próxima salida al azar según la hora, distinta de la anterior. */
export function pickTrip(previous: Trip | null, rand: number, hour = 12): Trip {
  const night = isNight(hour);
  const pool = TRIPS.filter((t) => t.id !== previous && (night ? t.night : t.day) > 0);
  const weight = (t: (typeof TRIPS)[number]): number => (night ? t.night : t.day);
  let point = clamp01(rand) * pool.reduce((sum, t) => sum + weight(t), 0);
  for (const t of pool) {
    point -= weight(t);
    if (point < 0) return t.id;
  }
  return pool[pool.length - 1]!.id;
}

/** Lugares fijos del bosque (0 a 1 de la franja) y dónde arrancan estacionados la bici y la avioneta. */
export const PLACES = { pond: 0.3, fire: 0.58, bike: 0.06, plane: 0.8 } as const;

export interface Sense {
  /** Hay una llamada entrante sin atender. */
  ringing: boolean;
  /** Hay una llamada en curso. */
  calling: boolean;
  /** Suena música en Spotify / YouTube Music. */
  music: boolean;
  /** Se festeja algo (cerraste una intervención). */
  cheering: boolean;
  /** Entró un evento nuevo. */
  alerting: boolean;
}

/** Reacción que manda ahora (lo urgente primero), o null si sigue con su rutina. */
export function reactionOf(s: Sense): Reaction | null {
  if (s.ringing) return 'ring';
  if (s.alerting) return 'alert';
  if (s.cheering) return 'happy';
  if (s.calling) return 'call';
  if (s.music) return 'music';
  return null;
}

/** Ánimo visible: la reacción, o la actividad de la rutina. */
export const moodOf = (s: Sense, activity: Activity): Mood => reactionOf(s) ?? activity;

/** A dónde va en cada reacción (0 = izquierda de la franja, 1 = derecha, cerca de la campana y el reproductor). */
export const REACTION_SPOT: Readonly<Partial<Record<Reaction, number>>> = { alert: 1, ring: 0.5, music: 0.92 };
/** Reacciones a las que llega corriendo. */
export const RUNS_TO: ReadonlySet<Reaction> = new Set<Reaction>(['alert', 'ring']);

/** Actividades de la rutina: peso de día y de madrugada (0 a 6 h), y si son un gesto corto. */
export const ACTIVITIES: readonly { id: Activity; day: number; night: number; short?: true }[] = [
  { id: 'idle', day: 3, night: 1 },
  { id: 'coffee', day: 2, night: 3 },
  { id: 'reading', day: 2, night: 1 },
  { id: 'coding', day: 3, night: 1 },
  { id: 'thinking', day: 2, night: 1 },
  { id: 'meditating', day: 1, night: 1 },
  { id: 'sleep', day: 1, night: 4 },
  { id: 'yawn', day: 1, night: 2, short: true },
  { id: 'peek', day: 1, night: 0, short: true },
];

function clamp01(n: number): number {
  return Math.min(0.999999, Math.max(0, Number.isFinite(n) ? n : 0));
}

/** Próxima actividad al azar (`rand` entre 0 y 1) según la hora, nunca la misma que la anterior. */
export function nextActivity(previous: Activity, rand: number, hour = 12): Activity {
  const pool = ACTIVITIES.filter((a) => a.id !== previous && (isNight(hour) ? a.night : a.day) > 0);
  const weight = (a: (typeof ACTIVITIES)[number]): number => (isNight(hour) ? a.night : a.day);
  let point = clamp01(rand) * pool.reduce((sum, a) => sum + weight(a), 0);
  for (const a of pool) {
    point -= weight(a);
    if (point < 0) return a.id;
  }
  return pool[pool.length - 1]!.id;
}

/** Cuánto dura una actividad: los gestos cortos 4 a 7 s; el resto 18 a 50 s. */
export function activityDuration(activity: Activity, rand: number): number {
  const short = ACTIVITIES.find((a) => a.id === activity)?.short;
  return short ? 4_000 + Math.round(clamp01(rand) * 3_000) : 18_000 + Math.round(clamp01(rand) * 32_000);
}

/** Próximo lugar de la franja (0 a 1), siempre a una distancia que se note. */
export function nextSpot(current: number, rand: number): number {
  const spot = 0.05 + clamp01(rand) * 0.9;
  return Math.abs(spot - current) >= 0.18 ? spot : spot > 0.5 ? spot - 0.4 : spot + 0.4;
}

/** Cuánto tarda en recorrer `px`: paseo tranquilo a 34 px/s o corriendo a 160 px/s. */
export const walkMs = (px: number, run = false): number => Math.max(300, Math.round((Math.abs(px) / (run ? 160 : 34)) * 1000));

/** Probabilidad de solo pasear (caminar y quedarse un ratito) en vez de ponerse a hacer algo. */
export const WANDER_CHANCE = 0.35;
