import { describe, expect, test } from 'bun:test';
import { isNoSignal, justify } from '../src/shared/wall-layout';

const thumb = (fn: (i: number) => [number, number, number]): number[] => Array.from({ length: 32 * 18 }, (_, i) => [...fn(i), 255]).flat();

describe('pared: sin video y filas justificadas', () => {
  test('reconoce el gris parejo del grabador y no una cámara de noche', () => {
    // fondo #111 con un logo chico al centro (rojo y gris) y la fecha arriba
    expect(isNoSignal(thumb((i) => (i % 32 > 12 && i % 32 < 20 && (i >> 5) === 9 ? [200, 30, 30] : i < 8 ? [230, 230, 230] : [17, 17, 17])))).toBe(true);
    // noche: oscuro pero con textura
    expect(isNoSignal(thumb((i) => { const v = 10 + ((i * 37) % 60); return [v, v, v]; }))).toBe(false);
    // de día
    expect(isNoSignal(thumb(() => [120, 160, 90]))).toBe(false);
    expect(isNoSignal([])).toBe(false);
  });

  test('las cámaras entran enteras, sin pisarse, y usan la pantalla mejor que la grilla fija', () => {
    const W = 1920, H = 1000;
    const ratios = [...Array.from({ length: 11 }, () => 16 / 9), 4 / 3];
    const p = justify(ratios, W, H, 4);
    expect(p).toHaveLength(12);
    for (const a of p) {
      expect(a.x + a.w).toBeLessThanOrEqual(W + 1);
      expect(a.y + a.h).toBeLessThanOrEqual(H + 1);
      expect(Math.abs(a.w / a.h - ratios[a.index]!)).toBeLessThan(0.03); // forma propia: sin recorte
      for (const b of p) if (a !== b) expect(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y).toBe(true);
    }
    const area = p.reduce((s, a) => s + a.w * a.h, 0);
    expect(area / (W * H)).toBeGreaterThan(0.7);
    expect(justify([16 / 9], W, H)[0]!.h).toBeGreaterThan(990); // una sola llena el alto
    expect(justify([], W, H)).toEqual([]);
  });
});
