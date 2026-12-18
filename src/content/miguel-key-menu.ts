/**
 * Celular (app gavriel-mobile): en el menú del ícono de usuario de Gavriel (arriba a la derecha), «Clave de Miguel» e
 * «Ingreso automático» (correo, contraseña y semilla del código). Todo se carga en ventanas nativas de la app, nunca en la
 * página: acá solo se le pide a la app que las abra.
 */
import { asRecord } from '../shared/schema';

type Host = { ReactNativeWebView?: { postMessage: (m: string) => void } };

export function installMiguelKeyMenu(doc: Document = document): void {
  const host = (globalThis as Host).ReactNativeWebView;
  const proxy = asRecord((globalThis as { __gvMiguel?: unknown }).__gvMiguel);
  if (!host || !proxy) return;
  const ready = proxy.ready === true;
  const auto = (globalThis as { __gvAutoLogin?: unknown }).__gvAutoLogin === true;

  const add = (): void => {
    const trigger = doc.querySelector<HTMLElement>('.layout-topbar [data-slot="dropdown-menu-trigger"]');
    if (!trigger?.id) return;
    const menu = doc.querySelector<HTMLElement>(`[data-slot="dropdown-menu-content"][aria-labelledby="${CSS.escape(trigger.id)}"]`);
    if (!menu || menu.querySelector('.gv-miguel-key')) return;
    const model = menu.querySelector<HTMLElement>('[data-slot="dropdown-menu-item"]');
    const item = (label: string, type: string): HTMLElement => {
      const node = doc.createElement('div');
      node.setAttribute('role', 'menuitem');
      node.tabIndex = -1;
      node.className = `${model?.className ?? ''} gv-miguel-key`;
      node.setAttribute('data-slot', 'dropdown-menu-item');
      node.textContent = label;
      node.addEventListener('click', () => {
        doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); // cierra el menú de Gavriel
        host.postMessage(JSON.stringify({ type }));
      });
      return node;
    };
    menu.append(
      item(ready ? 'Clave de Miguel (cargada)' : 'Cargar clave de Miguel', 'miguel-setup'),
      item(auto ? 'Ingreso automático (activo)' : 'Ingreso automático', 'totp-setup'),
    );
  };
  new MutationObserver(add).observe(doc.body, { childList: true });
}
