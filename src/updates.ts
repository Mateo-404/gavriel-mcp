/** Fondo: mira si hay una versión nueva al abrir el navegador y al instalar o actualizar (sin alarmas ni permisos extra). */
import { checkUpdate } from './shared/update-check';
import { fromGavriel } from './notifications';
import { isRecord } from './shared/schema';

/** Ajustes › Actualizaciones en modo «instalar ya» (lo pide el aviso de Gavriel). */
export const UPDATE_PAGE = 'options/options.html#actualizar-auto';
/** Ajustes › Atajos (lo pide «?» en Gavriel). */
export const SHORTCUTS_PAGE = 'options/options.html#atajos';

export function installUpdateCheck(): void {
  const run = (): void => void checkUpdate(false);
  chrome.runtime.onStartup.addListener(run);
  chrome.runtime.onInstalled.addListener(run);
  // El aviso dentro de Gavriel no puede escribir archivos: pide abrir la página que sí puede
  chrome.runtime.onMessage.addListener((message: unknown, sender) => {
    if (isRecord(message) && message.type === 'gv-open-update' && fromGavriel(sender)) void chrome.tabs.create({ url: chrome.runtime.getURL(UPDATE_PAGE) });
    // Cada pestaña de Gavriel que se abre pregunta (como mucho una consulta por hora a GitHub)
    if (isRecord(message) && message.type === 'gv-check-update' && fromGavriel(sender)) run();
    if (isRecord(message) && message.type === 'gv-open-shortcuts' && fromGavriel(sender)) void chrome.tabs.create({ url: chrome.runtime.getURL(SHORTCUTS_PAGE) });
    return false;
  });
}
