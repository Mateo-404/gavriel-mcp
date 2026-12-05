/** Cliente (mundo aislado) del puente de la llamada de la ronda desde cualquier pantalla (ver round-dial.ts). */
import { RDIAL_REQUEST_EVENT, RDIAL_RESULT_EVENT } from '../shared/constants';
import { createRpcClient } from '../shared/page-rpc';
import { dialErrorMessage } from '../shared/round-dial';

/** Leer los contactos, registrar y marcar puede llevar un par de pedidos a la red. */
const TIMEOUT_MS = 8000;

/** true si arrancó la llamada; si no, el texto para el aviso. */
export type RemoteDial = (accountId: string, index: number, name: string) => Promise<true | string>;

export function createRoundDialClient(): RemoteDial {
  const call = createRpcClient<{ ok?: boolean; error?: string }>({ request: RDIAL_REQUEST_EVENT, result: RDIAL_RESULT_EVENT }, TIMEOUT_MS);
  return async (accountId, index, name) => {
    const result = await call({ accountId, index, name });
    if (!result) return dialErrorMessage('timeout');
    return result.ok === true ? true : dialErrorMessage(String(result.error ?? ''));
  };
}
