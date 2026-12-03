/**
 * Piloto del avance automático de la ronda (mundo aislado). La lógica de decisión está en shared/auto-round.ts y el
 * audio lo mide voice-meter.ts (mundo de la página); acá solo se junta todo.
 *
 * Se arma cuando arranca una llamada de la ronda (Alt+Enter, o a mano a un contacto pendiente de la ronda), nunca con el
 * marcador, a un contacto que no cuenta ni con una llamada entrante. Mientras
 * dura esa llamada pregunta cada 500 ms al puente (un solo pedido: registro del softphone + lo que midió el audio) y, si la
 * misma decisión sale dos veces seguidas, actúa:
 *  - «siguiente» / «cortar y seguir» → corta (si hace falta) y llama al MISMO camino de Alt+Enter, con su cuenta
 *    regresiva de 5 s (Esc la cancela);
 *  - si atendió una persona o hablaste vos → no hace nada: la ronda espera, como siempre;
 *  - si cortaste vos → no hace nada.
 * En «modo prueba» no actúa: avisa qué haría y SIGUE MIRANDO hasta que la llamada termina, para dejar en el registro de
 * Opciones qué habría hecho y cómo terminó de verdad (así se ve si acertaba). Con la ronda quieta no hay temporizador ni medidor.
 */
import { type CallView, type Decision, type RoundLogEntry, decide, describe, isStaleCall, parseLogLine } from '../shared/auto-round';
import type { SipClient } from './sip';

/** Manual: la ronda de siempre. Automático («live»): corta y sigue sola. Prueba: no actúa, solo anota qué habría hecho. */
export type AutoMode = 'off' | 'test' | 'live';

export interface AutoRoundDeps {
  sip: Pick<SipClient, 'poll' | 'run' | 'voiceStop'>;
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
  /** Una llamada de la ronda acaba de arrancar. */
  arm: () => void;
  disarm: () => void;
  /** Para pruebas. */
  armed: () => boolean;
}

/** Misma decisión varias veces seguidas antes de actuar: un cuadro raro del audio no corta una llamada. */
const STABLE = 2;
/** Sin respuesta del puente durante este tiempo: se desarma. */
const MAX_MISSED_MS = 3000;
/** Si en este tiempo el registro no muestra ninguna llamada, no era una llamada de la ronda. */
const NO_CALL_MS = 4000;
/** En modo prueba no se sigue mirando una llamada más de esto (una conversación larga). */
const MAX_WATCH_MS = 10 * 60_000;

type Voice = { maxBurstMs: number; voicedMs: number; energyMs: number; toneHz: number; cycles: number; sitSeen: boolean };

