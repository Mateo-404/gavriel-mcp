import { describe, expect, test } from 'bun:test';
import { ALLOWED_PATH } from '../../src/content/gavriel-api';
import { type IndexStore, type SavedIndex, createAccountIndex } from '../../src/content/account-index';
import { parseContactsBulk } from '../../src/shared/account-search';

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const until = async (ok: () => boolean): Promise<void> => {
  for (let i = 0; i < 400 && !ok(); i++) await wait(5);
};

const ACCOUNTS = 250;
const PER_ACCOUNT = 3;
const accountId = (i: number): string => `acc-${i}`;
const contactsOf = (i: number): Array<{ name: string; phone: string; phone2: string }> =>
  Array.from({ length: PER_ACCOUNT }, (_, k) => ({ name: `Contacto ${i}-${k}`, phone: `34255${String(i).padStart(3, '0')}${k}`, phone2: '' }));

const accountsPage = (n: number, limit: number): unknown => {
  const from = (n - 1) * limit;
  const data = Array.from({ length: Math.max(0, Math.min(limit, ACCOUNTS - from)) }, (_, k) => {
    const i = from + k;
    return { id: accountId(i), accountNumber: String(1000 + i), name: `Cuenta ${i}`, currentStatus: 'Activa', phone: '' };
  });
  return { data: { data, meta: { pagination: { pages: Math.ceil(ACCOUNTS / limit) } } } };
};

type Variant = 'ok' | 'sin-cuenta' | 'distinto' | 'no-existe' | 'sin-paginacion' | 'error-500';

function setup(variant: Variant) {
  const requests: string[] = [];
  const statuses: string[] = [];
  let saved: SavedIndex | null = null;
  const store: IndexStore = { load: async () => saved, save: async (d) => void (saved = d), exclusive: (fn) => fn() };
  const request = async (path: string) => {
    requests.push(path);
    const accounts = /^\/api\/accounts\?page=(\d+)&limit=(\d+)$/.exec(path);
    if (accounts) return { status: 200, body: accountsPage(Number(accounts[1]), Number(accounts[2])) };
    const one = /^\/api\/account-contacts\?accountId=acc-(\d+)$/.exec(path);
    if (one) return { status: 200, body: { data: contactsOf(Number(one[1])) } };
    const bulk = /^\/api\/account-contacts\?page=(\d+)&limit=(\d+)$/.exec(path);
    if (bulk) {
      if (variant === 'no-existe') return { status: 404 };
      if (variant === 'error-500') return { status: 500 };
      const page = Number(bulk[1]);
      const limit = Number(bulk[2]);
      const all = Array.from({ length: ACCOUNTS }, (_, i) =>
        contactsOf(i).map((c) => ({
          ...c,
          ...(variant === 'sin-cuenta' ? {} : { accountId: accountId(i) }),
          ...(variant === 'distinto' ? { name: `${c.name} (otro)` } : {}),
        })),
      ).flat();
      const slice = all.slice((page - 1) * limit, page * limit);
      const pagination = variant === 'sin-paginacion' ? undefined : { pages: Math.ceil(all.length / limit) };
      return { status: 200, body: { data: { data: slice, meta: { pagination } } } };
    }
    return { status: 404 };
  };
  const index = createAccountIndex({ request, store, sleep: () => Promise.resolve(), now: () => 1_000_000, onStatus: (s) => statuses.push(s) });
  const perAccount = (): number => requests.filter((r) => /accountId=/.test(r)).length;
  const bulk = (): number => requests.filter((r) => /account-contacts\?page=/.test(r)).length;
  return { index, requests, statuses, saved: () => saved, perAccount, bulk };
}

