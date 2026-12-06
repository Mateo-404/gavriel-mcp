/**
 * Piloto del avance automático de la ronda (mundo aislado). La lógica de decisión está en shared/auto-round.ts y el
 * audio lo mide voice-meter.ts (mundo de la página); acá solo se junta todo.
 *
 * Se arma cuando arranca una llamada de la ronda (Alt+Enter, o a mano a un contacto pendiente de la ronda), nunca con el
 * marcador, a un contacto que no cuenta ni con una llamada entrante. Mientras dura esa llamada pregunta cada 500 ms al
 * puente (un solo pedido: registro del softphone + lo que midió el audio) y, si la misma decisión sale dos veces seguidas,
 * actúa:
 *  - «siguiente» / «cortar y seguir» → corta (si hace falta) y llama al MISMO camino de Alt+Enter, con su cuenta
 *    regresiva de 5 s (Esc la cancela);
 *  - si hablaste vos → no hace nada: la ronda espera, como siempre.
 * En «modo prueba» no actúa: avisa qué haría y SIGUE MIRANDO hasta que la llamada termina, para dejar en el registro de
 * Opciones qué habría hecho y cómo terminó de verdad. Con la ronda quieta no hay temporizador ni medidor.
 *
 * Robustez (v0.68.0, a partir del registro real de 40 llamadas):
 *  - al armar se descarta la voz medida en la llamada anterior (antes la llamada nueva heredaba «hablaste vos» y el piloto
 *    se apartaba al segundo) y además se ignora cualquier lectura que empezó antes del armado;
 *  - el tiempo límite rige aunque el registro de Gavriel todavía muestre la llamada anterior o ninguna;
 *  - toda parada sin actuar tiene un motivo tipado (`StopReason`), se avisa y queda en el registro con su traza.
 */
import { ATTR } from '../shared/html-attrs';
import {
  type CallView,
  type Decision,
  type RoundLogEntry,
  type StopReason,
  TRACE_MAX,
  decide,
  describe,
  isStaleCall,
  parseLogLine,
  stopMessage,
} from '../shared/auto-round';
import type { SipClient } from './sip';
import { IDLE_VOICE, type VoiceReading } from '../shared/voice';

/** Manual: la ronda de siempre. Automático («live»): corta y sigue sola. Prueba: no actúa, solo anota qué habría hecho. */
export type AutoMode = 'off' | 'test' | 'live';

export interface AutoRoundDeps {
  sip: Pick<SipClient, 'poll' | 'run' | 'voiceStop' | 'voiceReset'>;
  mode: () => AutoMode;
  /** Cuánto esperar sonando antes de cortar (ms). */
  ringTimeoutMs: () => number;
  /** Corta por la interfaz si el puente no pudo. */
  hangUp: () => Promise<void>;
  /** Sigue con el próximo contacto de la ronda (el mismo camino de Alt+Enter). */
  next: (reason: string) => void;
  say: (message: string) => void;
  /** Cuenta abierta ahora (id de la URL). Si no es la de la ronda, se sigue mirando la llamada pero nunca se llama al siguiente. */
  accountId?: () => string | null;
  /** Guarda una llamada terminada en el registro de Opciones. */
  record?: (entry: RoundLogEntry) => void;
  now?: () => number;
  intervalMs?: number;
  /** Pausa después de cortar, para que la pantalla registre el corte antes de seguir (por defecto 600 ms). */
  settleMs?: number;
}

export interface AutoRound {
  setEnabled: (on: boolean) => void;
  /** Una llamada de la ronda acaba de arrancar. `account`: la cuenta de la ronda (si no, la abierta). */
  arm: (account?: string) => void;
  /** Otra parte (Alt+Enter) toma la llamada: se deja de mirar sin avisar. */
  disarm: () => void;
  armed: () => boolean;
}

/** Misma decisión varias veces seguidas antes de actuar: un cuadro raro del audio no corta una llamada. */
const STABLE = 2;
/** Sin respuesta del puente durante este tiempo: se detiene. */
const MAX_MISSED_MS = 3000;
/** Si en este tiempo no aparece la llamada (ni en el registro ni en el softphone), no era una llamada de la ronda. */
const NO_CALL_MS = 4000;
/** En modo prueba no se sigue mirando una llamada más de esto (una conversación larga). */
const MAX_WATCH_MS = 10 * 60_000;
/**
 * Margen para el audio: se acepta lo que empezó hasta 2 s antes del armado (el armado puede llegar un instante después
 * del clic). La llamada anterior siempre empezó mucho antes (cuenta regresiva de 5 s + la llamada).
 */