export function createAutoRound(deps: AutoRoundDeps): AutoRound {
  const now = deps.now ?? Date.now;
  const every = deps.intervalMs ?? 500;
  const root = document.documentElement;

  let enabled = false;
  let timer: ReturnType<typeof setInterval> | undefined;
  let busy = false;
  let armedAt = 0;
  let account: string | null = null;
  let callId = '';
  let lineCount = 0;
  let confirmedAt: number | null = null;
  let endedAt: number | null = null;
  let lastKey = '';
  let stable = 0;
  let missedSince: number | null = null;
  /** La decisión que tomó (en modo prueba se la sigue hasta el final de la llamada). */
  let made: { d: Decision; atMs: number } | null = null;

  const disarm = (): void => {
    clearInterval(timer);
    timer = undefined;
    if (armedAt > 0) void deps.sip.voiceStop().catch(() => {});
    armedAt = 0;
  };

  /** Arma la entrada del registro y la deja también en <html data-gv-autoround> (sin números ni nombres). */
  const record = (view: CallView, voice: Voice, endedBy: RoundLogEntry['endedBy'], cause: string): void => {
    const d = made?.d;
    const entry: RoundLogEntry = {
      at: new Date(now()).toTimeString().slice(0, 8),
      mode: deps.mode() === 'live' ? 'live' : 'test',
      action: d?.action ?? 'none',
      reason: d?.reason ?? 'Sin decisión',
      decisionAtMs: made?.atMs ?? null,
      endedBy,
      cause,
      elapsedMs: view.elapsedMs,
      talkedMs: view.talkedMs,
      operatorSpoke: view.operatorSpoke,
      verdict: view.verdict,
      maxBurstMs: voice.maxBurstMs,
      voicedMs: voice.voicedMs,
      energyMs: voice.energyMs,
      toneHz: voice.toneHz,
      cycles: voice.cycles,
      sitSeen: voice.sitSeen,
    };
    try {
      root.setAttribute('data-gv-autoround', JSON.stringify(entry));
      deps.record?.(entry);
    } catch {
      /* solo diagnóstico */
    }
  };

  const act = async (d: Decision, view: CallView, voice: Voice): Promise<void> => {
    made = { d, atMs: view.elapsedMs };
    disarm();
    deps.say(describe(d, 'live'));
    record(view, voice, 'open', '');
    if (d.action === 'stay') return;
    if (d.action === 'hangup') {
      // Justo antes de cortar se vuelve a mirar: si entró otra llamada o el registro ya es de otra, no se corta nada
      const fresh = await deps.sip.poll();
      if (!fresh || fresh.incoming || (fresh.lines[0] ?? '') !== callId) return deps.say('La llamada cambió: la ronda automática no cortó nada');
      if (!(await deps.sip.run('hangup'))) {
        // Respaldo por la pantalla: se vuelve a mirar justo antes (el sondeo anterior puede tener medio segundo)
        const again = await deps.sip.poll();
        if (!again || again.incoming || (again.lines[0] ?? '') !== callId) return deps.say('La llamada cambió: la ronda automática no cortó nada');
        await deps.hangUp();
      }
      await new Promise((resolve) => setTimeout(resolve, deps.settleMs ?? 600));
    }
    // El siguiente solo se llama en la cuenta de la ronda: si estás en otra pantalla, la ronda queda en espera
    if (deps.accountId && deps.accountId() !== account) return deps.say(`${d.reason}: ronda en espera. Volvé a la cuenta y Alt+Enter para seguir`);
    deps.next(d.reason);
  };

  const tick = async (): Promise<void> => {
    if (busy || armedAt === 0) return;
    busy = true;
    try {
      const poll = await deps.sip.poll();
      if (armedAt === 0) return; // se desarmó mientras esperaba
      const t = now();
      if (!poll) {
        missedSince ??= t;
        if (t - missedSince > MAX_MISSED_MS) {
          disarm();
          deps.say('No pude leer el softphone de Gavriel: ronda automática detenida (¿cambió la página?)');
        }
        return;
      }
      missedSince = null;
      // Si cambiaste de cuenta se sigue mirando la MISMA llamada (es del softphone, no de la pantalla): puede cortarla, pero
      // nunca llama al siguiente fuera de la cuenta de la ronda (ver act). Si entró una llamada, se aparta (el corte le caería a esa)
      if (poll.incoming) {
        disarm();
        return deps.say('Entró una llamada: ronda automática detenida');
      }
      const first = poll.lines[0] ?? '';
      // Justo al marcar el registro puede mostrar todavía la llamada anterior: no vale para esta
      if (first && isStaleCall(first, new Date(armedAt))) return;
      if (!first) {
        if (t - armedAt > NO_CALL_MS) {
          // Nunca apareció una llamada en el registro: no era de la ronda, o Gavriel cambió el formato de su registro
          disarm();
          deps.say('No vi la llamada en el registro del softphone: ronda automática detenida');
        }
        return;
      }
      // Gavriel borra el registro al marcar: si se achica (o cambia la primera línea) es otra llamada, marcada a mano
      if (!callId) callId = first;
      else if (first !== callId || poll.lines.length < lineCount) return disarm();
      lineCount = poll.lines.length;

      const lines = poll.lines.map(parseLogLine);
      if (confirmedAt == null && lines.some((l) => l.kind === 'confirmed')) confirmedAt = t;
      if (endedAt == null && lines.some((l) => l.kind === 'ended')) endedAt = t;
      const view: CallView = {
        lines,
        elapsedMs: t - armedAt,
        talkedMs: confirmedAt != null && endedAt != null ? endedAt - confirmedAt : null,
        verdict: poll.voice.verdict,
        operatorSpoke: poll.voice.operatorSpoke,
        ringTimeoutMs: deps.ringTimeoutMs(),
      };
      const d = decide(view);

      if (!made && d.action !== 'wait' && d.action !== 'none') {
        const key = `${d.action}|${d.reason}`;
        stable = key === lastKey ? stable + 1 : 1;
        lastKey = key;
        if (stable >= STABLE) {
          if (deps.mode() === 'live') return void (await act(d, view, poll.voice));
          made = { d, atMs: view.elapsedMs };
          deps.say(describe(d, 'test'));
        }
      } else if (!made) {
        lastKey = '';
        stable = 0;
      }

      // Cómo terminó la llamada de verdad: se anota (en modo prueba ahí se ve si la decisión era buena)
      const ended = lines.find((l) => l.kind === 'ended');
      const failed = lines.find((l) => l.kind === 'failed');
      const cut = lines.find((l) => l.kind === 'cut');
      // (si hay una decisión por confirmar con la segunda lectura, se espera: no se cierra antes de decidir)
      const pending = !made && d.action !== 'wait' && d.action !== 'none' && stable < STABLE;
      if ((cut || ended || failed) && !pending) {
        record(view, poll.voice, cut ? 'cut' : failed ? 'failed' : 'ended', (cut ?? failed ?? ended)?.cause ?? '');
        return disarm();
      }
      if (view.elapsedMs > MAX_WATCH_MS) {
        record(view, poll.voice, 'open', '');
        disarm();
      }
    } finally {
      busy = false;
    }
  };

  return {
    armed: () => armedAt > 0,
    disarm,
    setEnabled(on) {
      enabled = on;
      if (!on) disarm();
    },
    arm() {
      if (!enabled || deps.mode() === 'off') return;
      disarm();
      armedAt = now();
      account = deps.accountId?.() ?? null;
      callId = '';
      lineCount = 0;
      confirmedAt = null;
      endedAt = null;
      lastKey = '';
      stable = 0;
      missedSince = null;
      made = null;
      timer = setInterval(() => void tick(), every);
    },
  };
}
