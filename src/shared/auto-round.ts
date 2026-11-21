/**
 * Avance automático de la ronda de llamadas. Lógica pura (sin DOM ni audio real): se prueba con señales sintéticas.
 *
 * Qué resuelve: la ronda a mano corta y pasa al próximo con Alt+Enter. Acá se decide, mirando la llamada, cuándo eso lo
 * podría hacer solo: si no conectó (ocupado, rechazada, número inexistente), si saltó un contestador o si sonó 35 s sin
 * que nadie atienda. Si habló una persona (o hablaste vos), no se toca nada.
 *
 * Cómo se sabe qué pasa (medido en la central real, troncal FXO):
 *  - «Llamada confirmada» llega a los ~3,4 s con el teléfono todavía sonando: NO quiere decir que atendió alguien.
 *  - Por eso se mira el audio: los tonos de la red (Argentina, UIT-T E.180: 425 Hz; llamada 1 s sí / 4 s no, ocupado
 *    0,3 s / 0,2 s, congestión 0,3 s / 0,4 s) dicen «sigue sonando», «ocupado» o «número inexistente» (SIT: 3 tonos), y
 *    la voz distingue a una persona (saludo corto y silencio) de una grabación (voz de corrido), como hacen Asterisk AMD
 *    (`greeting`, `afterGreetingSilence`) y Twilio AMD (`SpeechThreshold`, `SpeechEndThreshold`, `SilenceTimeout`).
 *  - Cortarle a una persona es peor que esperar unos segundos de más: los umbrales son conservadores.
 */

// ---------------------------------------------------------------------------------------------------------------------
// Constantes (las de tiempo vienen de la App operador y de AMD de Asterisk y Twilio; ver el plan)
// ---------------------------------------------------------------------------------------------------------------------

/** Sin que hable nadie desde que se marcó: se corta y se sigue (por defecto; se elige en Opciones entre 35 y 120 s). */
export const RING_TIMEOUT_MS = 60_000;
/** Tiempos entre los que se puede elegir (segundos). */
export const RING_TIMEOUT_CHOICES = [35, 45, 60, 90, 120] as const;
/** Línea muerta: la central atendió pero no llegó ni un tono ni ruido en este tiempo (AMD: initialSilence 2,5 s; Twilio: SilenceTimeout 5 s). */
export const DEAD_AIR_MS = 8000;
/** Energía mínima que cuenta como «hay algo en la línea» (ruido, un tono, voz). */
export const LINE_ENERGY = 0.004;
/** Cortaron del otro lado antes de esto sin que hables vos: no fue una conversación. */
export const MIN_TALK_REMOTE_MS = 30_000;
/** Energía (RMS) por encima de la cual hay voz; por debajo es silencio o ruido de línea. */
export const VOICE_RMS = 0.015;
/** Una pausa menor no corta la ráfaga de voz (los mensajes grabados respiran entre frases). */
export const BURST_GAP_MS = 1000;
/** Saludo de una persona («¿hola?», «sí, ¿quién habla?»): hasta esto, y después espera en silencio. */
export const GREETING_MAX_MS = 2500;
/** Silencio después del saludo que confirma a una persona (AMD: afterGreetingSilence; Twilio: SpeechEndThreshold 1200). */
export const AFTER_GREETING_MS = 1000;
/** Voz de corrido más larga que esto sin que hables vos: grabación (Twilio usa 2400; acá más conservador). */
export const MACHINE_BURST_MS = 4000;
/** Respaldo: voz acumulada de este tamaño en total sin saludo corto → grabación. */
export const MACHINE_TOTAL_MS = 6000;
/** Tonos de la red candidatos (Argentina 425 Hz; el resto cubre centrales que generan el tono ellas mismas). */
export const NET_TONES = [350, 400, 425, 440, 450, 480] as const;
/** Cuánto de la energía tiene que estar en la frecuencia para decir «es un tono» (1 = seno puro). */
export const TONE_RATIO = 0.6;
/** Tonos especiales de información (SIT, «número inexistente o fuera de servicio»): tres tonos seguidos. */
export const SIT_TONES = [913, 1370, 1776] as const;

