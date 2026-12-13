import { describe, expect, test } from 'bun:test';
import { type CustomKeys, bindingOfKey, bindingOfMouse, conflictOf, formatBinding, reservedReason, resolveKey, sanitizeCustomKeys } from '../src/shared/custom-keys';
import { type KeyLike, classifyKey } from '../src/shared/key-map';

const key = (code: string, key: string, mods: Partial<KeyLike> = {}): KeyLike => ({ key, code, altKey: false, ctrlKey: false, shiftKey: false, metaKey: false, isComposing: false, altGraph: false, ...mods });

describe('atajos propios (issue #36)', () => {
  test('sin atajos propios, la tabla de fábrica sigue igual', () => {
    expect(resolveKey({}, key('KeyM', 'm', { altKey: true }), classifyKey)?.command).toEqual({ kind: 'mute' });
  });

  test('asignar F9 al silencio: F9 silencia y Alt+M deja de hacerlo', () => {
    const custom: CustomKeys = { mute: { code: 'F9', alt: false, ctrl: false, shift: false } };
    expect(resolveKey(custom, key('F9', 'F9'), classifyKey)?.command).toEqual({ kind: 'mute' });
    expect(resolveKey(custom, key('KeyM', 'm', { altKey: true }), classifyKey)).toBeNull();
    expect(resolveKey(custom, key('KeyQ', 'q', { altKey: true }), classifyKey)?.command).toEqual({ kind: 'hangup' }); // el resto intacto
  });

  test('quitar el atajo (null): la acción no responde a ninguna tecla', () => {
    expect(resolveKey({ hangup: null }, key('KeyQ', 'q', { altKey: true }), classifyKey)).toBeNull();
  });

  test('el propio gana sobre una tecla de fábrica de otra acción', () => {
    const custom: CustomKeys = { mute: { code: 'KeyC', alt: true, ctrl: false, shift: false } };
    expect(resolveKey(custom, key('KeyC', 'c', { altKey: true }), classifyKey)?.command).toEqual({ kind: 'mute' });
    expect(conflictOf({}, 'mute', { code: 'KeyC', alt: true, ctrl: false, shift: false }, classifyKey)).toEqual({ kind: 'default', command: { kind: 'copyClient' } });
  });

  test('avisa si ya es de otra acción propia', () => {
    const custom: CustomKeys = { hangup: { mouse: 4, alt: false, ctrl: false, shift: false } };
    expect(conflictOf(custom, 'mute', { mouse: 4, alt: false, ctrl: false, shift: false }, classifyKey)).toEqual({ kind: 'custom', other: 'hangup' });
    expect(conflictOf(custom, 'hangup', { mouse: 4, alt: false, ctrl: false, shift: false }, classifyKey)).toBeNull();
  });

  test('mouse: solo rueda, atrás y adelante; nunca el principal ni el derecho', () => {
    const m = (button: number) => bindingOfMouse({ button, altKey: false, ctrlKey: false, shiftKey: false });
    expect(m(0)).toBeNull();
    expect(m(2)).toBeNull();
    expect(m(3)).toEqual({ mouse: 3, alt: false, ctrl: false, shift: false });
    expect(formatBinding(m(4)!)).toBe('Botón adelante del mouse');
  });

  test('teclas del navegador y del sistema, rechazadas', () => {
    const b = (code: string, mods: { alt?: boolean; ctrl?: boolean; shift?: boolean } = {}) => ({ code, alt: false, ctrl: false, shift: false, ...mods });
    for (const bad of [b('KeyW', { ctrl: true }), b('KeyC', { ctrl: true }), b('Tab'), b('F5'), b('F4', { alt: true }), b('KeyI', { ctrl: true, shift: true }), b('Enter'), b('Space')]) expect(reservedReason(bad)).not.toBeNull();
    for (const ok of [b('F9'), b('KeyM', { alt: true }), b('KeyB', { ctrl: true, alt: true }), b('KeyZ')]) expect(reservedReason(ok)).toBeNull();
    expect(bindingOfKey(key('ShiftLeft', 'Shift', { shiftKey: true }))).toBeNull(); // un modificador solo no es atajo
    expect(formatBinding({ code: 'KeyM', alt: true, ctrl: true, shift: false })).toBe('Ctrl+Alt+M');
  });

  test('lo guardado se valida: acciones desconocidas, reservadas y repetidas afuera', () => {
    expect(
      sanitizeCustomKeys({
        mute: { code: 'F9' },
        hangup: { code: 'F9' }, // repetida: gana la primera
        copyClient: { code: 'KeyW', ctrl: true }, // Ctrl+W cierra la pestaña
        whatsapp: null,
        inventada: { code: 'F2' },
        media: { mouse: 0 },
      }),
    ).toEqual({ mute: { code: 'F9', alt: false, ctrl: false, shift: false }, whatsapp: null });
    expect(sanitizeCustomKeys('basura')).toEqual({});
  });
});
