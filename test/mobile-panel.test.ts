import { describe, expect, test } from 'bun:test';
import { isHardwareKey, pickTab, swipeOutcome } from '../src/content/mobile-panel';

describe('teclado físico en el celular', () => {
  const k = (key: string, extra: Partial<{ keyCode: number; altKey: boolean; ctrlKey: boolean }> = {}) => ({ key, keyCode: 0, altKey: false, ctrlKey: false, ...extra });
  test('el teclado en pantalla no activa los atajos', () => {
    expect(isHardwareKey(k('Unidentified', { keyCode: 229 }), true)).toBe(false);
    expect(isHardwareKey(k('a'), true)).toBe(false);
  });
  test('una tecla fuera de un campo, Alt/Ctrl o teclas de navegación son de un teclado físico', () => {
    expect(isHardwareKey(k('a'), false)).toBe(true);
    expect(isHardwareKey(k('Enter', { altKey: true }), true)).toBe(true);
    expect(isHardwareKey(k('Tab'), true)).toBe(true);
    expect(isHardwareKey(k('ArrowDown'), true)).toBe(true);
  });
});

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