// ---------------------------------------------------------------------------------------------------------------------
// Audio: de muestras a un cuadro
// ---------------------------------------------------------------------------------------------------------------------

/** Amplitud estimada de `freq` en las muestras (filtro de Goertzel); un seno de amplitud A da ≈ A. */
export function goertzel(samples: ArrayLike<number>, freq: number, rate: number): number {
  const n = samples.length;
  if (n === 0 || rate <= 0) return 0;
  const w = (2 * Math.PI * freq) / rate;
  const coeff = 2 * Math.cos(w);
  let s1 = 0;
  let s2 = 0;
  for (let i = 0; i < n; i++) {
    const s = (samples[i] ?? 0) + coeff * s1 - s2;
    s2 = s1;
    s1 = s;
  }
  const power = s1 * s1 + s2 * s2 - coeff * s1 * s2;
  return (2 * Math.sqrt(Math.max(0, power))) / n;
}

export const rmsOf = (samples: ArrayLike<number>): number => {
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += (samples[i] ?? 0) ** 2;
  return samples.length ? Math.sqrt(sum / samples.length) : 0;
};

export interface Frame {
  rms: number;
  /** Frecuencia del tono de la red que suena (Hz), o 0. */
  tone: number;
  /** Cuál de los tres tonos SIT suena (1, 2 o 3), o 0. */
  sit: 0 | 1 | 2 | 3;
  /** Hay voz (energía suficiente y no es un tono). */
  voice: boolean;
}

/** Clasifica un bloque de audio remoto: tono de la red, tono SIT, voz o silencio. */
export function classifyFrame(samples: ArrayLike<number>, rate: number): Frame {
  const rms = rmsOf(samples);
  if (rms < LINE_ENERGY) return { rms, tone: 0, sit: 0, voice: false };
  const pure = rms * Math.SQRT2; // amplitud de un seno puro con esa energía
  let tone = 0;
  let best = 0;
  for (const f of NET_TONES) {
    const ratio = goertzel(samples, f, rate) / pure;
    if (ratio > best) {
      best = ratio;
      tone = f;
    }
  }
  if (best < TONE_RATIO) tone = 0;
  let sit: Frame['sit'] = 0;
  SIT_TONES.forEach((f, i) => {
    if (goertzel(samples, f, rate) / pure >= TONE_RATIO) sit = (i + 1) as 1 | 2 | 3;
  });
  return { rms, tone, sit, voice: rms >= VOICE_RMS && tone === 0 && sit === 0 };
}

// ---------------------------------------------------------------------------------------------------------------------
// Medidor: de cuadros a un veredicto sobre la llamada (tonos y voz a lo largo del tiempo)
// ---------------------------------------------------------------------------------------------------------------------

export type Verdict = 'unknown' | 'ringing' | 'busy' | 'sit' | 'human' | 'machine' | 'dead';

export interface MeterState {
  /** Tono de la red: encendido ahora, desde cuándo, y duración de los últimos tramos (encendido, apagado). */
  toneOn: boolean;
  toneSince: number;
  toneHz: number;
  offSince: number;
  /** Ciclos de tono completos (encendido seguido de apagado) más recientes. */
  cycles: { on: number; off: number }[];
  ringSeen: boolean;
  /** SIT: cuántos tonos seguidos van (1→2→3) y cuándo salió el último. */
  sitStep: 0 | 1 | 2 | 3;
  sitAt: number;
  sitDone: boolean;
  /** Voz: ráfaga actual, la más larga, voz total y última vez que hubo voz. */
  burstStart: number | null;
  burstMs: number;
  maxBurstMs: number;
  voicedMs: number;
  lastVoice: number | null;
  lastT: number | null;
  /** Primera voz después de que dejó de sonar el tono de llamada (o desde el comienzo si nunca hubo). */
  humanSeen: boolean;
  /** Primer cuadro recibido y cuánto tiempo hubo algo de energía en la línea (silencio total = línea muerta). */
  firstT: number;
  energyMs: number;
}

