/**
 * Cliente (mundo aislado) del puente con el softphone de Gavriel (ver sip-bridge.ts).
 * Pide colgar, atender, rechazar o silenciar y espera la respuesta; si no llega a tiempo o el softphone no
 * se encuentra, devuelve false/null y el llamador usa el camino por la interfaz.
 */
import { SIP_REQUEST_EVENT, SIP_RESULT_EVENT } from '../shared/constants';
import { createRpcClient } from '../shared/page-rpc';
import type { VoiceReading } from '../shared/voice';

export type SipAction = 'hangup' | 'answer' | 'reject';

export interface SipClient {
  /** true si el softphone ejecutó la acción; false si hay que usar la interfaz. */
  run: (action: SipAction) => Promise<boolean>;
  /** Alterna el silencio del micrófono: el estado nuevo, o null si no se pudo (sin llamada o sin micrófono). */
  toggleMute: () => Promise<boolean | null>;
  /** Reactiva el micrófono (al terminar una llamada). */
  unmute: () => Promise<boolean | null>;
  /** Número de quien llama mientras suena una llamada entrante, o null si no se pudo leer. */
  caller: () => Promise<string | null>;
  /** Registro de la llamada y lo que midió el audio (avance automático de la ronda), o null si no se pudo leer. */
  poll: () => Promise<CallPoll | null>;
  /** Apaga el medidor de audio (al terminar la ronda). */
  voiceStop: () => Promise<void>;
  /** Descarta lo medido antes de `since` (Date.now del armado): es de la llamada anterior. */
  voiceReset: (since: number) => Promise<void>;
}

/** Lo que devuelve `poll`: sin números de teléfono ni audio, solo líneas de llamada y etiquetas. */
export interface CallPoll {
  status: string;
  calling: boolean;
  /** Está sonando una llamada entrante (la ronda automática se desarma: un corte podría caerle a esa). */
  incoming: boolean;
  lines: string[];
  voice: VoiceReading;
}

interface Result {
  ok?: boolean;
  muted?: boolean;
  caller?: string;
  status?: string;
  calling?: boolean;
  incoming?: boolean;
  lines?: string[];
  voice?: VoiceReading;
}

const TIMEOUT_MS = 400;

export function createSipClient(): SipClient {
  const call = createRpcClient<Result>({ request: SIP_REQUEST_EVENT, result: SIP_RESULT_EVENT }, TIMEOUT_MS);
  const request = (action: string): Promise<Result | null> => call({ action });
  const muted = async (action: string): Promise<boolean | null> => {
    const result = await request(action);
    return result?.ok === true ? result.muted === true : null;
  };
  return {
    run: async (action) => (await request(action))?.ok === true,
    toggleMute: () => muted('mute'),
    unmute: () => muted('unmute'),
    caller: async () => {
      const result = await request('caller');
      return result?.ok === true && typeof result.caller === 'string' ? result.caller : null;
    },
    poll: async () => {
      const r = await request('poll');
      if (!r || r.ok !== true || !Array.isArray(r.lines) || !r.voice) return null;
      return { status: String(r.status ?? ''), calling: r.calling === true, incoming: r.incoming === true, lines: r.lines.filter((l) => typeof l === 'string'), voice: r.voice };
    },
    voiceStop: async () => void (await request('voiceStop')),
    voiceReset: async (since) => void (await call({ action: 'voiceReset', since })),
  };
}
