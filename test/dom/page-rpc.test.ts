import { describe, expect, test } from 'bun:test';
import { createRpcClient, serveRpc } from '../../src/shared/page-rpc';

const channel = { request: 'gv-test-request', result: 'gv-test-result' };

/** Servidor de mentira: guarda los pedidos que llegan (sin contestar solo). */
function listen(): { requests: Array<{ id: number }>; reply: (detail: unknown) => void } {
  const requests: Array<{ id: number }> = [];
  document.addEventListener(channel.request, (event) => requests.push(JSON.parse(String((event as CustomEvent).detail))));
  return { requests, reply: (detail) => document.dispatchEvent(new CustomEvent(channel.result, { detail: typeof detail === 'string' ? detail : JSON.stringify(detail) })) };
}

describe('page-rpc: puente entre mundos', () => {
  test('los ids son al azar y no se repiten (no se pueden adivinar para adelantarse con una respuesta falsa)', async () => {
    const srv = listen();
    const call = createRpcClient(channel, 20);
    await Promise.all(Array.from({ length: 60 }, () => call({ action: 'state' })));
    const ids = srv.requests.map((r) => r.id);
    expect(new Set(ids).size).toBe(60);
    expect(ids.every((id) => Number.isInteger(id) && id > 0)).toBe(true);
    expect(ids.some((id, i) => i > 0 && id === ids[i - 1]! + 1)).toBe(false); // no son consecutivos
  });

  test('una respuesta con otro id se ignora, la correcta se acepta y una repetida no vale', async () => {
    const srv = listen();
    const call = createRpcClient<{ ok: boolean }>(channel, 300);
    const pending = call({ action: 'state' });
    const id = srv.requests.at(-1)!.id;
    srv.reply({ id: id + 1, ok: false }); // falsificada: otro id
    srv.reply('no es json');
    srv.reply({ id, ok: true });
    srv.reply({ id, ok: false }); // repetida: ya se resolvió
    expect(await pending).toEqual({ id, ok: true });
  });

  test('si nadie contesta a tiempo devuelve null', async () => {
    const call = createRpcClient(channel, 10);
    expect(await call({ action: 'state' })).toBeNull();
  });

  test('el servidor ignora pedidos rotos o sin id numérico', async () => {
    const seen: unknown[] = [];
    const answers: string[] = [];
    document.addEventListener('gv-srv-result', (event) => answers.push(String((event as CustomEvent).detail)));
    serveRpc({ request: 'gv-srv-request', result: 'gv-srv-result' }, (payload) => (seen.push(payload.action), { ok: true }));
    for (const detail of ['no es json', JSON.stringify({ id: 'x', action: 'a' }), JSON.stringify({ action: 'b' }), JSON.stringify({ id: 7, action: 'c' })]) {
      document.dispatchEvent(new CustomEvent('gv-srv-request', { detail }));
    }
    await new Promise((r) => setTimeout(r, 20));
    expect(seen).toEqual(['c']);
    expect(answers.map((a) => JSON.parse(a))).toEqual([{ id: 7, ok: true }]);
  });
});