export const newMeter = (): MeterState => ({
  toneOn: false,
  toneSince: 0,
  toneHz: 0,
  offSince: 0,
  cycles: [],
  ringSeen: false,
  sitStep: 0,
  sitAt: 0,
  sitDone: false,
  burstStart: null,
  burstMs: 0,
  maxBurstMs: 0,
  voicedMs: 0,
  lastVoice: null,
  lastT: null,
  humanSeen: false,
  firstT: 0,
  energyMs: 0,
});

/** ¿Es una cadencia rápida de ocupado o congestión? (encendido 0,15 a 0,5 s; apagado 0,1 a 0,6 s) */
const FAST = (c: { on: number; off: number }): boolean => c.on >= 150 && c.on <= 550 && c.off >= 100 && c.off <= 650;
/** ¿Es el tono de llamada? (encendido de 0,6 a 1,6 s) */
const RING = (on: number): boolean => on >= 600 && on <= 1600;

/** Incorpora un cuadro. `t` en ms. No muta el estado anterior. */
export function push(m: MeterState, f: Frame, t: number): MeterState {
  const n: MeterState = { ...m, cycles: m.cycles };
  const dt = m.lastT == null ? 0 : Math.max(0, t - m.lastT);
  n.lastT = t;
  if (m.firstT === 0) n.firstT = t;
  if (f.rms >= LINE_ENERGY) n.energyMs = m.energyMs + dt;

  // --- tono de la red ---
  const toneNow = f.tone > 0;
  if (toneNow && !m.toneOn) {
    n.toneOn = true;
    n.toneSince = t;
    n.toneHz = f.tone;
  } else if (!toneNow && m.toneOn) {
    n.toneOn = false;
    n.offSince = t;
    const on = t - m.toneSince;
    if (RING(on)) n.ringSeen = true;
    n.cycles = [...m.cycles, { on, off: 0 }].slice(-6);
  } else if (toneNow && m.toneOn && RING(t - m.toneSince)) {
    n.ringSeen = true; // todavía suena y ya duró lo de una llamada
  }
  if (toneNow && !m.toneOn && m.cycles.length > 0) {
    const last = m.cycles[m.cycles.length - 1]!;
    if (last.off === 0) {
      const cycles = m.cycles.slice();
      cycles[cycles.length - 1] = { on: last.on, off: t - m.offSince };
      n.cycles = cycles;
    }
  }

  // --- tonos SIT: 913 → 1370 → 1776 uno tras otro (cada uno 0,27 a 0,4 s) ---
  if (f.sit > 0 && !m.sitDone) {
    const expected = (m.sitStep + 1) as 1 | 2 | 3;
    if (f.sit === expected && t - m.sitAt < 1500) {
      n.sitStep = expected;
      n.sitAt = t;
      if (expected === 3) n.sitDone = true;
    } else if (f.sit === 1) {
      n.sitStep = 1;
      n.sitAt = t;
    }
  }

  // --- voz ---
  if (f.voice) {
    if (m.burstStart == null || (m.lastVoice != null && t - m.lastVoice > BURST_GAP_MS)) {
      n.burstStart = t;
      n.humanSeen = m.humanSeen;
    }
    n.lastVoice = t;
    n.voicedMs = m.voicedMs + dt;
  }
  const lastVoice = n.lastVoice;
  n.burstMs = n.burstStart != null && lastVoice != null && t - lastVoice <= BURST_GAP_MS ? lastVoice - n.burstStart : 0;
  n.maxBurstMs = Math.max(m.maxBurstMs, n.burstMs);
  return n;
}