const VOICE_SLACK_MS = 2000;

type Voice = Pick<VoiceReading, 'verdict' | 'operatorSpoke' | 'micMeasured' | 'maxBurstMs' | 'voicedMs' | 'energyMs' | 'toneHz' | 'cycles' | 'sitSeen'>;

/** Lo que el piloto sabe de la llamada que está mirando. */
interface Watch {
  armedAt: number;
  account: string | null;
  callId: string;
  lineCount: number;
  confirmedAt: number | null;
  endedAt: number | null;
  lastKey: string;
  stable: number;
  missedSince: number | null;
  /** La decisión que tomó (en modo prueba se la sigue hasta el final de la llamada). */
  made: { d: Decision; atMs: number } | null;
  view: CallView | null;
  voice: Voice;
  trace: string[];
  lastStep: string;
}

type PilotState = { kind: 'idle' } | { kind: 'watching'; watch: Watch };

const IDLE: PilotState = { kind: 'idle' };

/** Solo vale el audio de esta llamada: lo que empezó antes del armado es de la anterior. */
export function freshVoice(voice: VoiceReading, armedAt: number): Voice {
  return voice.since > 0 && voice.since >= armedAt - VOICE_SLACK_MS ? voice : IDLE_VOICE;
}

/** Traza compacta: una entrada por cambio (no por tick), recortada por el medio si se pasa del largo máximo. */
export function compactTrace(steps: readonly string[]): string {
  const text = steps.join(' · ');
  if (text.length <= TRACE_MAX) return text;
  const half = Math.floor((TRACE_MAX - 3) / 2);
  return `${text.slice(0, half)}…${text.slice(-half)}`;
}

