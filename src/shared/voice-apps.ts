/**
 * Meet y Discord desde Gavriel (issue #37): estado de cada pestaña de llamada (micrófono, ensordecido, cámara) y qué hacer al
 * empezar y terminar una ronda de llamadas. Puro: lo usan el script de esas pestañas (content/voice.ts), el fondo
 * (voice-router.ts) y Gavriel (content/voice-control.ts).
 *
 * Sin APIs externas ni cuentas: se aprietan los botones reales de cada sitio (las APIs oficiales piden aprobación de Discord o
 * se apagan, como la Meet Media API el 15/01/2027). El permiso de esos sitios es opcional: se pide desde Ajustes.
 */
import { isRecord } from './schema';

export type VoiceApp = 'meet' | 'discord';
export type VoiceAction = 'mic' | 'deafen' | 'cam';

export interface VoiceState {
  app: VoiceApp;
  /** Hay una llamada en curso en esa pestaña (sin llamada no se toca nada). */
  inCall: boolean;
  /** null: no se pudo leer (el sitio cambió o no tiene ese control). */
  micMuted: boolean | null;
  /** Solo Discord; Meet no tiene «ensordecer». */
  deafened: boolean | null;
  camOn: boolean | null;
  at: number;
}

export interface TabVoice extends VoiceState {
  tabId: number;
}

export const VOICE_ORIGINS = ['https://meet.google.com/*', 'https://discord.com/*'] as const;

export const voiceAppOfHost = (host: string): VoiceApp | null => (host === 'meet.google.com' ? 'meet' : host === 'discord.com' ? 'discord' : null);

export const isVoiceAction = (v: unknown): v is VoiceAction => v === 'mic' || v === 'deafen' || v === 'cam';

const bool = (v: unknown): boolean | null => (typeof v === 'boolean' ? v : null);

export function sanitizeVoice(v: unknown): VoiceState | null {
  if (!isRecord(v) || (v.app !== 'meet' && v.app !== 'discord')) return null;
  return { app: v.app, inCall: v.inCall === true, micMuted: bool(v.micMuted), deafened: v.app === 'discord' ? bool(v.deafened) : null, camOn: bool(v.camOn), at: typeof v.at === 'number' ? v.at : 0 };
}

export const sameVoice = (a: VoiceState, b: VoiceState): boolean =>
  a.app === b.app && a.inCall === b.inCall && a.micMuted === b.micMuted && a.deafened === b.deafened && a.camOn === b.camOn;

/** Un pedido: alternar, o dejar en un estado (`on` true = silenciado / ensordecido / cámara prendida). */
export interface VoiceCommand {
  action: VoiceAction;
  on?: boolean;
}

/** Qué cambiar para quedar en `on` (nada si ya está así o si no se pudo leer y es un «dejar en»). */
export function needsClick(state: VoiceState, command: VoiceCommand): boolean {
  const now = command.action === 'mic' ? state.micMuted : command.action === 'deafen' ? state.deafened : state.camOn;
  if (command.on === undefined) return now !== null;
  return now !== null && now !== command.on;
}

/** Cómo estaba cada pestaña antes de la ronda, para dejarla igual al terminar. */
export type VoiceSnapshot = Record<string, { micMuted: boolean | null; deafened: boolean | null }>;

/**
 * Empieza la ronda: en cada pestaña con llamada, ensordecer (Discord) y silenciar el micrófono. Devuelve los pedidos y cómo
 * estaba cada una. Una pestaña que ya estaba silenciada no se toca y al terminar tampoco.
 */
export function roundStart(tabs: readonly TabVoice[]): { commands: { tabId: number; command: VoiceCommand }[]; snapshot: VoiceSnapshot } {
  const commands: { tabId: number; command: VoiceCommand }[] = [];
  const snapshot: VoiceSnapshot = {};
  for (const t of tabs) {
    if (!t.inCall) continue;
    snapshot[String(t.tabId)] = { micMuted: t.micMuted, deafened: t.deafened };
    if (t.app === 'discord' && t.deafened === false) commands.push({ tabId: t.tabId, command: { action: 'deafen', on: true } });
    // En Discord ensordecer ya silencia el micrófono; en Meet, solo el micrófono
    else if (t.micMuted === false) commands.push({ tabId: t.tabId, command: { action: 'mic', on: true } });
  }
  return { commands, snapshot };
}

/** Termina la ronda: vuelve cada pestaña a como estaba (solo lo que la ronda cambió). */
export function roundEnd(tabs: readonly TabVoice[], snapshot: VoiceSnapshot): { tabId: number; command: VoiceCommand }[] {
  const out: { tabId: number; command: VoiceCommand }[] = [];
  for (const t of tabs) {
    const before = snapshot[String(t.tabId)];
    if (!before || !t.inCall) continue;
    if (t.app === 'discord' && before.deafened === false && t.deafened === true) out.push({ tabId: t.tabId, command: { action: 'deafen', on: false } });
    else if (before.micMuted === false && t.micMuted === true) out.push({ tabId: t.tabId, command: { action: 'mic', on: false } });
  }
  return out;
}
