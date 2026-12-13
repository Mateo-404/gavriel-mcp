/**
 * Corre en las pestañas de Google Meet y Discord (solo si el usuario dio el permiso en Ajustes; issue #37): informa al fondo si
 * hay llamada y cómo están el micrófono, el ensordecido y la cámara, y aprieta los botones reales del sitio cuando Gavriel lo
 * pide. No lee mensajes, nombres ni nada más; no pide nada a la red.
 *
 * Selectores por atributos accesibles (español e inglés). Si el sitio cambia y no encuentra un control, informa `null` y ese
 * control no se toca (nunca se adivina).
 */
import { type VoiceApp, type VoiceCommand, type VoiceState, isVoiceAction, needsClick, voiceAppOfHost } from '../shared/voice-apps';

const app = voiceAppOfHost(location.hostname);

const first = (selectors: readonly string[]): HTMLElement | null => {
  for (const s of selectors) {
    const el = document.querySelector<HTMLElement>(s);
    if (el) return el;
  }
  return null;
};

/** Botones de cada control y cómo leer su estado. */
const CONTROLS: Record<VoiceApp, { inCall: string[]; mic: string[]; deafen: string[]; cam: string[] }> = {
  meet: {
    // Botón «Salir de la llamada» (en la sala de espera no está: ahí no hay llamada)
    inCall: ['button[aria-label*="Salir de la llamada" i]', 'button[aria-label*="Leave call" i]', '[jsname="CQylAd"]'],
    mic: ['button[data-is-muted][aria-label*="micr" i]'],
    deafen: [],
    cam: ['button[data-is-muted][aria-label*="cámara" i]', 'button[data-is-muted][aria-label*="camera" i]'],
  },
  discord: {
    inCall: ['button[aria-label="Desconectar"]', 'button[aria-label="Disconnect"]'],
    mic: ['button[role="switch"][aria-label="Silenciar"]', 'button[role="switch"][aria-label="Mute"]', 'button[aria-label="Silenciar"][aria-checked]', 'button[aria-label="Mute"][aria-checked]'],
    deafen: ['button[role="switch"][aria-label="Ensordecer"]', 'button[role="switch"][aria-label="Deafen"]', 'button[aria-label="Ensordecer"][aria-checked]', 'button[aria-label="Deafen"][aria-checked]'],
    cam: ['button[aria-label="Activar cámara"]', 'button[aria-label="Desactivar cámara"]', 'button[aria-label="Turn On Camera"]', 'button[aria-label="Turn Off Camera"]'],
  },
};

const checked = (el: HTMLElement | null): boolean | null => {
  const v = el?.getAttribute('aria-checked') ?? el?.getAttribute('aria-pressed');
  return v === 'true' ? true : v === 'false' ? false : null;
};

function read(a: VoiceApp): VoiceState {
  const c = CONTROLS[a];
  const inCall = first(c.inCall) !== null;
  if (a === 'meet') {
    const mic = first(c.mic);
    const cam = first(c.cam);
    const muted = (el: HTMLElement | null): boolean | null => (el ? el.getAttribute('data-is-muted') === 'true' : null);
    const camMuted = muted(cam);
    return { app: a, inCall, micMuted: muted(mic), deafened: null, camOn: camMuted === null ? null : !camMuted, at: Date.now() };
  }
  const cam = first(c.cam);
  const camLabel = cam?.getAttribute('aria-label') ?? '';
  return {
    app: a,
    inCall,
    micMuted: checked(first(c.mic)),
    deafened: checked(first(c.deafen)),
    camOn: cam ? /desactivar|turn off/i.test(camLabel) : null,
    at: Date.now(),
  };
}

let last = '';
function report(force = false): void {
  if (!app) return;
  const state = read(app);
  const key = JSON.stringify({ ...state, at: 0 });
  if (!force && key === last) return;
  last = key;
  chrome.runtime.sendMessage({ type: 'voice-state', state }).catch(() => {});
}

function run(command: VoiceCommand): void {
  if (!app) return;
  const state = read(app);
  if (!state.inCall || !needsClick(state, command)) return;
  first(CONTROLS[app][command.action])?.click();
  setTimeout(() => report(true), 300);
}

if (app && !(window as { __gvVoice?: boolean }).__gvVoice) {
  (window as { __gvVoice?: boolean }).__gvVoice = true;
  chrome.runtime.onMessage.addListener((message: unknown) => {
    const m = message as { type?: unknown; action?: unknown; on?: unknown } | null;
    if (m?.type === 'voice-poll') report(true);
    if (m?.type === 'voice-command' && isVoiceAction(m.action)) run({ action: m.action, ...(typeof m.on === 'boolean' ? { on: m.on } : {}) });
  });
  // Un vistazo por segundo (solo atributos de unos pocos botones): estos sitios redibujan sin parar y un observador costaría más
  setInterval(() => report(), 1000);
  report(true);
}