export function createAutoRound(deps: AutoRoundDeps): AutoRound {
  const now = deps.now ?? Date.now;
  const every = deps.intervalMs ?? 500;
  const root = document.documentElement;

  let enabled = false;
  let timer: ReturnType<typeof setInterval> | undefined;
  let busy = false;
  let state: PilotState = IDLE;
  /** Sube con cada arm/setEnabled: una acción que estaba esperando (corte, pausa) no sigue si mientras tanto cambió algo. */
  let gen = 0;

  const stopTimer = (): void => {
    clearInterval(timer);
    timer = undefined;
  };

  /** Deja de mirar (sin avisar ni anotar). */
  const idle = (): void => {
    stopTimer();
    if (state.kind === 'watching') void deps.sip.voiceStop().catch(() => {});
    state = IDLE;
  };

  /** Arma la entrada del registro y la deja también en <html data-gv-autoround> (sin números ni nombres). */
  const record = (w: Watch, endedBy: RoundLogEntry['endedBy'], cause: string, stop: StopReason | ''): void => {
    const d = w.made?.d;
    const view = w.view;
    const entry: RoundLogEntry = {
      at: new Date(now()).toTimeString().slice(0, 8),
      mode: deps.mode() === 'live' ? 'live' : 'test',
      action: d?.action ?? 'none',
      reason: d?.reason ?? 'Sin decisión',
      decisionAtMs: w.made?.atMs ?? null,
      endedBy,
      cause,
      elapsedMs: view?.elapsedMs ?? now() - w.armedAt,
      talkedMs: view?.talkedMs ?? null,
      operatorSpoke: w.voice.operatorSpoke,
      verdict: w.voice.verdict,
      maxBurstMs: w.voice.maxBurstMs,
      voicedMs: w.voice.voicedMs,
      energyMs: w.voice.energyMs,
      toneHz: w.voice.toneHz,
      cycles: w.voice.cycles,
      sitSeen: w.voice.sitSeen,
      stop,
      trace: compactTrace(w.trace),
    };
    try {
      root.setAttribute(ATTR.autoRound, JSON.stringify(entry));
      deps.record?.(entry);
    } catch {
      /* solo diagnóstico */
    }
  };

  /** Deja de mirar sin haber actuado: siempre con motivo, aviso (si corresponde) y entrada en el registro. */
  const stop = (reason: StopReason): void => {
    if (state.kind !== 'watching') return;
    const w = state.watch;
    w.trace.push(`stop:${reason}`);
    record(w, 'open', '', reason);
    idle();
    const message = stopMessage(reason);
    if (message) deps.say(message);
  };

  const act = async (w: Watch, d: Decision): Promise<void> => {
    w.made = { d, atMs: w.view?.elapsedMs ?? 0 };
    w.trace.push(`act:${d.action}`);
    // «Dejar en paz»: no hace nada más, pero se sigue mirando SIN actuar (w.made ya está) hasta que la llamada termine,
    // para anotar cómo terminó de verdad. Antes se anotaba al decidir y el registro siempre decía «seguía abierta»:
    // el veredicto ✔/?/✘ no tenía con qué juzgar.
    if (d.action === 'stay') return deps.say(describe(d, 'live'));
    record(w, d.action === 'hangup' ? 'cut' : 'open', d.action === 'hangup' ? 'ronda automática' : '', '');
    idle();
    const g = gen;
    deps.say(describe(d, 'live'));
    if (d.action === 'hangup') {
      // Justo antes de cortar se vuelve a mirar: si entró otra llamada o el registro ya es de otra, no se corta nada
      const changed = (p: Awaited<ReturnType<typeof deps.sip.poll>>): boolean =>
        !p || p.incoming || (w.callId !== '' && (p.lines[0] ?? '') !== w.callId);
      if (changed(await deps.sip.poll())) return deps.say('La llamada cambió: la ronda automática no cortó nada');
      if (!(await deps.sip.run('hangup'))) {
        // Respaldo por la pantalla: se vuelve a mirar justo antes (el sondeo anterior puede tener medio segundo)
        if (changed(await deps.sip.poll())) return deps.say('La llamada cambió: la ronda automática no cortó nada');
        await deps.hangUp();
      }
      await new Promise((resolve) => setTimeout(resolve, deps.settleMs ?? 600));
    }
    // Mientras cortaba pasaste a Manual, llamaste a mano o arrancó otra llamada de la ronda: no se llama a nadie más
    if (g !== gen || !enabled || deps.mode() !== 'live' || state.kind === 'watching') return;
    // El siguiente solo se llama en la cuenta de la ronda: si estás en otra pantalla, la ronda queda en espera
    if (deps.accountId && deps.accountId() !== w.account) return deps.say(`${d.reason}: ronda en espera. Alt+Enter para seguir`);
    deps.next(d.reason);
  };

  const step = (w: Watch, text: string, elapsedMs: number): void => {
    if (text === w.lastStep) return;
    w.lastStep = text;
    w.trace.push(`${(elapsedMs / 1000).toFixed(1)}s ${text}`);
    if (w.trace.length > 60) w.trace.splice(1, w.trace.length - 60);
  };

  const tick = async (): Promise<void> => {
    if (busy || state.kind !== 'watching') return;
    const w = state.watch;
    busy = true;
    try {
      const poll = await deps.sip.poll();
      // Se dejó de mirar (o se armó otra llamada) mientras esperaba la respuesta
      if (state.kind !== 'watching' || state.watch !== w) return;
      const t = now();
      if (!poll) {
        w.missedSince ??= t;
        if (t - w.missedSince > MAX_MISSED_MS) stop('no-bridge');
        return;
      }
      w.missedSince = null;
      // Si cambiaste de cuenta se sigue mirando la MISMA llamada (es del softphone, no de la pantalla): puede cortarla, pero
      // nunca llama al siguiente fuera de la cuenta de la ronda (ver act). Si entró una llamada, se aparta (el corte le caería a esa)
      if (poll.incoming) return stop('incoming');

      const voice = freshVoice(poll.voice, w.armedAt);
      w.voice = voice;
      const first = poll.lines[0] ?? '';
      // Justo al marcar el registro puede mostrar todavía la llamada anterior: sus líneas no valen para esta, pero el
      // tiempo límite sí corre (antes se esperaba sin límite)
      const stale = first !== '' && isStaleCall(first, new Date(w.armedAt));
      let lines: ReturnType<typeof parseLogLine>[] = [];
      if (first !== '' && !stale) {
        // Gavriel borra el registro al marcar: si se achica (o cambia la primera línea) es otra llamada, marcada a mano
        if (w.callId === '') w.callId = first;
        else if (first !== w.callId || poll.lines.length < w.lineCount) return stop('other-call');
        w.lineCount = poll.lines.length;
        lines = poll.lines.map(parseLogLine);
      }
      const elapsedMs = t - w.armedAt;
      if (lines.length === 0 && !poll.calling && elapsedMs > NO_CALL_MS) return stop('no-call');

      if (w.confirmedAt == null && lines.some((l) => l.kind === 'confirmed')) w.confirmedAt = t;
      if (w.endedAt == null && lines.some((l) => l.kind === 'ended')) w.endedAt = t;
      const view: CallView = {
        lines,
        elapsedMs,
        talkedMs: w.confirmedAt != null && w.endedAt != null ? w.endedAt - w.confirmedAt : null,
        verdict: voice.verdict,
        operatorSpoke: voice.operatorSpoke,
        micMeasured: voice.micMeasured,
        ringTimeoutMs: deps.ringTimeoutMs(),
      };
      w.view = view;
      const d = decide(view);
      const kinds = lines.map((l) => l.kind[0]).join('');
      step(w, `${stale ? 'viejo' : kinds || '-'} ${voice.verdict}${voice.operatorSpoke ? ' habló' : ''}${poll.calling ? '' : ' sin-llamada'} → ${d.action}`, elapsedMs);

      if (!w.made && d.action !== 'wait' && d.action !== 'none') {
        const key = `${d.action}|${d.reason}`;
        w.stable = key === w.lastKey ? w.stable + 1 : 1;
        w.lastKey = key;
        if (w.stable >= STABLE) {
          if (deps.mode() === 'live') return void (await act(w, d));
          w.made = { d, atMs: elapsedMs };
          deps.say(describe(d, 'test'));
        }
      } else if (!w.made) {
        w.lastKey = '';
        w.stable = 0;
      }

      // Cómo terminó la llamada de verdad: se anota (en modo prueba ahí se ve si la decisión era buena)
      const ended = lines.find((l) => l.kind === 'ended');
      const failed = lines.find((l) => l.kind === 'failed');
      const cut = lines.find((l) => l.kind === 'cut');
      // (si hay una decisión por confirmar con la segunda lectura, se espera: no se cierra antes de decidir)
      const pending = !w.made && d.action !== 'wait' && d.action !== 'none' && w.stable < STABLE;
      if ((cut || ended || failed) && !pending) {
        if (!w.made && failed && /cancel/i.test(failed.cause)) return stop('cancelled');
        record(w, cut ? 'cut' : failed ? 'failed' : 'ended', (cut ?? failed ?? ended)?.cause ?? '', '');
        return idle();
      }
      if (elapsedMs > MAX_WATCH_MS) stop('watch-limit');
    } finally {
      busy = false;
    }
  };

  return {
    armed: () => state.kind === 'watching',
    disarm: idle,
    setEnabled(on) {
      gen++;
      enabled = on;
      if (!on) stop('disabled');
    },
    arm(account?: string) {
      gen++;
      if (!enabled || deps.mode() === 'off') return;
      // Una llamada de la ronda que arranca reemplaza a la que se estaba mirando
      if (state.kind === 'watching') stop('replaced');
      const armedAt = now();
      state = {
        kind: 'watching',
        watch: {
          armedAt,
          account: account ?? deps.accountId?.() ?? null,
          callId: '',
          lineCount: 0,
          confirmedAt: null,
          endedAt: null,
          lastKey: '',
          stable: 0,
          missedSince: null,
          made: null,
          view: null,
          voice: IDLE_VOICE,
          trace: [],
          lastStep: '',
        },
      };
      // Lo medido en la llamada anterior no vale para esta (el piloto además lo filtra por hora, ver freshVoice)
      void deps.sip.voiceReset(armedAt - VOICE_SLACK_MS).catch(() => {});
      timer = setInterval(() => void tick(), every);
    },
  };
}
