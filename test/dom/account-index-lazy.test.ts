import { afterEach, describe, expect, test } from 'bun:test';
import { type IndexStore, createAccountIndex } from '../../src/content/account-index';

const account = (n: string, name: string) => ({ id: `id${n}`, number: n, name, status: 'Activa', phone: '', contacts: [] });

/** Almacén mínimo con algo ya guardado y fresco: `start()` lo adopta sin pedir nada. */
function storeWith(accounts: ReturnType<typeof account>[]): IndexStore {
  const saved = { updatedAt: Date.now(), complete: true, accounts };
  return { load: async () => saved, save: async () => {}, exclusive: async (fn) => void (await fn()) };
}

const g = globalThis as { requestIdleCallback?: unknown };
const original = g.requestIdleCallback;
afterEach(() => {
  g.requestIdleCallback = original;
});

describe('índice: armado perezoso de las filas de búsqueda', () => {
  test('sin momento ocioso, la primera búsqueda ya ve lo guardado', async () => {
    g.requestIdleCallback = undefined;
    const index = createAccountIndex({ request: async () => null, store: storeWith([account('1234', 'ALMACEN LA ESQUINA')]) });
    await index.start();
    expect(index.search('esquina').map((r) => r.number)).toEqual(['1234']);
    expect(index.byNumber('1234')?.name).toBe('ALMACEN LA ESQUINA');
  });

  test('byNumber: número repetido o inexistente no devuelve nada (el cierre rápido no adivina)', async () => {
    g.requestIdleCallback = undefined;
    const index = createAccountIndex({ request: async () => null, store: storeWith([account('7', 'A'), account('7 ', 'B'), account('8', 'C')]) });
    await index.start();
    expect(index.byNumber('7')).toBeNull();
    expect(index.byNumber('8')?.name).toBe('C');
    expect(index.byNumber('9')).toBeNull();
    expect(index.byNumber(' ')).toBeNull();
  });

  test('con momento ocioso, las filas se arman ahí (una sola vez por tanda) y la búsqueda sigue correcta', async () => {
    const queued: (() => void)[] = [];
    g.requestIdleCallback = (cb: () => void) => queued.push(cb);
    const index = createAccountIndex({ request: async () => null, store: storeWith([account('1', 'UNO'), account('2', 'DOS')]) });
    await index.start();
    expect(queued).toHaveLength(1); // aunque se hayan adoptado varias veces, un solo pedido de tiempo libre
    queued[0]!();
    expect(index.search('dos').map((r) => r.number)).toEqual(['2']);
    expect(index.search('uno').map((r) => r.number)).toEqual(['1']);
  });

  test('reload con la versión avisada: no relee los datos si ya los tiene o si lo guardado tiene menos cuentas', async () => {
    g.requestIdleCallback = undefined;
    const accounts = [account('1', 'A'), account('2', 'B')];
    const saved = { updatedAt: Date.now(), complete: true, accounts };
    let loads = 0;
    const store: IndexStore = { load: async () => (loads++, saved), save: async () => {}, exclusive: async (fn) => void (await fn()) };
    const index = createAccountIndex({ request: async () => null, store });
    await index.start();
    expect(loads).toBe(1);
    await index.reload({ updatedAt: saved.updatedAt, count: 2, complete: true });
    await index.reload({ updatedAt: saved.updatedAt + 1, count: 1, complete: false });
    expect(loads).toBe(1);
    await index.reload({ updatedAt: saved.updatedAt + 5, count: 3, complete: true });
    await index.reload({ updatedAt: 0, count: 2, complete: false, failures: 2, lastError: 'x' }); // un fallo de otra pestaña se muestra
    await index.reload(); // sin versión: lee como antes
    expect(loads).toBe(4);
  });
});
