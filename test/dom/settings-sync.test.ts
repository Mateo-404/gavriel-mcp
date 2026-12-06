import { expect, test } from 'bun:test';
import { chromeStub } from '../setup-dom';
import { settingsNow, watchSettings } from '../../src/content/settings-sync';
import { until } from '../until';

test('un suscriptor de varios ajustes ve siempre los dos valores juntos, sin importar el orden del cambio', async () => {
  const seen: string[] = [];
  watchSettings(['shortcutsEnabled', 'callRound'], (s) => seen.push(`${s.shortcutsEnabled}/${s.callRound}`));
  await until(() => seen.length === 1);

  // Llega primero «ronda apagada» y después «atajos apagados»: cada aviso trae la foto completa
  chromeStub.data.callRound = false;
  chromeStub.emit({ callRound: { newValue: false } });
  await until(() => seen.length === 2);
  chromeStub.data.shortcutsEnabled = false;
  chromeStub.emit({ shortcutsEnabled: { newValue: false } });
  await until(() => seen.length === 3);
  expect(seen.slice(1)).toEqual(['true/false', 'false/false']);
  expect(settingsNow().callRound).toBe(false);

  // Un cambio de otra clave no lo despierta
  chromeStub.data.mascot = false;
  chromeStub.emit({ mascot: { newValue: false } });
  await new Promise((r) => setTimeout(r, 20));
  expect(seen).toHaveLength(3);
  delete chromeStub.data.callRound;
  delete chromeStub.data.shortcutsEnabled;
  delete chromeStub.data.mascot;
});
