import { describe, expect, test } from 'bun:test';
import { pickTab, swipeOutcome } from '../src/content/mobile-panel';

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

describe('swipeOutcome', () => {
  test('cierra solo pasado un tercio del ancho hacia la izquierda', () => {
    expect(swipeOutcome(-120, 360)).toBe('close');
    expect(swipeOutcome(-100, 360)).toBe('none');
  });
  test('hacia la derecha o sin ancho nunca cierra', () => {
    expect(swipeOutcome(300, 360)).toBe('none');
    expect(swipeOutcome(-500, 0)).toBe('none');
  });
});
