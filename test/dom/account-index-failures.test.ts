import { describe, expect, test } from 'bun:test';
import { type IndexStore, type SavedIndex, createAccountIndex, retryDelayMs } from '../../src/content/account-index';

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const until = async (ok: () => boolean): Promise<void> => {
  for (let i = 0; i < 200 && !ok(); i++) await wait(5);
};
const page = (count: number): unknown => ({
  data: { data: Array.from({ length: count }, (_, i) => ({ id: `a${i}`, accountNumber: `${i}`, name: `Cuenta ${i}`, currentStatus: 'Activa', phone: '' })), meta: { pagination: { pages: 1 } } },
});
const contact = { status: 200, body: { data: [{ name: 'Ana', phone: '3425551111', phone2: '' }] } };

function setup(opts: { saved?: SavedIndex | null; accounts?: number; clockRuns?: boolean; reply: (path: string) => { status: number; body?: unknown } }) {
  let saved = opts.saved ?? null;
  const requests: string[] = [];
  const statuses: string[] = [];
  /** Cada espera pedida por el índice (ms), y con `clockRuns` el reloj avanza con ella (como pasaría de verdad). */
  const sleeps: number[] = [];
  let cleared = 0;
  let clock = 1_000_000;
  const store: IndexStore = {
    load: async () => saved,
    save: async (d) => void (saved = d),
    clear: async () => void ((saved = null), cleared++),
    exclusive: (fn) => fn(),
  };
  const request = async (path: string) => {
    requests.push(path);
    return path.startsWith('/api/accounts?page=') ? { status: 200, body: page(opts.accounts ?? 6) } : opts.reply(path);
  };
  const sleep = (ms: number): Promise<void> => {
    sleeps.push(ms);
    if (opts.clockRuns) clock += ms;
    return Promise.resolve();
  };
  const make = () => createAccountIndex({ request, store, sleep, now: () => clock, onStatus: (s) => statuses.push(s) });
  return { make, requests, statuses, sleeps, saved: () => saved, cleared: () => cleared, advance: (ms: number) => void (clock += ms) };
}

