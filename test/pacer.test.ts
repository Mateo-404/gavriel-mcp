import { describe, expect, test } from 'bun:test';
import { MAX_DELAY_MS, MAX_QUEUE, createPacer } from '../src/shared/pacer';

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
  test('cuadros a ráfagas (8 juntos por segundo) salen parejos, sin huecos largos', () => {
    const c = clock();
    const out: number[] = [];
    const p = createPacer<number>({ release: () => out.push(c.now()), now: c.now, schedule: c.schedule, cancel: c.cancel });
    let n = 0;
    for (let s = 0; s < 20; s++) {
      for (let i = 0; i < 8; i++) p.push(n++, n % 8 === 1);
      c.advance(1000);
    }
    const steady = out.slice(40); // después de ajustar la reserva (los primeros segundos)
    const gaps = steady.slice(1).map((t, i) => t - steady[i]!);
    expect(out.length).toBeGreaterThan(140);
    expect(Math.max(...gaps)).toBeLessThan(300); // sin el colchón: un hueco de ~1 s cada segundo
    expect(p.delay()).toBeLessThanOrEqual(MAX_DELAY_MS);
  });

  test('llegada pareja: casi sin reserva (poca demora)', () => {
    const c = clock();
    const out: number[] = [];
    const p = createPacer<number>({ release: () => out.push(c.now()), now: c.now, schedule: c.schedule, cancel: c.cancel });
    for (let i = 0; i < 80; i++) {
      p.push(i, i % 10 === 0);
      c.advance(100);
    }
    expect(p.delay()).toBeLessThan(400);
    expect(out.length).toBeGreaterThan(70);
  });

  test('con atraso enorme tira hasta el próximo cuadro clave; stop corta todo', () => {
    const c = clock();
    const out: number[] = [];
    const p = createPacer<number>({ release: (x) => out.push(x), now: c.now, schedule: () => 0, cancel: () => {} }); // nunca suelta
    for (let i = 0; i < MAX_QUEUE + 10; i++) p.push(i, i === 0);
    p.push(999, true);
    p.stop();
    p.push(1000, true);
    expect(out.includes(1000)).toBe(false);
  });
});
