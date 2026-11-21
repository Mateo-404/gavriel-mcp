/**
 * Piloto del avance automático de la ronda (mundo aislado). La lógica de decisión está en shared/auto-round.ts y el
 * audio lo mide voice-meter.ts (mundo de la página); acá solo se junta todo.
 *
 * Se arma cuando arranca una llamada de la ronda (Alt+Enter), nunca con Alt+N, el marcador ni una llamada entrante. Mientras
 * dura esa llamada pregunta cada 500 ms al puente (un solo pedido: registro del softphone + lo que midió el audio) y, si la
 * misma decisión sale dos veces seguidas, actúa:
 *  - «siguiente» / «cortar y seguir» → corta (si hace falta) y llama al MISMO camino de Alt+Enter, con su cuenta
 *    regresiva de 5 s (Esc la cancela);
 *  - si atendió una persona o hablaste vos → no hace nada: la ronda espera, como siempre;
 *  - si cortaste vos → no hace nada.
 * En «modo prueba» no actúa: solo avisa qué haría. Con la ronda quieta no hay temporizador ni medidor.
 */
import { type CallView, type Decision, decide, describe, isStaleCall, parseLogLine } from '../shared/auto-round';
import type { SipClient } from './sip';

export type AutoMode = 'test' | 'live';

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

export function createAutoRound(deps: AutoRoundDeps): AutoRound {
  const now = deps.now ?? Date.now;
  const every = deps.intervalMs ?? 500;
  const root = document.documentElement;

  let enabled = false;
  let timer: ReturnType<typeof setInterval> | undefined;
  let busy = false;
  let armedAt = 0;
  let callId = '';
  let confirmedAt: number | null = null;
  let endedAt: number | null = null;
  let lastKey = '';
  let stable = 0;
  let missedSince: number | null = null;

  const disarm = (): void => {
    clearInterval(timer);
    timer = undefined;
    if (armedAt > 0) void deps.sip.voiceStop().catch(() => {});
    armedAt = 0;
  };

  /** Deja la última decisión en <html data-gv-autoround> para afinar los umbrales (sin números ni nombres). */
  const publish = (d: Decision, view: CallView, voice: { maxBurstMs: number; voicedMs: number; toneHz: number; cycles: number; sitSeen: boolean }): void => {
    try {
      root.setAttribute(
        'data-gv-autoround',
        JSON.stringify({ at: new Date(now()).toISOString().slice(11, 19), mode: deps.mode(), action: d.action, reason: d.reason, verdict: view.verdict, elapsedMs: view.elapsedMs, talkedMs: view.talkedMs, operatorSpoke: view.operatorSpoke, lines: view.lines.map((l) => l.kind), ...voice }),
      );
    } catch {
      /* solo diagnóstico */
    }
  };

  const act = async (d: Decision): Promise<void> => {
    const mode = deps.mode();
    disarm();
    if (d.action === 'none') return;
    deps.say(describe(d, mode));
    if (mode === 'test' || d.action === 'stay') return;
    if (d.action === 'hangup') {
      if (!(await deps.sip.run('hangup'))) await deps.hangUp();
      await new Promise((resolve) => setTimeout(resolve, deps.settleMs ?? 600));
    }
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
        if (t - missedSince > MAX_MISSED_MS) disarm();
        return;
      }
      missedSince = null;
      const first = poll.lines[0] ?? '';
      // Justo al marcar el registro puede mostrar todavía la llamada anterior: no vale para esta
      if (first && isStaleCall(first, new Date(armedAt))) return;
      if (!first) {
        if (t - armedAt > NO_CALL_MS) disarm(); // nunca apareció una llamada: no era de la ronda
        return;
      }
      // Otra llamada distinta a la que armó la ronda (marcaste a mano): la ronda no se mete
      if (!callId) callId = first;
      else if (first !== callId) return disarm();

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
      if (d.action === 'wait') {
        lastKey = '';
        stable = 0;
        return;
      }
      const key = `${d.action}|${d.reason}`;
      stable = key === lastKey ? stable + 1 : 1;
      lastKey = key;
      // «No hacer nada» porque cortaste vos no necesita confirmación; lo demás sí
      if (d.action !== 'none' && stable < STABLE) return;
      publish(d, view, poll.voice);
      await act(d);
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
      if (!enabled) return;
      disarm();
      armedAt = now();
      callId = '';
      confirmedAt = null;
      endedAt = null;
      lastKey = '';
      stable = 0;
      missedSince = null;
      timer = setInterval(() => void tick(), every);
    },
  };
}

