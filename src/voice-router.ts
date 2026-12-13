/**
 * Meet y Discord (issue #37) en el fondo. Mismo camino que la música (media-router.ts):
 *
 *   pestaña de Meet/Discord --voice-state--> fondo --voice-update--> pestañas de Gavriel
 *   pestaña de Gavriel --voice-command--> fondo --voice-command--> pestaña de Meet/Discord
 *   pestaña de Gavriel --voice-get--> fondo (responde con lo que hay)
 *
 * El permiso de esos sitios es opcional (Ajustes › Llamadas › Meet y Discord): sin él no se registra el script y no pasa nada.
 * Así, sumar la función no deshabilita la extensión en las PCs que se actualizan solas (un permiso de sitio nuevo obligatorio sí).
 */
import { type TabVoice, VOICE_ORIGINS, isVoiceAction, sameVoice, sanitizeVoice } from './shared/voice-apps';
import { asRecord } from './shared/schema';

const SCRIPT_ID = 'gv-voice';
const tabs = new Map<number, TabVoice>();

async function granted(): Promise<boolean> {
  try {
    return await chrome.permissions.contains({ origins: [...VOICE_ORIGINS] });
  } catch {
    return false;
  }
}

/** Registra (o quita) el script de Meet/Discord según el permiso, e inyecta en las pestañas ya abiertas. */
export async function syncVoiceScript(): Promise<void> {
  try {
    const has = await granted();
    const registered = (await chrome.scripting.getRegisteredContentScripts({ ids: [SCRIPT_ID] })).length > 0;
    if (has && !registered) {
      await chrome.scripting.registerContentScripts([{ id: SCRIPT_ID, matches: [...VOICE_ORIGINS], js: ['content/voice.js'], runAt: 'document_idle', persistAcrossSessions: true }]);
    }
    if (!has && registered) await chrome.scripting.unregisterContentScripts({ ids: [SCRIPT_ID] });
    if (has) {
      for (const t of await chrome.tabs.query({ url: [...VOICE_ORIGINS] })) {
        if (t.id !== undefined) void chrome.scripting.executeScript({ target: { tabId: t.id }, files: ['content/voice.js'] }).catch(() => {});
      }
    }
  } catch {
    /* sin scripting: nada */
  }
}

async function broadcast(): Promise<void> {
  const list = [...tabs.values()];
  for (const t of await chrome.tabs.query({ url: 'https://app.gavriel.com.ar/*' })) {
    if (t.id !== undefined) void chrome.tabs.sendMessage(t.id, { type: 'voice-update', tabs: list }).catch(() => {});
  }
}

export function installVoiceRouter(): void {
  chrome.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
    const m = asRecord(message);
    if (m?.type === 'voice-state' && sender.tab?.id !== undefined) {
      const state = sanitizeVoice(m.state);
      if (!state) return false;
      const before = tabs.get(sender.tab.id);
      tabs.set(sender.tab.id, { ...state, tabId: sender.tab.id });
      if (!before || !sameVoice(before, state)) void broadcast();
      return false;
    }
    if (m?.type === 'voice-get') {
      sendResponse({ tabs: [...tabs.values()] });
      // Por si el fondo se durmió y perdió el estado: que las pestañas informen de nuevo
      void chrome.tabs.query({ url: [...VOICE_ORIGINS] }).then((list) => {
        for (const t of list) if (t.id !== undefined) void chrome.tabs.sendMessage(t.id, { type: 'voice-poll' }).catch(() => {});
      }).catch(() => {});
      return false;
    }
    if (m?.type === 'voice-command' && typeof m.tabId === 'number' && tabs.has(m.tabId) && isVoiceAction(m.action)) {
      void chrome.tabs.sendMessage(m.tabId, { type: 'voice-command', action: m.action, ...(typeof m.on === 'boolean' ? { on: m.on } : {}) }).catch(() => {});
      return false;
    }
    if (m?.type === 'voice-permission') {
      void syncVoiceScript();
      return false;
    }
    return false;
  });
  chrome.tabs.onRemoved.addListener((tabId) => {
    if (tabs.delete(tabId)) void broadcast();
  });
  chrome.permissions?.onAdded?.addListener(() => void syncVoiceScript());
  chrome.permissions?.onRemoved?.addListener(() => void syncVoiceScript());
  chrome.runtime.onInstalled.addListener(() => void syncVoiceScript());
}
