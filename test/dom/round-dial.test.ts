import { describe, expect, test } from 'bun:test';
import { RDIAL_REQUEST_EVENT, RDIAL_RESULT_EVENT } from '../../src/shared/constants';
import { installRoundDial } from '../../src/content/round-dial';
import { ROUND_DIAL_ATTR, type DialContact } from '../../src/shared/round-dial';

const wait = (ms = 15): Promise<void> => new Promise((r) => setTimeout(r, ms));

function server(opts: { contacts?: DialContact[]; busy?: boolean; auth?: string; fetchStatus?: number }) {
  const doc = document.implementation.createHTMLDocument('puente');
  (window as { __gvRoundDial?: boolean }).__gvRoundDial = false;
  const fetches: { url: string; method: string; body: unknown }[] = [];
  const dialed: { n: string; o: unknown }[] = [];
  const phone = {
    calling: opts.busy ?? false,
    incoming: null,
    isRegistered: true,
    call: (n: string, o?: unknown) => void dialed.push({ n, o }),
  };
  const fetchFn = ((url: string, init: RequestInit) => {
    fetches.push({ url, method: String(init.method), body: init.body ? JSON.parse(String(init.body)) : null });
    return Promise.resolve(new Response('{}', { status: opts.fetchStatus ?? 201 }));
  }) as unknown as typeof fetch;
  installRoundDial({ getAuth: () => opts.auth, fetchFn, doc, cachedContacts: () => opts.contacts ?? [], softphone: () => phone });
  const replies: Record<string, unknown>[] = [];
  doc.addEventListener(RDIAL_RESULT_EVENT, (e) => replies.push(JSON.parse(String((e as CustomEvent).detail)) as Record<string, unknown>));
  return {
    doc,
    fetches,
    dialed,
    replies,
    enable: () => doc.documentElement.setAttribute(ROUND_DIAL_ATTR, ''),
    ask: (id: number, payload: Record<string, unknown>) => doc.dispatchEvent(new CustomEvent(RDIAL_REQUEST_EVENT, { detail: JSON.stringify({ id, ...payload }) })),
  };
}

const contacts: DialContact[] = [
  { name: 'Ana', phone: '342-537-0985', order: 1 },
  { name: 'Beto', phone: '342-000-1111', order: 2 },
];

describe('llamada de la ronda desde cualquier pantalla (mundo de la página)', () => {
  test('sin el atributo de la ronda no hace nada', async () => {
    const s = server({ contacts, auth: 'Bearer x' });
    s.ask(1, { accountId: 'acc1', index: 0, name: 'Ana' });
    await wait();
    expect(s.fetches).toHaveLength(0);
    expect(s.dialed).toHaveLength(0);
    expect(s.replies[0]).toMatchObject({ ok: false, error: 'off' });
  });

  test('registra el contacto como el botón y llama; nunca devuelve el número', async () => {
    const s = server({ contacts, auth: 'Bearer x' });
    s.enable();
    s.ask(2, { accountId: 'acc1', index: 1, name: 'beto' });
    await wait();
    expect(s.fetches).toEqual([{ url: '/api/accounts/acc1/contact', method: 'POST', body: { contactType: 'phone', phoneNumber: '3420001111', contactName: 'Beto' } }]);
    expect(s.dialed).toEqual([{ n: '3420001111', o: { accountId: 'acc1' } }]);
    expect(s.replies[0]).toMatchObject({ ok: true });
    expect(JSON.stringify(s.replies)).not.toContain('3420001111');
  });

  test('con una llamada en curso, o el nombre no coincide: ni escribe ni llama', async () => {
    const busy = server({ contacts, auth: 'Bearer x', busy: true });
    busy.enable();
    busy.ask(3, { accountId: 'acc1', index: 0, name: 'Ana' });
    const wrong = server({ contacts, auth: 'Bearer x' });
    wrong.enable();
    wrong.ask(4, { accountId: 'acc1', index: 0, name: 'Carla' });
    await wait();
    expect(busy.replies[0]).toMatchObject({ ok: false, error: 'busy' });
    expect(wrong.replies[0]).toMatchObject({ ok: false, error: 'mismatch' });
    expect([...busy.fetches, ...wrong.fetches, ...busy.dialed, ...wrong.dialed]).toHaveLength(0);
  });

  test('pedido inválido: no contesta ni ejecuta', async () => {
    const s = server({ contacts, auth: 'Bearer x' });
    s.enable();
    s.ask(5, { accountId: '../otra', index: 0, name: 'Ana' });
    await wait();
    expect(s.replies).toHaveLength(0);
    expect(s.fetches).toHaveLength(0);
  });
});