describe('índice de cuentas: contactos en bloque', () => {
  test('con el listado completo de fiar, 250 cuentas se arman con unas decenas de pedidos y no uno por cuenta', async () => {
    const t = setup('ok');
    await t.index.start();
    await until(() => t.saved()?.complete === true);
    expect(t.saved()).toMatchObject({ complete: true });
    expect(t.index.size()).toBe(ACCOUNTS);
    expect(t.bulk()).toBe(Math.ceil((ACCOUNTS * PER_ACCOUNT) / 100)); // 8 páginas
    expect(t.perAccount()).toBe(3); // solo la muestra de comprobación
    expect(t.requests.length).toBeLessThan(20); // contra ~254 del método por cuenta
    expect(t.statuses.at(-1)).toContain(`${ACCOUNTS} cuentas`);
    expect(t.statuses.at(-1)).toMatch(/en \d+ pedidos en vez de 250/);
    // el índice sirve igual: se encuentra una cuenta por el nombre de un contacto y por su teléfono
    expect(t.index.search('Contacto 120-1')[0]?.id).toBe('acc-120');
    expect(t.index.byPhone('342551201')[0]?.id).toBe('acc-120'); // el teléfono del contacto 120-1
    // y lo guardado trae los contactos de cada cuenta
    expect(t.saved()!.accounts.every((a) => a.contacts.length === PER_ACCOUNT)).toBe(true);
  });

  test('si los contactos no dicen a qué cuenta pertenecen, no se confía: vuelve al método por cuenta y el resultado es el mismo', async () => {
    const t = setup('sin-cuenta');
    await t.index.start();
    await until(() => t.saved()?.complete === true);
    expect(t.bulk()).toBe(1); // se probó una sola página
    expect(t.perAccount()).toBe(ACCOUNTS);
    expect(t.index.size()).toBe(ACCOUNTS);
    expect(t.index.search('Contacto 120-1')[0]?.id).toBe('acc-120');
    expect(t.statuses.join('|')).toContain('contactos en bloque no disponibles (hay contactos sin cuenta)');
  });

  test('si el listado no coincide con la lectura por cuenta (muestra de comprobación), se descarta entero', async () => {
    const t = setup('distinto');
    await t.index.start();
    await until(() => t.saved()?.complete === true);
    expect(t.statuses.join('|')).toContain('no coincide con la lectura por cuenta');
    expect(t.saved()!.accounts[7]!.contacts[0]!.name).toBe('Contacto 7-0'); // el nombre de la lectura por cuenta, no el del listado
    expect(t.perAccount()).toBeGreaterThanOrEqual(ACCOUNTS);
  });

  test.each(['no-existe', 'error-500', 'sin-paginacion'] as const)('si el listado falla o no trae paginación (%s), arma por cuenta igual', async (variant) => {
    const t = setup(variant);
    await t.index.start();
    await until(() => t.saved()?.complete === true);
    expect(t.saved()).toMatchObject({ complete: true });
    expect(t.index.size()).toBe(ACCOUNTS);
    expect(t.perAccount()).toBe(ACCOUNTS);
    expect(t.statuses.join('|')).toContain('contactos en bloque no disponibles');
  });

  test('una cuenta con 3 contactos en el listado no pierde ninguno entre páginas (los contactos de una cuenta pueden caer en dos páginas)', async () => {
    // 250 cuentas x 3 contactos = 750; con límite de 100 hay cuentas cuyos contactos quedan partidos entre dos páginas
    const t = setup('ok');
    await t.index.start();
    await until(() => t.saved()?.complete === true);
    const split = t.saved()!.accounts.filter((a) => a.contacts.length !== PER_ACCOUNT);
    expect(split).toEqual([]);
    expect(t.saved()!.accounts[33]!.contacts.map((c) => c.name)).toEqual(['Contacto 33-0', 'Contacto 33-1', 'Contacto 33-2']);
  });
});

describe('listado completo de contactos: lectura y ruta permitida', () => {
  test('parseContactsBulk agrupa por cuenta, acepta la cuenta anidada y cuenta los que no la dicen', () => {
    const parsed = parseContactsBulk({
      data: {
        data: [
          { name: 'Ana', phone: '1', accountId: 'a' },
          { name: 'Beto', phone: '2', account: { id: 'a' } },
          { name: 'Carla', phone: '3', accountId: 'b' },
          { name: 'Sin cuenta', phone: '4' },
          { phone: '5', accountId: 'c' }, // sin nombre: se ignora
        ],
        meta: { pagination: { pages: 7 } },
      },
    })!;
    expect(parsed.pages).toBe(7);
    expect(parsed.count).toBe(3);
    expect(parsed.withoutAccount).toBe(1);
    expect(parsed.byAccount.get('a')!.map((c) => c.name)).toEqual(['Ana', 'Beto']);
    expect(parsed.byAccount.get('b')!.map((c) => c.name)).toEqual(['Carla']);
    expect(parseContactsBulk('nada')).toBeNull();
    expect(parseContactsBulk({ data: { total: 3 } })).toBeNull();
  });

  test('la nueva ruta es solo lectura y con parámetros numéricos; lo demás sigue sin pasar', () => {
    expect(ALLOWED_PATH.test('/api/account-contacts?page=1&limit=100')).toBe(true);
    expect(ALLOWED_PATH.test('/api/account-contacts?accountId=abc-1')).toBe(true);
    for (const bad of [
      '/api/account-contacts?page=a&limit=100',
      '/api/account-contacts?page=1&limit=100&x=1',
      '/api/account-contacts?page=1&limit=1000',
      '/api/account-contacts?page=12345&limit=100',
      '/api/account-contacts',
      '/api/account-contacts/5',
      '/api/account-secrets?page=1&limit=100',
      'https://otro.com/api/account-contacts?page=1&limit=100',
    ]) {
      expect(ALLOWED_PATH.test(bad), bad).toBe(false);
    }
  });
});
