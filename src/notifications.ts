/**
 * Notificaciones del navegador por eventos nuevos (corre dentro del fondo; ver background.ts).
 *
 *  - `gv-alerts`: avisos de una pestaña de Gavriel. Se aplica el corte de avalanchas (los primeros 5 de cada
 *    ventana de 30 s y un resumen del resto).
 *  - `gv-test-alert`: el botón «Probar aviso» de Ajustes.
 *  - Al tocar un aviso se abre la cuenta (en la pestaña de Gavriel que ya existe, o en una nueva).
 */
import { type Alert, isAlertType, limitBurst } from './shared/event-alerts';
import { asRecord } from './shared/schema';
import { TEST_ALERT, accountUrl, buildNotification, buildSummary } from './shared/notification';

let sentAt: number[] = [];
const accountOf = new Map<string, string>(); // id de aviso -> cuenta, para abrirla al tocarlo
const NOTIF_KEY = 'notifAccounts';

const isAlert = (value: unknown): value is Alert => {
  const a = asRecord(value);
  return a !== null && isAlertType(a.type) && typeof a.accountId === 'string' && typeof a.code === 'string' && typeof a.added === 'number';
};

/** Ruta relativa al paquete: Chrome la resuelve sin pedir nada (ni fetch ni canvas). */
const ICON = 'icons/icon128.png';

/**
 * Se manda solo `title`, `message` e ícono, que Windows y Linux (Mint/Cinnamon, vía libnotify) muestran siempre:
 * `contextMessage` en Linux puede no verse, así que el detalle va como segunda línea del mensaje. El tiempo en
 * pantalla lo decide el sistema (Windows unos 5 s, Cinnamon su ajuste) y el aviso queda en su centro de
 * notificaciones, desde donde también abre la cuenta. Sin temporizadores que mantengan despierto el fondo.
 */
function show(spec: { id: string; title: string; message: string; contextMessage: string }, accountId?: string): void {
  if (accountId) {
    accountOf.set(spec.id, accountId);
    if (accountOf.size > 50) accountOf.delete(accountOf.keys().next().value as string);
    // El fondo (service worker) puede apagarse entre el aviso y el clic: se guarda también en la sesión del navegador
    void chrome.storage.session?.set({ [NOTIF_KEY]: Object.fromEntries(accountOf) }).catch(() => {});
  }
  const message = spec.contextMessage ? `${spec.message}\n${spec.contextMessage}` : spec.message;
  chrome.notifications.create(spec.id, { type: 'basic', iconUrl: ICON, title: spec.title, message, priority: 2 });
}

export function notifyAlerts(alerts: readonly Alert[], now = Date.now()): void {
  const { show: shown, summarized, sent } = limitBurst(alerts, sentAt, now);
  sentAt = sent;
  const total = alerts.length;
  for (const alert of shown) show(buildNotification(alert, total), alert.accountId);
  if (summarized > 0) show(buildSummary(summarized));
}

/** ¿El mensaje viene de una pestaña de Gavriel? Los avisos no se aceptan de ninguna otra página ni contexto. */
export function fromGavriel(sender: { url?: string | undefined; tab?: { url?: string | undefined } | undefined } | undefined): boolean {
  const url = sender?.tab?.url ?? sender?.url ?? '';
  return url.startsWith('https://app.gavriel.com.ar/');
}

export function installNotifications(): void {
  chrome.runtime.onMessage.addListener((message: unknown, sender?: chrome.runtime.MessageSender) => {
    const m = asRecord(message);
    if (m?.type === 'gv-alerts' && Array.isArray(m.alerts)) {
      if (!fromGavriel(sender)) return false;
      notifyAlerts(m.alerts.filter(isAlert).slice(0, 200));
    } else if (m?.type === 'gv-test-alert' && (fromGavriel(sender) || (sender?.url ?? '').startsWith(chrome.runtime.getURL('')))) {
      show(buildNotification(TEST_ALERT, 0));
    }
    return false;
  });

  chrome.notifications.onClicked.addListener(async (id) => {
    let accountId = accountOf.get(id);
    if (!accountId) {
      try {
        const value = asRecord((await chrome.storage.session.get(NOTIF_KEY))[NOTIF_KEY])?.[id];
        if (typeof value === 'string') accountId = value;
      } catch {
        /* sin respaldo: abre el panel */
      }
    }
    chrome.notifications.clear(id);
    const url = accountId ? accountUrl(accountId) : 'https://app.gavriel.com.ar/monitoring-panel';
    void chrome.tabs.query({ url: 'https://app.gavriel.com.ar/*' }).then((tabs) => {
      const tab = tabs[0];
      if (tab?.id !== undefined) {
        void chrome.tabs.update(tab.id, { url, active: true });
        if (tab.windowId !== undefined) void chrome.windows.update(tab.windowId, { focused: true });
      } else {
        void chrome.tabs.create({ url });
      }
    });
  });
}
