/**
 * Medidor de la llamada para el avance automático de la ronda (mundo de la página, world: MAIN).
 *
 * Mira el audio remoto de la llamada que está sonando y lo reduce a un veredicto («sigue sonando», «ocupado», «número
 * inexistente», «persona», «contestador») con la lógica de shared/auto-round.ts. Cada 50 ms toma 1024 muestras con un
 * AnalyserNode que NO está conectado a la salida: no se oye distinto ni se duplica nada, y el audio nunca sale de acá.
 * Lo único que cruza al otro mundo son etiquetas y tiempos.
 *
 * Solo vive durante una llamada: se arma al llegar la pista remota (rtc-fix.ts), se apaga al terminar la pista, con
 * `stop()` o a los 90 s, y cierra su AudioContext. En reposo no existe.
 */
import { fault } from '../shared/fault';
import { type MeterState, classifyFrame, newMeter, push, verdictOf } from '../shared/auto-round';
import { IDLE_VOICE, type VoiceReading } from '../shared/voice';
import { micTracks } from './mic';
import { setRemoteTrackHandler } from './rtc-fix';

const INTERVAL_MS = 50;
const FFT = 1024;
const MAX_MS = 90_000;
/** Energía del micrófono por encima de la cual estás hablando (más alto que el de la voz remota: el eco y el ruido no cuentan). */
const OPERATOR_RMS = 0.02;
/** Cuadros seguidos hablando para decir «habló el operador» (≈ 150 ms). */
const OPERATOR_FRAMES = 3;

export type { VoiceReading } from '../shared/voice';

interface Session {
  ctx: AudioContext;
  timer: ReturnType<typeof setInterval>;
  startedAt: number;
  /** Date.now() al arrancar: se compara con la hora de armado del piloto (los dos mundos comparten el reloj de pared). */
  since: number;
  meter: MeterState;
  operatorSpoke: boolean;
  micMeasured: boolean;
}
let session: Session | null = null;

/** Última lectura antes de apagar (para que el piloto vea el veredicto final de una llamada que recién terminó). */
let last: VoiceReading = IDLE_VOICE;

export function stopVoice(): void {
  if (!session) return;
  last = { ...readVoice(), active: false };
  clearInterval(session.timer);
  void session.ctx.close().catch(() => {});
  session = null;
}

/**
 * Arranca una llamada nueva de la ronda: todo lo medido ANTES de `since` es de otra llamada y se tira (sin esto, la llamada
 * siguiente heredaba «hablaste vos» de la anterior y el piloto se apartaba al segundo; visto 14 veces en 40 llamadas).
 * Lo que empezó después (el audio de esta llamada ya llegó) se conserva.
 */
export function resetVoice(since: number): void {
  if (session && session.since < since) stopVoice();
  if (last.since < since) last = IDLE_VOICE;
}

export function readVoice(): VoiceReading {
  if (!session) return { ...last, active: false };
  const now = performance.now();
  const m = session.meter;
  return {
    active: true,
    verdict: verdictOf(m, now, session.operatorSpoke),
    operatorSpoke: session.operatorSpoke,
    maxBurstMs: Math.round(m.maxBurstMs),
    voicedMs: Math.round(m.voicedMs),
    energyMs: Math.round(m.energyMs),
    running: session.ctx.state === 'running',
    toneHz: m.toneHz,
    cycles: m.cycles.length,
    sitSeen: m.sitStep > 0,
    ms: Math.round(now - session.startedAt),
    since: session.since,
    micMeasured: session.micMeasured,
  };
}

function start(remote: MediaStreamTrack): void {
  stopVoice();
  last = IDLE_VOICE;
  let ctx: AudioContext;
  try {
    ctx = new AudioContext();
  } catch (error) {
    fault('voice', error); // sin medidor: la ronda automática decide por el registro y el tiempo límite
    return;
  }
  if (ctx.state === 'suspended') void ctx.resume().catch(() => {});

  const analyser = (track: MediaStreamTrack): { read: (buf: Float32Array<ArrayBuffer>) => void } => {
    const node = ctx.createAnalyser();
    node.fftSize = FFT;
    ctx.createMediaStreamSource(new MediaStream([track])).connect(node); // sin conectar a destination
    return { read: (buf) => node.getFloatTimeDomainData(buf) };
  };
  const far = analyser(remote);
  const mic = micTracks()[0];
  const near = mic ? analyser(mic) : null;
  const buf = new Float32Array(new ArrayBuffer(FFT * 4));
  const nearBuf = new Float32Array(new ArrayBuffer(FFT * 4));
  let talking = 0;

  const startedAt = performance.now();
  const timer = setInterval(() => {
    const s = session;
    if (!s) return;
    const t = performance.now();
    if (remote.readyState === 'ended' || t - startedAt > MAX_MS) return stopVoice();
    // Un AudioContext suspendido (el navegador todavía no dejó sonar el audio) da ceros: no se mide, para que no parezca línea muerta
    if (ctx.state !== 'running') {
      void ctx.resume().catch(() => {});
      return;
    }
    far.read(buf);
    s.meter = push(s.meter, classifyFrame(buf, ctx.sampleRate), t);
    if (near) {
      near.read(nearBuf);
      let sum = 0;
      for (let i = 0; i < nearBuf.length; i++) sum += nearBuf[i]! ** 2;
      talking = Math.sqrt(sum / nearBuf.length) >= OPERATOR_RMS ? talking + 1 : 0;
      if (talking >= OPERATOR_FRAMES) s.operatorSpoke = true;
    }
  }, INTERVAL_MS);
  session = { ctx, timer, startedAt, since: Date.now(), meter: newMeter(), operatorSpoke: false, micMeasured: near !== null };
}

declare global {
  interface Window {
    __gvVoiceMeter?: boolean;
  }
}

export function installVoiceMeter(): void {
  if (window.__gvVoiceMeter) return;
  window.__gvVoiceMeter = true;
  setRemoteTrackHandler(start);
}