/** El veredicto a este instante. `operatorSpoke`: hablaste vos (siempre gana: es una persona). */
export function verdictOf(m: MeterState, t: number, operatorSpoke = false): Verdict {
  if (operatorSpoke) return 'human';
  if (m.sitDone) return 'sit';
  const recent = m.cycles.filter((c) => c.off > 0).slice(-3); // solo ciclos completos (el último puede estar a medias)
  if (recent.length >= 2 && recent.every(FAST)) return 'busy';
  // Línea muerta: la central atendió pero no llegó nada (ni tono, ni ruido, ni voz) en DEAD_AIR_MS. Solo con silencio TOTAL:
  // si hay algo de energía que no se reconoce (un tono raro), no se corta por esto
  if (m.firstT > 0 && m.energyMs === 0 && t - m.firstT >= DEAD_AIR_MS) return 'dead';
  // Mientras el tono de llamada siga con su cadencia, sigue sonando (aunque la central diga «confirmada»)
  const ringingNow = m.ringSeen && (m.toneOn || m.offSince === 0 || t - m.offSince < 5500) && m.maxBurstMs < GREETING_MAX_MS && m.voicedMs === 0;
  if (ringingNow) return 'ringing';
  // Voz
  if (m.maxBurstMs >= MACHINE_BURST_MS || m.voicedMs >= MACHINE_TOTAL_MS) return 'machine';
  const silentFor = m.lastVoice == null ? 0 : t - m.lastVoice;
  if (m.maxBurstMs > 0 && m.maxBurstMs <= GREETING_MAX_MS && silentFor >= AFTER_GREETING_MS) return 'human';
  return m.ringSeen ? 'ringing' : 'unknown';
}

// ---------------------------------------------------------------------------------------------------------------------
// El registro (logs) del softphone de Gavriel
// ---------------------------------------------------------------------------------------------------------------------

export type LineKind = 'dial' | 'confirmed' | 'failed' | 'ended' | 'cut' | 'other';
export interface ParsedLine {
  kind: LineKind;
  cause: string;
}

/** «[07:35:47] Llamada fallida: Busy» → { kind: 'failed', cause: 'Busy' }. Los números nunca llegan hasta acá. */
export function parseLogLine(line: string): ParsedLine {
  const text = String(line).replace(/^\[[^\]]*\]\s*/, '').trim();
  const cause = /:\s*(.*)$/.exec(text)?.[1]?.trim() ?? '';
  if (/^Llamando\b/i.test(text)) return { kind: 'dial', cause: '' };
  if (/^Llamada confirmada/i.test(text)) return { kind: 'confirmed', cause: '' };
  if (/^Llamada fallida/i.test(text)) return { kind: 'failed', cause };
  if (/^Llamada terminada/i.test(text)) return { kind: 'ended', cause };
  if (/^Llamada cortada por usuario/i.test(text)) return { kind: 'cut', cause: '' };
  return { kind: 'other', cause: '' };
}

const DAY_MS = 86_400_000;

/**
 * ¿La línea «Llamando» del registro es de una llamada anterior a la que se acaba de armar? Justo al marcar, el registro
 * todavía puede mostrar la llamada de antes; sus líneas («fallida», «terminada») no valen para la nueva. Se compara la hora
 * del registro (`[HH:MM:SS]`) con la del armado, con 3 s de tolerancia. Sin hora legible no se puede saber: no es vieja.
 */
export function isStaleCall(firstLine: string, armedAt: Date): boolean {
  const m = /^\[(\d{1,2}):(\d{2}):(\d{2})\]/.exec(firstLine);
  if (!m) return false;
  const lineMs = ((Number(m[1]) * 60 + Number(m[2])) * 60 + Number(m[3])) * 1000;
  const armedMs = ((armedAt.getHours() * 60 + armedAt.getMinutes()) * 60 + armedAt.getSeconds()) * 1000;
  const diff = (armedMs - lineMs + DAY_MS) % DAY_MS;
  return diff > 3000 && diff < DAY_MS - 60_000;
}

// ---------------------------------------------------------------------------------------------------------------------
// La decisión
// ---------------------------------------------------------------------------------------------------------------------

export type Action = 'wait' | 'hangup' | 'next' | 'stay' | 'none';
export interface Decision {
  action: Action;
  /** Motivo corto para mostrar («Ocupado», «Contestador»…). */
  reason: string;
}

