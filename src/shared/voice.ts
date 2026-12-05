/** Lectura del medidor de la llamada (voice-meter.ts, mundo MAIN) tal como cruza al piloto: solo etiquetas y tiempos. */
import type { Verdict } from './auto-round';

export interface VoiceReading {
  /** Hay una llamada que se está midiendo. */
  active: boolean;
  verdict: Verdict;
  operatorSpoke: boolean;
  /** Para afinar los umbrales (sin audio ni números): ráfaga más larga, voz total, tono que se oyó y ciclos de tono. */
  maxBurstMs: number;
  voicedMs: number;
  /** Cuánto tiempo hubo algo de energía en la línea (0 con silencio total) y si el AudioContext está corriendo. */
  energyMs: number;
  running: boolean;
  toneHz: number;
  cycles: number;
  sitSeen: boolean;
  ms: number;
  /** Hora (Date.now) en que llegó el audio de esta llamada; 0 sin llamada. El piloto descarta lo anterior a su armado. */
  since: number;
  /** Se pudo medir el micrófono (si no, `operatorSpoke` nunca se enciende y no hay que fiarse de él). */
  micMeasured: boolean;
}

export const IDLE_VOICE: VoiceReading = {
  active: false,
  verdict: 'unknown',
  operatorSpoke: false,
  maxBurstMs: 0,
  voicedMs: 0,
  energyMs: 0,
  running: false,
  toneHz: 0,
  cycles: 0,
  sitSeen: false,
  ms: 0,
  since: 0,
  micMeasured: false,
};
