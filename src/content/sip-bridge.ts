/**
 * Colgar, atender y rechazar llamando directamente a las funciones del softphone de Gavriel
 * (mundo de la página, world: MAIN), sin abrir el panel ni cambiar de pestaña.
 *
 * Cómo está armado Gavriel (verificado en su código):
 *  - `SipProvider` guarda la sesión de JsSIP y publica por contexto de React un objeto con
 *    `calling`, `incoming`, `call`, `hangup`, `answer`, `reject`…
 *  - El botón «Colgar» es literalmente `onClick: e.hangup`; «Atender» y «Rechazar» usan `answer`
 *    y `reject`. Llamar al mismo método es exactamente lo que hace el clic, sin el recorrido por
 *    la pantalla.
 *  - «Llamar» a un contacto NO se hace por acá: el botón de contacto primero registra la llamada
 *    en la auditoría de la cuenta (`await Gm(accountId, "phone", …)`) y recién después llama, así que
 *    esa parte se sigue haciendo con el clic real.
 *
 * Se encuentra el objeto subiendo por los fibers de React desde el <audio> oculto que renderiza el
 * propio proveedor. Si algo cambia en Gavriel y no se encuentra, la respuesta es `no-sip` y el
 * llamador usa el camino de siempre (clics en la interfaz).
 */
import { fault } from '../shared/fault';
import { SIP_REQUEST_EVENT, SIP_RESULT_EVENT } from '../shared/constants';
import { serveRpc } from '../shared/page-rpc';
import { asRecord, finite, object, oneOf, optional } from '../shared/schema';
import { isMicMuted, setMicMuted, toggleMic } from './mic';
import { readVoice, resetVoice, stopVoice } from './voice-meter';

const SIP_ACTIONS = ['hangup', 'answer', 'reject', 'state', 'mute', 'unmute', 'caller'] as const;
type SipAction = (typeof SIP_ACTIONS)[number];
/** Lo que acepta el puente: una acción de la lista y, solo para voiceReset, la hora de inicio. */
const sipRequest = object({ action: oneOf([...SIP_ACTIONS, 'poll', 'voiceStop', 'voiceReset']), since: optional(finite) });

const PHONE_FIELDS = ['remoteNumber', 'number', 'caller', 'from', 'phone', 'user'] as const;

/**
 * Número de quien llama, a partir de lo que Gavriel guarda en `incoming` (string, la sesión de JsSIP u objeto
 * con el número). Busca en los lugares habituales y devuelve solo algo con pinta de teléfono (6+ dígitos).
 */
export function callerNumber(incoming: unknown, depth = 0): string | null {
  if (incoming == null || depth > 4) return null;
  if (typeof incoming === 'string' || typeof incoming === 'number') {
    const text = String(incoming);
    const match = /sips?:([^@;>\s]+)@/i.exec(text);
    const candidate = match ? match[1]! : text;
    return candidate.replace(/\D/g, '').length >= 6 ? candidate : null;
  }
  if (typeof incoming !== 'object') return null;
  const obj = asRecord(incoming);
  if (!obj) return null;
  for (const key of ['remote_identity', 'request', 'session', 'uri', 'from', 'data'] as const) {
    const nested = key in obj ? callerNumber(obj[key], depth + 1) : null;
    if (nested) return nested;
  }
  for (const key of PHONE_FIELDS) {
    const found = key in obj ? callerNumber(obj[key], depth + 1) : null;
    if (found) return found;
  }
  return null;
}

interface SipContext {
  calling: boolean;
  incoming: unknown;
  hangup: () => void;
  answer: () => void;
  reject: () => void;
  call: unknown;
}

interface Fiber {
  return: Fiber | null;
  memoizedProps?: { value?: unknown } | null;
}

const isSipContext = (value: unknown): value is SipContext => {
  const v = value as Partial<SipContext> | null;
  return (
    !!v &&
    typeof v === 'object' &&
    typeof v.hangup === 'function' &&
    typeof v.answer === 'function' &&
    typeof v.reject === 'function' &&
    typeof v.call === 'function' &&
    'calling' in v
  );
};

const fiberOf = (el: Element): Fiber | null => {
  const key = Object.keys(el).find((k) => k.startsWith('__reactFiber$'));
  return key ? ((el as unknown as Record<string, Fiber>)[key] ?? null) : null;
};

/** El objeto del contexto del softphone, o null si no está (pantalla de login, otra versión…). */
export function findSipContext(root: ParentNode = document): SipContext | null {
  for (const audio of root.querySelectorAll('audio')) {
    for (let fiber = fiberOf(audio); fiber; fiber = fiber.return) {
      const value = fiber.memoizedProps?.value;
      if (isSipContext(value)) return value;
    }
  }
  return null;
}