export interface CallView {
  /** Líneas del registro desde que se marcó, ya interpretadas. */
  lines: ParsedLine[];
  /** Ms desde que se marcó. */
  elapsedMs: number;
  /** Ms entre «confirmada» y el fin, si ya terminó. */
  talkedMs: number | null;
  verdict: Verdict;
  operatorSpoke: boolean;
  /** Cuánto esperar sonando antes de cortar (ms); por defecto RING_TIMEOUT_MS. */
  ringTimeoutMs?: number;
}

const FAIL_REASONS: [RegExp, string][] = [
  [/busy/i, 'Ocupado'],
  [/no answer|expires|request timeout|rtp timeout/i, 'No contesta'],
  [/rejected|redirected/i, 'Rechazada'],
  [/unavailable|not found|address incomplete/i, 'Número inexistente'],
];
export const failReason = (cause: string): string => FAIL_REASONS.find(([re]) => re.test(cause))?.[1] ?? 'La llamada falló';

const WAIT: Decision = { action: 'wait', reason: '' };

/**
 * Qué hacer con la llamada de la ronda ahora mismo. Se llama una y otra vez mientras dura; el piloto exige que la misma
 * decisión salga dos veces seguidas antes de actuar.
 */
export function decide(v: CallView): Decision {
  const has = (kind: LineKind): ParsedLine | undefined => v.lines.find((l) => l.kind === kind);
  // Habló una persona (o hablaste vos): conversación. No se toca nada.
  if (v.operatorSpoke || v.verdict === 'human') return { action: 'stay', reason: 'Atendió una persona' };
  // Cortó el operador (o la cortamos): él decide, o ya está decidido
  if (has('cut')) return { action: 'none', reason: 'Cortaste vos' };
  const failed = has('failed');
  if (failed) return /cancel/i.test(failed.cause) ? { action: 'none', reason: 'Cancelada' } : { action: 'next', reason: failReason(failed.cause) };
  const ended = has('ended');
  if (ended) {
    // Terminó sin que se cortara desde acá: cortaron del otro lado
    return v.talkedMs != null && v.talkedMs < MIN_TALK_REMOTE_MS ? { action: 'next', reason: 'Cortaron sin hablar' } : { action: 'stay', reason: 'La llamada terminó' };
  }
  if (v.verdict === 'busy') return { action: 'hangup', reason: 'Ocupado' };
  if (v.verdict === 'sit') return { action: 'hangup', reason: 'Número inexistente' };
  if (v.verdict === 'dead') return { action: 'hangup', reason: 'Sin timbrado' };
  if (v.verdict === 'machine') return { action: 'hangup', reason: 'Contestador' };
  const limit = v.ringTimeoutMs ?? RING_TIMEOUT_MS;
  if (v.elapsedMs >= limit) return { action: 'hangup', reason: `Sonó ${Math.round(limit / 1000)} s sin respuesta` };
  return WAIT;
}

/** Una llamada de la ronda ya terminada, para el registro de Opciones (sin teléfonos ni nombres). */
export interface RoundLogEntry {
  /** Hora local (HH:MM:SS) en que terminó de mirarse. */
  at: string;
  mode: 'test' | 'live';
  /** Qué decidió el avance automático («none» si no decidió nada). */
  action: Action;
  reason: string;
  /** Ms desde que se marcó hasta que decidió, o null. */
  decisionAtMs: number | null;
  /** Cómo terminó la llamada: la cortaste vos, terminó sola, falló, o seguía abierta al dejar de mirar. */
  endedBy: 'cut' | 'ended' | 'failed' | 'open';
  cause: string;
  elapsedMs: number;
  talkedMs: number | null;
  operatorSpoke: boolean;
  verdict: Verdict;
  maxBurstMs: number;
  voicedMs: number;
  energyMs: number;
  toneHz: number;
  cycles: number;
  sitSeen: boolean;
}

export type Judgement = { grade: 'ok' | 'dudoso' | 'error'; why: string };

