import { describe, expect, test } from 'bun:test';
import { ROTATION_DAYS, contactsDue } from '../src/shared/contact-rotation';

const list = Array.from({ length: 1848 }, (_, i) => ({ id: `cl${i.toString(36).padStart(8, '0')}x` }));
const all = new Set(list.map((a) => a.id));
const DAY = 86_400_000;

describe('rotación de contactos del índice', () => {
  test('sin índice completo anterior se piden todas', () => {
    expect(contactsDue(list, all, false, 0)).toHaveLength(list.length);
  });

  test('con índice completo: cada día ~1/7 y en 7 días cada cuenta exactamente una vez', () => {
    const seen = new Map<string, number>();
    for (let d = 0; d < ROTATION_DAYS; d++) {
      const due = contactsDue(list, all, true, d * DAY + 5);
      expect(due.length).toBeGreaterThan(list.length / ROTATION_DAYS * 0.8);
      expect(due.length).toBeLessThan(list.length / ROTATION_DAYS * 1.2);
      for (const a of due) seen.set(a.id, (seen.get(a.id) ?? 0) + 1);
    }
    expect(seen.size).toBe(list.length);
    expect([...seen.values()].every((n) => n === 1)).toBe(true);
  });

  test('las cuentas nuevas se piden siempre', () => {
    const known = new Set(list.slice(1).map((a) => a.id));
    expect(contactsDue(list, known, true, 3 * DAY).some((a) => a.id === list[0]!.id)).toBe(true);
  });
});