export interface SipResult {
  id: number;
  ok: boolean;
  reason?: 'no-sip' | 'nothing-to-do' | 'error';
  calling?: boolean;
  incoming?: boolean;
  /** Micrófono silenciado (solo en las acciones de silencio). */
  muted?: boolean;
  /** Número de quien llama (solo en la acción `caller`). */
  caller?: string;
}

export function runSipAction(action: SipAction, root: ParentNode = document): Omit<SipResult, 'id'> {
  const sip = findSipContext(root);
  if (!sip) return { ok: false, reason: 'no-sip' };
  const state = { calling: !!sip.calling, incoming: !!sip.incoming };
  if (action === 'state') return { ok: true, ...state, muted: isMicMuted() };
  if (action === 'caller') {
    const caller = state.incoming ? callerNumber(sip.incoming) : null;
    return caller ? { ok: true, ...state, caller } : { ok: false, reason: 'nothing-to-do', ...state };
  }
  if (action === 'mute' || action === 'unmute') {
    // El silencio solo tiene sentido con una llamada en curso; reactivar siempre se permite
    if (action === 'mute' && !state.calling) return { ok: false, reason: 'nothing-to-do', ...state, muted: false };
    const result = action === 'mute' ? toggleMic() : setMicMuted(false);
    return result === null ? { ok: false, reason: 'error', ...state, muted: false } : { ok: true, ...state, muted: result };
  }
  // Solo se actúa si hay algo que cortar o contestar: nunca se cuelga «por las dudas»
  if (action === 'hangup' && !state.calling) return { ok: false, reason: 'nothing-to-do', ...state };
  if ((action === 'answer' || action === 'reject') && !state.incoming) return { ok: false, reason: 'nothing-to-do', ...state };
  try {
    sip[action]();
    return { ok: true, ...state };
  } catch (error) {
    fault('sip', error);
    return { ok: false, reason: 'error', ...state };
  }
}

declare global {
  interface Window {
    __gvSipBridge?: boolean;
  }
}

/**
 * Lo que el avance automático de la ronda necesita saber de la llamada: el estado del softphone y las líneas de su registro
 * desde la última «Llamando…» (así no importa si Gavriel recorta el registro). Los números de teléfono nunca salen: la línea
 * «Llamando a <número>…» se reduce a «Llamando». Solo se devuelven las líneas de llamadas, no el resto del registro.
 */
export function callInfo(root: ParentNode = document): { ok: boolean; status: string; calling: boolean; incoming: boolean; lines: string[] } {
  const sip = findSipContext(root) as (SipContext & { status?: unknown; logs?: unknown }) | null;
  if (!sip) return { ok: false, status: '', calling: false, incoming: false, lines: [] };
  const all = Array.isArray(sip.logs) ? sip.logs.filter((l): l is string => typeof l === 'string') : [];
  let from = -1;
  all.forEach((line, i) => {
    if (/Llamando a/i.test(line)) from = i;
  });
  const lines = (from >= 0 ? all.slice(from) : [])
    .filter((l) => /Llamando a|Llamada (confirmada|fallida|terminada|cortada)/i.test(l))
    .map((l) => l.replace(/Llamando a .*/i, 'Llamando').slice(0, 120));
  return { ok: true, status: typeof sip.status === 'string' ? sip.status.slice(0, 40) : '', calling: !!sip.calling, incoming: !!sip.incoming, lines };
}

export function installSipBridge(): void {
  // Una sola vez por página: si el script se inyectara dos veces, un pedido de colgar no debe ejecutarse dos veces
  if (window.__gvSipBridge) return;
  window.__gvSipBridge = true;
  serveRpc({ request: SIP_REQUEST_EVENT, result: SIP_RESULT_EVENT }, (payload) => {
    const req = sipRequest(payload);
    if (!req) return undefined; // pedido inválido: ni se ejecuta ni se contesta
    const { action, since } = req;
    // Un solo pedido por vuelta para el piloto: registro de la llamada + lo que midió el audio
    if (action === 'poll') return { ...callInfo(), voice: readVoice() };
    if (action === 'voiceStop') {
      stopVoice();
      return { ok: true };
    }
    if (action === 'voiceReset') {
      if (since === undefined) return { ok: false, reason: 'error' };
      resetVoice(since);
      return { ok: true };
    }
    return { ...runSipAction(action) };
  });
}