/**
 * ¿Habría acertado? Se compara lo que decidió con cómo terminó la llamada de verdad (en modo prueba no actúa, así que se ve
 * qué habría pasado). Un corte a una conversación es el error grave; lo demás son dudas para mirar.
 */
export function judgeEntry(e: RoundLogEntry): Judgement {
  const cuts = e.action === 'hangup' || e.action === 'next';
  if (cuts && (e.operatorSpoke || (e.talkedMs ?? 0) >= MIN_TALK_REMOTE_MS)) return { grade: 'error', why: 'Habría cortado una conversación' };
  if (cuts) {
    if (e.endedBy === 'cut' && e.decisionAtMs != null && e.elapsedMs - e.decisionAtMs > 25_000) return { grade: 'dudoso', why: 'Dejaste seguir la llamada mucho después de que decidiera cortar' };
    return { grade: 'ok', why: 'Habría cortado bien' };
  }
  if (e.action === 'stay') return e.endedBy === 'cut' && !e.operatorSpoke && e.elapsedMs < 20_000 ? { grade: 'dudoso', why: 'Dijo que atendió una persona y la cortaste enseguida' } : { grade: 'ok', why: 'Dejó la llamada en paz' };
  if (e.endedBy === 'cut' && !e.operatorSpoke && e.elapsedMs >= 20_000) return { grade: 'dudoso', why: 'No decidió nada y la cortaste vos' };
  return { grade: 'ok', why: 'No tuvo nada que hacer' };
}

/** Texto de una decisión para el aviso en pantalla. */
export function describe(d: Decision, mode: 'test' | 'live'): string {
  if (d.action === 'stay') return `${d.reason}: la ronda espera`;
  if (d.action === 'hangup' || d.action === 'next') return mode === 'test' ? `Modo prueba: ${d.reason} → cortaría y llamaría al siguiente` : `${d.reason} → siguiente`;
  return d.reason;
}

/** Dónde se guarda el registro de llamadas del avance automático (chrome.storage.local) y cuántas se conservan. */
export const ROUND_LOG_KEY = 'autoRoundLog';
export const ROUND_LOG_MAX = 40;

/** Registro guardado, validado campo por campo (es de la propia extensión, pero se trata como dato). */
export function sanitizeLog(value: unknown): RoundLogEntry[] {
  if (!Array.isArray(value)) return [];
  const num = (n: unknown): number => (typeof n === 'number' && Number.isFinite(n) ? n : 0);
  const out: RoundLogEntry[] = [];
  for (const raw of value.slice(-ROUND_LOG_MAX)) {
    if (!raw || typeof raw !== 'object') continue;
    const e = raw as Record<string, unknown>;
    out.push({
      at: typeof e.at === 'string' ? e.at.slice(0, 8) : '',
      mode: e.mode === 'live' ? 'live' : 'test',
      action: (['wait', 'hangup', 'next', 'stay', 'none'] as const).find((a) => a === e.action) ?? 'none',
      reason: typeof e.reason === 'string' ? e.reason.slice(0, 60) : '',
      decisionAtMs: typeof e.decisionAtMs === 'number' ? e.decisionAtMs : null,
      endedBy: (['cut', 'ended', 'failed', 'open'] as const).find((a) => a === e.endedBy) ?? 'open',
      cause: typeof e.cause === 'string' ? e.cause.slice(0, 40) : '',
      elapsedMs: num(e.elapsedMs),
      talkedMs: typeof e.talkedMs === 'number' ? e.talkedMs : null,
      operatorSpoke: e.operatorSpoke === true,
      verdict: (['unknown', 'ringing', 'busy', 'sit', 'human', 'machine', 'dead'] as const).find((v) => v === e.verdict) ?? 'unknown',
      maxBurstMs: num(e.maxBurstMs),
      voicedMs: num(e.voicedMs),
      energyMs: num(e.energyMs),
      toneHz: num(e.toneHz),
      cycles: num(e.cycles),
      sitSeen: e.sitSeen === true,
    });
  }
  return out;
}
