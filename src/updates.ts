/** Fondo: mira si hay una versión nueva al abrir el navegador y al instalar o actualizar (sin alarmas ni permisos extra). */
import { checkUpdate } from './shared/update-check';

export function installUpdateCheck(): void {
  const run = (): void => void checkUpdate(false);
  chrome.runtime.onStartup.addListener(run);
  chrome.runtime.onInstalled.addListener(run);
}
