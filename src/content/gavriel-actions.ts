/**
 * Acciones del cierre rápido de cuentas seleccionadas (mundo de la página, world: MAIN). Es el único lugar donde la extensión
 * escribe en la API de Gavriel, y solo las cuatro operaciones de shared/intervention-actions.ts (`validateAction`): las mismas
 * que hace la página al cerrar una intervención a mano.
 *
 * Igual que gavriel-api.ts: usa la cabecera de sesión que la página ya mandó (net-tap.ts), que se queda en la memoria de este
 * mundo y nunca sale; los pedidos son de ruta relativa (solo a app.gavriel.com.ar) y el mundo aislado recibe solo el código y el
 * cuerpo de la respuesta, nunca cabeceras. Un pedido que no pase la validación ni se ejecuta ni se contesta.
 */
import { ATTR } from '../shared/html-attrs';
import { GACT_REQUEST_EVENT, GACT_RESULT_EVENT } from '../shared/constants';
import { validateAction } from '../shared/intervention-actions';
import { serveRpc } from '../shared/page-rpc';

/** Atributo de <html> que pone bridge.ts mientras el ajuste «Cierre rápido de cuentas seleccionadas» está prendido. */
export const ENABLED_ATTR = ATTR.closeSel;

declare global {
  interface Window {
    __gvGavrielActions?: boolean;
  }
}

export function installGavrielActions(
  getAuth: () => string | undefined,
  fetchFn: typeof fetch = window.fetch.bind(window),
  doc: Document = document,
): void {
  if (window.__gvGavrielActions) return;
  window.__gvGavrielActions = true;
  serveRpc(
    { request: GACT_REQUEST_EVENT, result: GACT_RESULT_EVENT },
    async (payload) => {
      // Con el ajuste apagado (sin el atributo que pone bridge.ts) este puente no hace nada de nada
      if (!doc.documentElement.hasAttribute(ENABLED_ATTR)) return undefined;
      const action = validateAction({ method: payload.method, path: payload.path, ...('body' in payload ? { body: payload.body } : {}) });
      if (!action) return undefined; // no permitido: ni se pide ni se contesta
      const auth = getAuth();
      if (!auth) return { status: 0, error: 'sin-sesion' };
      const headers: Record<string, string> = { Authorization: auth, Accept: 'application/json' };
      const init: RequestInit = { method: action.method, headers, credentials: 'same-origin' };
      if (action.method !== 'GET') {
        headers['Content-Type'] = 'application/json';
        init.body = JSON.stringify(action.body);
      }
      try {
        const response = await fetchFn(action.path, init);
        let body: unknown;
        try {
          body = await response.json();
        } catch {
          body = undefined; // sin cuerpo o no es JSON
        }
        return { status: response.status, ...(body !== undefined ? { body } : {}) };
      } catch {
        return { status: 0, error: 'red' };
      }
    },
    doc,
  );
}