describe('índice de cuentas: fallos', () => {
  test('la espera entre armados fallidos crece (2, 4, 8… minutos) y tiene tope de una hora', () => {
    expect([1, 2, 3, 6, 20].map((n) => retryDelayMs(n) / 60_000)).toEqual([2, 4, 8, 60, 60]);
  });

  test('un error sostenido no vuelve a pedir todo en cada recarga: espera, y recién después reintenta', async () => {
    const t = setup({ reply: () => ({ status: 500 }) });
    const first = t.make();
    await first.start();
    await until(() => t.saved()?.failures === 1);
    expect(t.saved()).toMatchObject({ complete: false, failures: 1 });
    const asked = t.requests.length;
    expect(asked).toBeGreaterThan(0);

    // «recarga» enseguida: el armado espera y no pide nada
    const reload = t.make();
    await reload.start();
    await wait(30);
    expect(t.requests.length).toBe(asked);
    expect(t.statuses.at(-1)).toMatch(/reintenta en \d+ min/);

    // pasada la espera, vuelve a intentar (y suma otro fallo)
    t.advance(retryDelayMs(1) + 1000);
    const later = t.make();
    await later.start();
    await until(() => t.saved()?.failures === 2);
    expect(t.requests.length).toBeGreaterThan(asked);
  });

  test('una cuenta suelta con un error del servidor se saltea y el resto se arma completo', async () => {
    const t = setup({ reply: (path) => (path.includes('accountId=a2') ? { status: 500 } : contact) });
    const index = t.make();
    await index.start();
    await until(() => t.saved()?.complete === true);
    expect(t.saved()).toMatchObject({ complete: true });
    expect(t.saved()?.failures).toBeFalsy();
    expect(index.size()).toBe(6);
    expect(t.statuses.at(-1)).toContain('1 sin actualizar');
  });

  test('cuentas que no se pueden leer (403 sin permiso, 404 inexistente) quedan sin contactos y NO cortan el armado ni borran nada', async () => {
    // 15 de 30 cuentas contestan 403 o 404, incluidas muchas seguidas: antes de este arreglo un solo 403 cortaba todo
    const t = setup({
      accounts: 30,
      reply: (path) => {
        const n = Number(/accountId=a(\d+)/.exec(path)![1]);
        return n < 15 ? { status: n % 2 ? 403 : 404 } : contact;
      },
    });
    const index = t.make();
    await index.start();
    await until(() => t.saved()?.complete === true);
    expect(t.saved()).toMatchObject({ complete: true });
    expect(t.cleared()).toBe(0); // un 403 de una cuenta no es sesión vencida
    expect(index.size()).toBe(30);
    expect(t.saved()!.accounts.filter((a) => a.contacts.length > 0)).toHaveLength(15);
    expect(t.statuses.at(-1)).toContain('15 sin permiso o inexistentes');
  });

  test('varias fallas seguidas del servidor (500) cortan el armado y lo dejan incompleto, sin borrar lo guardado', async () => {
    const t = setup({ accounts: 30, reply: () => ({ status: 500 }) });
    await t.make().start();
    await until(() => t.saved()?.failures === 1);
    expect(t.saved()).toMatchObject({ complete: false, failures: 1 });
    expect(t.cleared()).toBe(0);
    expect(t.statuses.at(-1)).toMatch(/estados: 500×\d+/); // el mensaje dice qué contestó el servidor
    expect(t.requests.filter((r) => r.startsWith('/api/account-contacts')).length).toBeLessThan(30 * 4); // no insistió con todas
  });

  test('el motivo del fallo queda guardado y lo ve cualquier pestaña (también al volver a intentar antes de tiempo)', async () => {
    const t = setup({ accounts: 30, reply: () => ({ status: 500 }) });
    await t.make().start();
    await until(() => t.saved()?.failures === 1);
    expect(t.saved()?.lastError).toMatch(/estados: 500×\d+/);
    // otra pestaña (sin armar) que hace reload() ve el motivo en su estado
    const other = t.make();
    await other.reload();
    expect(t.statuses.at(-1)).toMatch(/el armado de otra pestaña falló \(1 seguidos\): incompleto: fallaron \d+ pedidos de contactos \(estados: 500×\d+\)/);
    // y al intentar de nuevo dentro de la espera, el aviso incluye el motivo
    const again = t.make();
    await again.start();
    await wait(30);
    expect(t.statuses.at(-1)).toMatch(/falló \(1 seguidos: incompleto: fallaron .*estados: 500×\d+\)\): reintenta en \d+ min/);
  });

  test('límite de pedidos del servidor (429): pausa larga y común, ritmo más lento y recuperación; el armado termina completo', async () => {
    // el servidor rechaza con 429 los pedidos de contactos número 60 a 66 (como lo hizo el de verdad) y después vuelve a la normalidad
    let contactsAsked = 0;
    const t = setup({
      accounts: 200,
      clockRuns: true,
      reply: () => (++contactsAsked >= 60 && contactsAsked <= 66 ? { status: 429 } : contact),
    });
    await t.make().start();
    await until(() => t.saved()?.complete === true);
    expect(t.saved()).toMatchObject({ complete: true });
    expect(t.saved()!.accounts.filter((a) => a.contacts.length > 0)).toHaveLength(200); // ninguna cuenta quedó sin pedir
    expect(t.cleared()).toBe(0);
    // las esperas ante el límite son largas (5 s y más), no las de 1,5 s de antes
    const long = t.sleeps.filter((ms) => ms >= 5000);
    expect(long.length).toBeGreaterThan(0);
    expect(Math.max(...t.sleeps)).toBeLessThanOrEqual(60_000);
    // después del 429 el ritmo entre pedidos se duplica y de a poco vuelve al normal (120 ms)
    const peak = Math.max(...t.sleeps.filter((ms) => ms <= 2000)); // el ritmo más lento entre pedidos (las pausas por 429 son de 5 s o más)
    expect(peak).toBeGreaterThan(120);
    expect(peak).toBeLessThanOrEqual(2000);
    expect(t.sleeps.at(-1)).toBeLessThan(peak); // y se va recuperando (cada 40 pedidos buenos seguidos se acorta a la mitad)
  });

  test('si el límite sigue (429 sin parar), corta con el motivo claro, no borra nada y espera para reintentar', async () => {
    const t = setup({ accounts: 30, clockRuns: true, reply: () => ({ status: 429 }) });
    await t.make().start();
    await until(() => t.saved()?.failures === 1);
    expect(t.saved()).toMatchObject({ complete: false, failures: 1 });
    expect(t.saved()?.lastError).toMatch(/estados: 429×\d+/);
    expect(t.cleared()).toBe(0);
  });

  test('una racha de 401 en los contactos sí es sesión vencida: se borra lo guardado', async () => {
    const t = setup({ accounts: 30, reply: () => ({ status: 401 }) });
    await t.make().start();
    await until(() => t.cleared() > 0);
    expect(t.cleared()).toBe(1);
    expect(t.saved()).toBeNull();
  });

  test('sesión vencida (401): se borra el índice guardado y la memoria, no queda nada de clientes', async () => {
    const old: SavedIndex = { updatedAt: 0, complete: false, accounts: [{ id: 'x', number: '1', name: 'X', status: '', phone: '', contacts: [] }] };
    let stored: SavedIndex | null = old;
    let cleared = 0;
    const index = createAccountIndex({
      request: async () => ({ status: 401 }), // la lista misma contesta 401
      store: { load: async () => stored, save: async (d) => void (stored = d), clear: async () => void ((stored = null), cleared++), exclusive: (fn) => fn() },
      sleep: () => Promise.resolve(),
      now: () => 1_000_000,
    });
    await index.start();
    await until(() => cleared > 0);
    expect(cleared).toBe(1);
    expect(stored).toBeNull();
    expect(index.size()).toBe(0);
  });

  test('retoma un armado a medias: no vuelve a pedir las cuentas que ya tienen contactos', async () => {
    const withContacts = (id: string): SavedIndex['accounts'][number] => ({ id, number: id, name: id, status: '', phone: '', contacts: [{ name: 'Ana', phone: '1', phone2: '' }] });
    const empty = (id: string): SavedIndex['accounts'][number] => ({ id, number: id, name: id, status: '', phone: '', contacts: [] });
    const partial: SavedIndex = {
      updatedAt: 0,
      complete: false,
      lastAttemptAt: 1_000_000 - 5 * 60_000,
      failures: 0,
      accounts: [withContacts('a0'), withContacts('a1'), withContacts('a2'), empty('a3'), empty('a4'), empty('a5')],
    };
    const t = setup({ saved: partial, reply: () => contact });
    await t.make().start();
    await until(() => t.saved()?.complete === true);
    const asked = t.requests.filter((r) => r.startsWith('/api/account-contacts')).map((r) => /accountId=(\w+)/.exec(r)![1]);
    expect(asked.sort()).toEqual(['a3', 'a4', 'a5']);
  });
});
