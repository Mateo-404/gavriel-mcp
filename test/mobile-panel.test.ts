import { describe, expect, test } from 'bun:test';
import { ALL_TABS, isEdge, isHardwareKey, isTabSwipe, nextTab, pickTab, swipeOutcome } from '../src/content/mobile-panel';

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
  test('«Todas» si no hay, no es número o quedó fuera de rango', () => {
    for (const saved of [null, '', 'x', '5', '-1', '1.5']) expect(pickTab(saved, 3)).toBe(ALL_TABS);
  });
});

describe('swipeOutcome', () => {
  test('cierra solo pasado un tercio del ancho hacia la izquierda', () => {
    expect(swipeOutcome(-120, 360)).toBe('close');
    expect(swipeOutcome(-100, 360)).toBe('none');
  });
  test('hacia la derecha, pasado un tercio, pone en observación (nunca cierra)', () => {
    expect(swipeOutcome(300, 360)).toBe('observe');
    expect(swipeOutcome(100, 360)).toBe('none');
    expect(swipeOutcome(-500, 0)).toBe('none');
  });
});

describe('deslizar entre secciones del panel', () => {
  test('sigue el orden de la tira: Todas, Nuevo, En intervención, En observación', () => {
    expect(nextTab(ALL_TABS, 1, 3)).toBe(0);
    expect(nextTab(0, 1, 3)).toBe(1);
    expect(nextTab(1, -1, 3)).toBe(0);
    expect(nextTab(0, -1, 3)).toBe(ALL_TABS);
  });
  test('en las puntas no da la vuelta', () => {
    expect(nextTab(ALL_TABS, -1, 3)).toBeNull();
    expect(nextTab(2, 1, 3)).toBeNull();
    expect(nextTab(0, 1, 0)).toBeNull();
  });
  test('solo un gesto bien horizontal y largo cambia de sección', () => {
    expect(isTabSwipe(-120, 20, 390)).toBe(true);
    expect(isTabSwipe(-40, 0, 390)).toBe(false); // corto
    expect(isTabSwipe(-120, 100, 390)).toBe(false); // diagonal: es desplazar la lista
  });
  test('el borde de la pantalla es el «atrás» de Android', () => {
    expect(isEdge(10, 390)).toBe(true);
    expect(isEdge(380, 390)).toBe(true);
    expect(isEdge(200, 390)).toBe(false);
  });
});

describe('seleccionar con el dedo', () => {
  test('mantener apretado es más largo que un toque y el dedo casi no se mueve', async () => {
    const { HOLD_MS, HOLD_SLOP } = await import('../src/content/mobile-panel');
    expect(HOLD_MS).toBeGreaterThanOrEqual(350);
    expect(HOLD_MS).toBeLessThanOrEqual(600);
    expect(HOLD_SLOP).toBeLessThanOrEqual(12);
  });
});
