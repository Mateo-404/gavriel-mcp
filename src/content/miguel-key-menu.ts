/**
 * Celular (app gavriel-mobile): «Clave de Miguel» en el menú del ícono de usuario de Gavriel (arriba a la derecha). La clave
 * se carga en una ventana nativa de la app, nunca en la página: acá solo se le pide a la app que la abra.
 */
import { asRecord } from '../shared/schema';

type Host = { ReactNativeWebView?: { postMessage: (m: string) => void } };

export function installMiguelKeyMenu(doc: Document = document): void {
  const host = (globalThis as Host).ReactNativeWebView;
  const proxy = asRecord((globalThis as { __gvMiguel?: unknown }).__gvMiguel);
  if (!host || !proxy) return;
  const ready = proxy.ready === true;

  const add = (): void => {
    const trigger = doc.querySelector<HTMLElement>('.layout-topbar [data-slot="dropdown-menu-trigger"]');
    if (!trigger?.id) return;
    const menu = doc.querySelector<HTMLElement>(`[data-slot="dropdown-menu-content"][aria-labelledby="${CSS.escape(trigger.id)}"]`);
    if (!menu || menu.querySelector('.gv-miguel-key')) return;
    const model = menu.querySelector<HTMLElement>('[data-slot="dropdown-menu-item"]');
    const item = doc.createElement('div');
    item.setAttribute('role', 'menuitem');
    item.tabIndex = -1;
    item.className = `${model?.className ?? ''} gv-miguel-key`;
    item.setAttribute('data-slot', 'dropdown-menu-item');
    item.textContent = ready ? 'Clave de Miguel (cargada)' : 'Cargar clave de Miguel';
    item.addEventListener('click', () => {
      doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); // cierra el menú de Gavriel
      host.postMessage(JSON.stringify({ type: 'miguel-setup' }));
    });
    menu.append(item);
  };
  new MutationObserver(add).observe(doc.body, { childList: true });
}
