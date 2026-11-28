import { describe, expect, test } from 'bun:test';
import { GACT_REQUEST_EVENT, GACT_RESULT_EVENT } from '../../src/shared/constants';
import { ENABLED_ATTR, installGavrielActions } from '../../src/content/gavriel-actions';

const wait = (ms = 15): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Un servidor del puente en un documento propio: no se cruza con otros archivos de test que también lo instalan (bundle-smoke). */
function server(fetchFn: typeof fetch, getAuth: () => string | undefined) {
  const doc = document.implementation.createHTMLDocument('puente');
  (window as { __gvGavrielActions?: boolean }).__gvGavrielActions = false;
  installGavrielActions(getAuth, fetchFn, doc);
  const replies: string[] = [];
  doc.addEventListener(GACT_RESULT_EVENT, (e) => replies.push(String((e as CustomEvent).detail)));
  return {
    doc,
    replies,
    enable: (on: boolean): void => void (on ? doc.documentElement.setAttribute(ENABLED_ATTR, '') : doc.documentElement.removeAttribute(ENABLED_ATTR)),
    ask: (id: number, payload: Record<string, unknown>): void => void doc.dispatchEvent(new CustomEvent(GACT_REQUEST_EVENT, { detail: JSON.stringify({ id, ...payload }) })),
  };
}

describe('puente de acciones (mundo de la página)', () => {
  test('con el ajuste apagado no hace nada; prendido solo ejecuta lo validado y nunca devuelve la sesión', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    let auth: string | undefined;
    const fake = ((url: string, init: RequestInit) => {
      calls.push({ url, init });
      return Promise.resolve(new Response(JSON.stringify({ message: 'ok', data: [] }), { status: 200 }));
    }) as unknown as typeof fetch;
    const s = server(fake, () => auth);
    const categories = { method: 'GET', path: '/api/intervention-categories/active' };

    // apagado: ni siquiera con sesión y con un pedido válido
    auth = 'Bearer secreto';
    s.ask(1, categories);
    await wait();
    expect(calls).toHaveLength(0);
    expect(s.replies).toHaveLength(0);

    // prendido, pero sin sesión
    s.enable(true);
    auth = undefined;
    s.ask(2, categories);
    await wait();
    expect(JSON.parse(s.replies[0]!)).toEqual({ id: 2, status: 0, error: 'sin-sesion' });
    expect(calls).toHaveLength(0);

    // prendido y con sesión: lo válido se ejecuta, lo demás ni se pide ni se contesta
    auth = 'Bearer secreto';
    s.ask(3, categories);
    s.ask(4, { method: 'POST', path: '/api/interventions/bulk-transition', body: { accountIds: ['a1', 'b2'], targetStatus: 'in_progress' } });
    s.ask(5, { method: 'PATCH', path: '/api/interventions/i-9', body: { currentStatus: 'closed', categoryId: 'c90', resolution: '.' } });
    s.ask(6, { method: 'DELETE', path: '/api/interventions/i-9' });
    s.ask(7, { method: 'POST', path: '/api/interventions/bulk', body: { accountIds: ['a'], reason: '.' } });
    s.ask(8, { method: 'POST', path: '/api/interventions/bulk-transition', body: { accountIds: ['a'], targetStatus: 'closed' } });
    s.ask(9, { method: 'PATCH', path: '/api/interventions/i-9', body: { currentStatus: 'closed', categoryId: 'c90', resolution: '.', extra: 1 } });
    await wait(40);

    expect(calls.map((c) => `${c.init.method} ${c.url}`)).toEqual([
      'GET /api/intervention-categories/active',
      'POST /api/interventions/bulk-transition',
      'PATCH /api/interventions/i-9',
    ]);
    const post = calls[1]!.init;
    expect(JSON.parse(String(post.body))).toEqual({ accountIds: ['a1', 'b2'], targetStatus: 'in_progress' });
    expect((post.headers as Record<string, string>).Authorization).toBe('Bearer secreto');
    expect((post.headers as Record<string, string>)['Content-Type']).toBe('application/json');
    expect(calls[0]!.init.body).toBeUndefined(); // el GET no manda cuerpo
    expect(post.credentials).toBe('same-origin');

    const answered = s.replies.map((r) => JSON.parse(r) as { id: number });
    expect(answered.map((r) => r.id).sort()).toEqual([2, 3, 4, 5]); // los rechazados no se contestan
    for (const reply of s.replies) expect(reply).not.toContain('secreto');

    // y al apagarlo vuelve a no hacer nada
    s.enable(false);
    s.ask(10, categories);
    await wait();
    expect(calls).toHaveLength(3);
  });

  test('un error de Gavriel devuelve el código y su mensaje; un corte de red, «red»', async () => {
    let mode: 'error' | 'caida' = 'error';
    const fake = (() =>
      mode === 'caida' ? Promise.reject(new Error('net')) : Promise.resolve(new Response(JSON.stringify({ message: 'Intervención ya cerrada' }), { status: 409 }))) as unknown as typeof fetch;
    const s = server(fake, () => 'Bearer t');
    s.enable(true);
    const categories = { method: 'GET', path: '/api/intervention-categories/active' };
    s.ask(1, categories);
    await wait();
    mode = 'caida';
    s.ask(2, categories);
    await wait();
    expect(JSON.parse(s.replies[0]!)).toEqual({ id: 1, status: 409, body: { message: 'Intervención ya cerrada' } });
    expect(JSON.parse(s.replies[1]!)).toEqual({ id: 2, status: 0, error: 'red' });
  });
});
