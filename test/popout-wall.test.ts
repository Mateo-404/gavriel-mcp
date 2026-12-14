import { describe, expect, test } from 'bun:test';
import { POPOUT_KEY, POPOUT_MAX_AGE_MS, markPopout, takePopout } from '../src/shared/popout-wall';

const store = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m };
};
const KIOSK = '?kiosk=1&equipos=abc:1,abc:2';

describe('«Abrir en otra ventana» → pared de Miguel', () => {
  test('la ventana de cámaras toma el número una sola vez', () => {
    const s = store();
    markPopout(s, '1478', 1000);
    expect(takePopout(s, 3000, '/video', KIOSK)).toBe('1478');
    expect(takePopout(s, 3000, '/video', KIOSK)).toBeNull(); // consumido: recargar la ventana no la vuelve a abrir
  });

  test('vencida, en otra página o sin kiosk: nada', () => {
    const s = store();
    markPopout(s, '1478', 0);
    expect(takePopout(s, POPOUT_MAX_AGE_MS + 1, '/video', KIOSK)).toBeNull();
    markPopout(s, '1478', 0);
    expect(takePopout(s, 10, '/monitoring-panel', KIOSK)).toBe(null);
    expect(s.m.has(POPOUT_KEY)).toBe(true); // otra página no la consume
    expect(takePopout(s, 10, '/video', '?equipos=a:1')).toBeNull();
  });

  test('solo números de cuenta; basura en el almacenamiento no rompe', () => {
    const s = store();
    markPopout(s, '<img>', 0);
    expect(s.m.size).toBe(0);
    s.setItem(POPOUT_KEY, '{roto');
    expect(takePopout(s, 0, '/video', KIOSK)).toBeNull();
    s.setItem(POPOUT_KEY, JSON.stringify({ n: 'x1', at: 0 }));
    expect(takePopout(s, 0, '/video', KIOSK)).toBeNull();
  });
});
