import { describe, expect, test } from 'bun:test';
import { fromGavriel } from '../src/notifications';

describe('avisos: solo desde pestañas de Gavriel', () => {
  test('acepta la pestaña de Gavriel (por tab.url o por url)', () => {
    expect(fromGavriel({ tab: { url: 'https://app.gavriel.com.ar/monitoring-panel' } })).toBe(true);
    expect(fromGavriel({ url: 'https://app.gavriel.com.ar/monitoring-panel/account-analysis?accountId=x' })).toBe(true);
  });

  test('rechaza otras páginas, parecidas o sin origen', () => {
    for (const sender of [
      undefined,
      {},
      { url: 'https://evil.example/' },
      { tab: { url: 'https://app.gavriel.com.ar.evil.example/' } },
      { url: 'http://app.gavriel.com.ar/' },
      { url: 'https://spotify.com/' },
    ]) {
      expect(fromGavriel(sender)).toBe(false);
    }
  });
});
