/**
 * Llamada de la ronda desde cualquier pantalla (mundo de la página, world: MAIN). Ver shared/round-dial.ts.
 *
 * Hace lo mismo que el botón «Llamar» del contacto en Gavriel: registra el contacto en el historial de la cuenta
 * (`POST /api/accounts/<id>/contact`, la única escritura de este archivo) y llama con el softphone de la página. El número
 * nunca sale de este mundo: el mundo aislado manda cuenta, fila y nombre y recibe si se pudo.
 *
 * De dónde salen los contactos, en orden: el caché de TanStack Query de la página (`["account", id]`, la cuenta que Gavriel
 * ya trajo; nunca se lee otra clave) o, si no está, `GET /api/account-contacts?accountId=<id>` (la misma lectura del índice).
 * La sesión es la cabecera que la página ya mandó (net-tap.ts): se queda en memoria y los pedidos son de ruta relativa.
 */
import { fault } from '../shared/fault';
import { RDIAL_REQUEST_EVENT, RDIAL_RESULT_EVENT } from '../shared/constants';
import { serveRpc } from '../shared/page-rpc';
import { type DialContact, ROUND_DIAL_ATTR, contactAuditRequest, parseDialContacts, pickDialContact, validateDialRequest } from '../shared/round-dial';
import { findSipContext } from './sip-bridge';

interface Fiber {
  child: Fiber | null;
  sibling: Fiber | null;
  memoizedProps?: Record<string, unknown> | null;
}

interface QueryClientLike {
  getQueryData: (key: readonly unknown[]) => unknown;
}

const isQueryClient = (value: unknown): value is QueryClientLike =>
  typeof value === 'object' && value !== null && typeof (value as QueryClientLike).getQueryData === 'function' && typeof (value as { getQueryCache?: unknown }).getQueryCache === 'function';

/** El QueryClient de la página: el `client` del proveedor de TanStack Query, a pocos pasos de la raíz de React. */
export function findQueryClient(doc: Document = document): QueryClientLike | null {
  const root = doc.getElementById('root');
  if (!root) return null;
  const key = Object.keys(root).find((k) => k.startsWith('__reactContainer$'));
  const start = key ? (root as unknown as Record<string, Fiber | undefined>)[key] : undefined;
  const stack: Fiber[] = start ? [start] : [];
  for (let seen = 0; stack.length > 0 && seen < 400; seen++) {
    const fiber = stack.pop()!;
    const client = fiber.memoizedProps?.client;
    if (isQueryClient(client)) return client;
    if (fiber.sibling) stack.push(fiber.sibling);
    if (fiber.child) stack.push(fiber.child);
  }
  return null;
}

declare global {
  interface Window {
    __gvRoundDial?: boolean;
  }
}

export interface RoundDialDeps {
  getAuth: () => string | undefined;
  fetchFn?: typeof fetch;
  doc?: Document;
  /** Para pruebas: contactos del caché y softphone. */
  cachedContacts?: (accountId: string) => DialContact[];
  softphone?: () => { calling: boolean; incoming: unknown; isRegistered?: unknown; call: (n: string, o?: { accountId: string }) => unknown } | null;
}

export function installRoundDial(deps: RoundDialDeps): void {
  if (window.__gvRoundDial) return;
  window.__gvRoundDial = true;
  const doc = deps.doc ?? document;
  const fetchFn = deps.fetchFn ?? window.fetch.bind(window);
  const cached =
    deps.cachedContacts ??
    ((accountId: string): DialContact[] => {
      try {
        return parseDialContacts(findQueryClient(doc)?.getQueryData(['account', accountId]));
      } catch (error) {
        fault('rdial-cache', error);
        return [];
      }
    });
  const softphone = deps.softphone ?? (() => findSipContext(doc) as ReturnType<NonNullable<RoundDialDeps['softphone']>>);

  serveRpc(
    { request: RDIAL_REQUEST_EVENT, result: RDIAL_RESULT_EVENT },
    async (payload) => {
      // Con la ronda apagada (sin el atributo que pone el mundo aislado) este puente no hace nada de nada
      if (!doc.documentElement.hasAttribute(ROUND_DIAL_ATTR)) return { ok: false, error: 'off' };
      const req = validateDialRequest(payload);
      if (!req) return undefined; // pedido inválido: ni se ejecuta ni se contesta
      const sip = softphone();
      if (!sip || typeof sip.call !== 'function' || sip.isRegistered === false) return { ok: false, error: 'no-sip' };
      if (sip.calling || sip.incoming) return { ok: false, error: 'busy' };

      let contacts = cached(req.accountId);
      const auth = deps.getAuth();
      if (contacts.length === 0) {
        if (!auth) return { ok: false, error: 'sin-sesion' };
        try {
          const response = await fetchFn(`/api/account-contacts?accountId=${encodeURIComponent(req.accountId)}`, {
            method: 'GET',
            headers: { Authorization: auth, Accept: 'application/json' },
            credentials: 'same-origin',
          });
          if (!response.ok) return { ok: false, error: response.status === 401 ? 'sin-sesion' : 'no-contact' };
          contacts = parseDialContacts(await response.json());
        } catch {
          return { ok: false, error: 'red' };
        }
      }
      const pick = pickDialContact(contacts, req.index, req.name);
      if ('error' in pick) return { ok: false, error: pick.error };

      // 1) El registro en el historial, como el botón de Gavriel (si falla, Gavriel llama igual; acá también)
      let audit = 0;
      const request = contactAuditRequest(req.accountId, pick.digits, pick.name);
      if (request && auth) {
        try {
          const response = await fetchFn(request.path, {
            method: 'POST',
            headers: { Authorization: auth, Accept: 'application/json', 'Content-Type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify(request.body),
          });
          audit = response.status;
        } catch (error) {
          fault('rdial-audit', error);
          audit = -1;
        }
      }
      // 2) La llamada, con el softphone de la página (se vuelve a mirar: durante el registro pudo entrar una llamada)
      const now = softphone();
      if (!now || now.calling || now.incoming) return { ok: false, error: 'busy', audit };
      try {
        now.call(pick.digits, { accountId: req.accountId });
      } catch (error) {
        fault('rdial-call', error);
        return { ok: false, error: 'no-sip', audit };
      }
      return { ok: true, audit };
    },
    doc,
  );
}
