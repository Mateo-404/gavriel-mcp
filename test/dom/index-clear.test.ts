import { expect, test } from 'bun:test';

const stub = (globalThis as unknown as { __chromeStub: { data: Record<string, unknown>; emit: (c: Record<string, unknown>) => void } }).__chromeStub;
const wait = (ms = 20): Promise<void> => new Promise((r) => setTimeout(r, ms));

test('«Borrar índice» borra todo lo guardado de cuentas y contactos, y avisa cuántas había', async () => {
  document.body.innerHTML = '<button id="index-clear"></button><small id="index-clear-status"></small>';
  stub.data.accountIndexMeta = { updatedAt: 1, complete: true, count: 1844 };
  stub.data.accountIndexData = [['a', '1', 'X', '', '', []]];
  stub.data.accountIndex = { accounts: [] };
  stub.data.accountIndexLock = 1;
  stub.data.autoRoundLog = [{ keep: true }]; // lo demás no se toca
  await import('../../src/options/index-clear-ui');
  await wait();
  const button = document.getElementById('index-clear') as HTMLButtonElement;
  expect(document.getElementById('index-clear-status')!.textContent).toContain('1.844');
  expect(button.disabled).toBe(false);

  button.click();
  await wait();
  expect(Object.keys(stub.data).filter((k) => k.startsWith('accountIndex'))).toEqual([]);
  expect(stub.data.autoRoundLog).toEqual([{ keep: true }]);
  expect(button.disabled).toBe(true);
  expect(document.getElementById('index-clear-status')!.textContent).toBe('No hay índice guardado.');
});
