import { describe, expect, test } from 'bun:test';
import { type KeyLike, classifyKey } from '../src/shared/key-map';

const k = (key: string, code: string, mods: Partial<KeyLike> = {}): KeyLike => ({
  key,
  code,
  altKey: false,
  ctrlKey: false,
  shiftKey: false,
  metaKey: false,
  isComposing: false,
  altGraph: false,
  ...mods,
});
const kind = (key: KeyLike): string | null => classifyKey(key)?.kind ?? null;

describe('tabla de atajos', () => {
  test.each([
    [k(' ', 'Space', { ctrlKey: true }), 'media'],
    [k('5', 'Digit5'), 'dialDigit'],
    [k('Shift', 'ShiftLeft', { altKey: true, shiftKey: true }), 'copyLastContact'],
    [k('Alt', 'AltLeft', { altKey: true, shiftKey: true }), 'copyLastContact'],
    [k('ArrowDown', 'ArrowDown'), 'arrow'],
    [k('ArrowDown', 'ArrowDown', { shiftKey: true }), 'arrow'],
    [k('#', 'Digit3', { altKey: true, shiftKey: true }), 'filter'],
    [k('q', 'KeyQ', { altKey: true }), 'hangup'],
    [k('w', 'KeyW', { altKey: true }), 'filter'],
    [k('j', 'KeyJ'), 'arrow'],
    [k('l', 'KeyL'), 'arrow'],
    [k('Alt', 'AltLeft', { altKey: true }), 'altHold'],
    [k('c', 'KeyC', { altKey: true }), 'copyClient'],
    [k('m', 'KeyM', { altKey: true }), 'mute'],
    [k('Enter', 'Enter', { altKey: true }), 'roundNext'],
    [k('2', 'Digit2', { altKey: true }), 'altDigit'],
    [k('Enter', 'Enter'), 'enter'],
    [k('Escape', 'Escape'), 'escape'],
    [k('Enter', 'Enter', { ctrlKey: true }), 'ctrlEnter'],
    [k('.', 'Period'), 'closeWheel'],
    [k(',', 'NumpadDecimal'), 'closeWheel'],
  ] as const)('%#: %o → %s', (key, expected) => expect(kind(key)).toBe(expected));

  test('AltGr (Ctrl+Alt), Meta, composición y Shift suelto no son atajos', () => {
    expect(kind(k('2', 'Digit2', { altKey: true, ctrlKey: true }))).toBeNull();
    expect(kind(k('c', 'KeyC', { altKey: true, altGraph: true }))).toBeNull();
    expect(kind(k('Enter', 'Enter', { metaKey: true }))).toBeNull();
    expect(kind(k('5', 'Digit5', { isComposing: true }))).toBeNull();
    expect(kind(k('%', 'Digit5', { shiftKey: true }))).toBeNull();
    expect(kind(k('Alt', 'AltLeft', { altKey: true, ctrlKey: true }))).toBeNull();
    expect(kind(k('x', 'KeyX', { altKey: true }))).toBeNull();
  });

  test('los datos del comando salen de la tecla', () => {
    expect(classifyKey(k('2', 'Digit2', { altKey: true }))).toEqual({ kind: 'altDigit', position: 2 });
    expect(classifyKey(k('7', 'Digit7'))).toEqual({ kind: 'dialDigit', digit: '7' });
  });
});

describe('H J K L como flechas (Vim)', () => {
  test('letra sola → flecha, marcada como letra; con Shift, Ctrl o Alt no', () => {
    expect(classifyKey(k('j', 'KeyJ'))).toEqual({ kind: 'arrow', key: 'ArrowDown', letter: true });
    expect(classifyKey(k('k', 'KeyK'))).toEqual({ kind: 'arrow', key: 'ArrowUp', letter: true });
    expect(classifyKey(k('h', 'KeyH'))).toEqual({ kind: 'arrow', key: 'ArrowLeft', letter: true });
    expect(classifyKey(k('l', 'KeyL'))).toEqual({ kind: 'arrow', key: 'ArrowRight', letter: true });
    expect(classifyKey(k('J', 'KeyJ', { shiftKey: true }))).toBeNull();
    expect(classifyKey(k('j', 'KeyJ', { ctrlKey: true }))).toBeNull();
    expect(classifyKey(k('j', 'KeyJ', { altKey: true }))?.kind).not.toBe('arrow');
  });
});

describe('«?» abre la hoja de atajos', () => {
  test('con o sin Shift (según el teclado), pero no con Ctrl o Alt', () => {
    expect(classifyKey(k('?', 'Minus', { shiftKey: true }))?.kind).toBe('help');
    expect(classifyKey(k('?', 'Slash', { shiftKey: true }))?.kind).toBe('help');
    expect(classifyKey(k('?', 'Slash', { ctrlKey: true, shiftKey: true }))).toBeNull();
  });
});

describe('teclas solas (sin modificadores)', () => {
  test('C copia cliente, N el nombre, W WhatsApp, X la rueda, T/Shift+T pestañas', () => {
    expect(classifyKey(k('c', 'KeyC'))).toEqual({ kind: 'copyClient', bare: true });
    expect(classifyKey(k('n', 'KeyN'))).toEqual({ kind: 'copyLastContact', bare: true });
    expect(classifyKey(k('w', 'KeyW'))?.kind).toBe('whatsapp');
    expect(classifyKey(k('x', 'KeyX'))?.kind).toBe('closeWheel');
    expect(classifyKey(k('t', 'KeyT'))).toEqual({ kind: 'nextTab', back: false });
    expect(classifyKey(k('T', 'KeyT', { shiftKey: true }))).toEqual({ kind: 'nextTab', back: true });
  });

  test('con Alt siguen siendo los de siempre (Alt+C copia, Alt+W filtro)', () => {
    expect(classifyKey(k('c', 'KeyC', { altKey: true }))).toEqual({ kind: 'copyClient' });
    expect(classifyKey(k('w', 'KeyW', { altKey: true }))?.kind).toBe('filter');
  });
});
