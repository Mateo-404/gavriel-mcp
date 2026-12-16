/**
 * Mundo de la página: arma el resumen de la cuenta abierta con el caché de Gavriel (ver shared/account-summary.ts). Solo lee
 * tres claves fijas, nunca `account-secrets`, y no hace ningún pedido a la red. Si el caché todavía no tiene la cuenta, no
 * contesta (el celular muestra «Cargando…» y vuelve a pedir).
 */
import { ASUM_REQUEST_EVENT, ASUM_RESULT_EVENT } from '../shared/constants';
import { summarize } from '../shared/account-summary';
import { serveRpc } from '../shared/page-rpc';
import { findQueryClient } from './round-dial';

declare global {
  interface Window {
    __gvAccountSummary?: boolean;
  }
}

export function installAccountSummary(): void {
  if (window.__gvAccountSummary) return;
  window.__gvAccountSummary = true;
  serveRpc({ request: ASUM_REQUEST_EVENT, result: ASUM_RESULT_EVENT }, (payload) => {
    const id = payload.accountId;
    if (typeof id !== 'string' || !/^[\w-]{1,64}$/.test(id)) return undefined;
    const client = findQueryClient();
    if (!client) return undefined;
    const summary = summarize(client.getQueryData(['account', id]), client.getQueryData(['account-devices', id]), client.getQueryData(['account-services', id]));
    return summary ? { summary } : undefined;
  });
}
