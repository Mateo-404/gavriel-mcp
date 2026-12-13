/**
 * Meet y Discord desde Gavriel (issue #37): recibe del fondo cómo está cada pestaña de llamada (`voice-update`) y manda los
 * pedidos (`voice-command`). Al empezar una ronda de llamadas ensordece Discord y silencia Meet; al terminar los deja como
 * estaban (ajuste `voiceRoundDeafen`). Sin permiso de esos sitios (Ajustes) no llega nada y no hace nada.
 */
import { type TabVoice, type VoiceAction, type VoiceSnapshot, roundEnd, roundStart, sanitizeVoice } from '../shared/voice-apps';
import { asRecord } from '../shared/schema';

const NAMES: Record<VoiceAction, [string, string]> = { mic: ['Micrófono silenciado', 'Micrófono activado'], deafen: ['Ensordecido', 'Ya no ensordecido'], cam: ['Cámara prendida', 'Cámara apagada'] };
const APP = { meet: 'Meet', discord: 'Discord' } as const;

export interface VoiceControl {
  /** Atajo: alterna en la pestaña con llamada (Discord primero para ensordecer). Devuelve false si no hay ninguna. */
  toggle: (action: VoiceAction) => boolean;
  /** Hay ronda o llamada de Gavriel en marcha: ensordecer al empezar, volver al terminar. */
  update: (busy: boolean) => void;
  setRoundDeafen: (on: boolean) => void;
}

export function createVoiceControl({ toast }: { toast: (message: string) => void }): VoiceControl {
  let tabs: TabVoice[] = [];
  let busy = false;
  let roundDeafen = true;
  let snapshot: VoiceSnapshot | null = null;

  const accept = (value: unknown): void => {
    tabs = Array.isArray(value)
      ? value.flatMap((t): TabVoice[] => {
          const state = sanitizeVoice(t);
          const tabId = asRecord(t)?.tabId;
          return state && typeof tabId === 'number' ? [{ ...state, tabId }] : [];
        })
      : [];
  };
  const send = (tabId: number, action: VoiceAction, on?: boolean): void => {
    chrome.runtime.sendMessage({ type: 'voice-command', tabId, action, ...(on === undefined ? {} : { on }) }).catch(() => {});
  };

  try {
    chrome.runtime.onMessage.addListener((message: unknown) => {
      const m = asRecord(message);
      if (m?.type === 'voice-update') accept(m.tabs);
    });
    chrome.runtime
      .sendMessage({ type: 'voice-get' })
      .then((r: unknown) => accept(asRecord(r)?.tabs))
      .catch(() => {});
  } catch {
    /* contexto invalidado */
  }

  return {
    toggle(action) {
      const live = tabs.filter((t) => t.inCall && (action === 'deafen' ? t.deafened !== null : action === 'mic' ? t.micMuted !== null : t.camOn !== null));
      const target = live.find((t) => t.app === 'discord') ?? live[0];
      if (!target) {
        toast(action === 'deafen' ? 'No hay llamada de Discord abierta' : 'No hay llamada de Meet ni de Discord abierta');
        return false;
      }
      const now = action === 'mic' ? target.micMuted : action === 'deafen' ? target.deafened : target.camOn;
      send(target.tabId, action);
      toast(`${APP[target.app]}: ${NAMES[action][now ? 1 : 0]}`);
      return true;
    },
    update(next) {
      if (next === busy) return;
      busy = next;
      if (!roundDeafen) return;
      if (busy) {
        const { commands, snapshot: snap } = roundStart(tabs);
        snapshot = snap;
        for (const c of commands) send(c.tabId, c.command.action, c.command.on);
        if (commands.length) toast('Ronda: Meet/Discord en silencio hasta que termine');
      } else if (snapshot) {
        for (const c of roundEnd(tabs, snapshot)) send(c.tabId, c.command.action, c.command.on);
        snapshot = null;
      }
    },
    setRoundDeafen(on) {
      roundDeafen = on;
    },
  };
}
