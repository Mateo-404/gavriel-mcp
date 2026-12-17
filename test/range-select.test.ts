import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import { planRange } from '../src/shared/range-select';

const keys = ['a', 'b', 'c', 'd', 'e', 'f'];
const apply = (selected: Set<string>, toggle: string[]): Set<string> => {
  const out = new Set(selected);
  for (const k of toggle) out.has(k) ? out.delete(k) : out.add(k);
  return out;
};

describe('selección por rango', () => {
  test('Shift: del ancla a la tarjeta, reemplazando la selección', () => {
    const plan = planRange(keys, new Set(['b', 'f']), 'b', 'd', false, 20)!;
    expect(apply(new Set(['b', 'f']), plan.toggle)).toEqual(new Set(['b', 'c', 'd']));
    expect(plan.anchor).toBe('b');
  });
  test('Shift hacia arriba también', () => {
    const plan = planRange(keys, new Set(['e']), 'e', 'b', false, 20)!;
    expect(apply(new Set(['e']), plan.toggle)).toEqual(new Set(['b', 'c', 'd', 'e']));
  });
  test('Ctrl+Shift: suma el rango sin perder lo salteado', () => {
    const plan = planRange(keys, new Set(['a']), 'd', 'f', true, 20)!;
    expect(apply(new Set(['a']), plan.toggle)).toEqual(new Set(['a', 'd', 'e', 'f']));
  });
  test('sin ancla: la primera seleccionada; sin nada, solo la tocada', () => {
    expect(apply(new Set(['b']), planRange(keys, new Set(['b']), null, 'd', false, 20)!.toggle)).toEqual(new Set(['b', 'c', 'd']));
    expect(planRange(keys, new Set(), null, 'c', false, 20)!.toggle).toEqual(['c']);
  });
  test('ancla que ya no está (React redibujó): usa la primera seleccionada', () => {
    expect(planRange(keys, new Set(['c']), 'zz', 'e', false, 20)!.anchor).toBe('c');
  });
  test('tope: corta desde el ancla y avisa', () => {
    const plan = planRange(keys, new Set(), 'a', 'f', false, 3)!;
    expect(apply(new Set(), plan.toggle)).toEqual(new Set(['a', 'b', 'c']));
    expect(plan.clipped).toBe(true);
  });
  test('tarjeta desconocida: nada', () => {
    expect(planRange(keys, new Set(), 'a', 'x', false, 20)).toBeNull();
  });

  test('propiedad: nunca pasa del tope, siempre incluye la tocada si entra, y con Ctrl+Shift no pierde nada', () => {
    const key = fc.constantFrom(...keys);
    fc.assert(
      fc.property(fc.uniqueArray(key, { maxLength: 6 }), fc.option(key, { nil: null }), key, fc.boolean(), fc.integer({ min: 1, max: 8 }), (sel, anchor, target, additive, max) => {
        const selected = new Set(sel);
        const plan = planRange(keys, selected, anchor, target, additive, max)!;
        const after = apply(selected, plan.toggle);
        if (additive) for (const k of selected) expect(after.has(k)).toBe(true);
        else expect(after.size).toBeLessThanOrEqual(max);
        if (!additive || selected.size < max) expect(after.has(target) || plan.clipped).toBe(true);
        expect(new Set(plan.toggle).size).toBe(plan.toggle.length);
      }),
    );
  });
});
