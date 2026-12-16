import { describe, expect, test } from 'bun:test';
import { pickTab } from '../src/content/mobile-panel';

describe('pickTab', () => {
  test('usa la guardada si está dentro del rango', () => expect(pickTab('2', 3)).toBe(2));
  test('vuelve a la primera si no hay, no es número o quedó fuera de rango', () => {
    expect(pickTab(null, 3)).toBe(0);
    expect(pickTab('x', 3)).toBe(0);
    expect(pickTab('5', 3)).toBe(0);
    expect(pickTab('-1', 3)).toBe(0);
    expect(pickTab('1.5', 3)).toBe(0);
  });
});
