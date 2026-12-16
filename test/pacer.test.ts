import { describe, expect, test } from 'bun:test';
import { MAX_DELAY_MS, MAX_QUEUE, MIN_DELAY_MS, createPacer } from '../src/shared/pacer';

/** Reloj falso: los temporizadores corren al avanzar el tiempo. */
function clock() {
  let t = 0;
  const timers: { at: number; fn: () => void; id: number }[] = [];
  let ids = 0;
  return {
    now: () => t,
    schedule: (fn: () => void, ms: number) => (timers.push({ at: t + ms, fn, id: ++ids }), ids),
    cancel: (id: unknown) => void timers.splice(timers.findIndex((x) => x.id === id), 1),
    advance(ms: number) {
      const end = t + ms;
      for (;;) {
        timers.sort((a, b) => a.at - b.at);
        const next = timers[0];
        if (!next || next.at > end) break;
        timers.shift();
        t = next.at;
        next.fn();
      }
      t = end;
    },
  };
}

describe('colchón de reproducción del video en vivo', () => {
  const setup = () => {
    const c = clock();
    const out: number[] = [];
    const p = createPacer<number>({ release: () => out.push(c.now()), now: c.now, schedule: c.schedule, cancel: c.cancel });
    return { c, out, p };
  };

  test('como llega de Miguel (8 cuadros/s con huecos de hasta 3 s): sale parejo, al ritmo del PTS', () => {
    const { c, out, p } = setup();
    let n = 0;
    // 60 s: cada 4 s, un hueco de 3 s y después la ráfaga con todo lo atrasado (32 cuadros, PTS cada 125 ms)
    for (let block = 0; block < 15; block++) {
      c.advance(3000);
      for (let i = 0; i < 32; i++, n++) p.push(n, n % 16 === 0, n * 125_000);
      c.advance(1000);
    }
    const steady = out.filter((t) => t > 25_000);
    const gaps = steady.slice(1).map((t, i) => t - steady[i]!);
    expect(Math.max(...gaps)).toBeLessThan(200); // sin el colchón: un hueco de 3 s cada 4 s
    expect(p.delay()).toBeGreaterThan(2900); // aprendió el hueco de 3 s
    expect(p.delay()).toBeLessThanOrEqual(MAX_DELAY_MS);
  });

  test('llegada pareja: reserva chica (poca demora) y cadencia del PTS', () => {
    const { c, out, p } = setup();
    for (let i = 0; i < 100; i++) {
      p.push(i, i % 10 === 0, i * 100_000);
      c.advance(100);
    }
    expect(p.delay()).toBe(MIN_DELAY_MS); // llegada pareja: la reserva mínima
    const gaps = out.slice(20).slice(1).map((t, i) => t - out.slice(20)[i]!);
    for (const g of gaps) expect(g).toBeGreaterThan(80);
    expect(out.length).toBeGreaterThan(90);
  });

  test('con atraso enorme tira hasta el próximo cuadro clave; stop corta todo', () => {
    const c = clock();
    const out: number[] = [];
    const p = createPacer<number>({ release: (x) => out.push(x), now: c.now, schedule: () => 0, cancel: () => {} }); // nunca suelta
    for (let i = 0; i < MAX_QUEUE + 10; i++) p.push(i, i === 0, i * 100_000);
    p.push(999, true, 999 * 100_000);
    p.stop();
    p.push(1000, true, 1000 * 100_000);
    expect(out.includes(1000)).toBe(false);
  });
});
