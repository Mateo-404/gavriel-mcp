import { describe, expect, test } from 'bun:test';
import { SCOPE_TITLES, SHORTCUTS, shortcutsFor, type ShortcutScope } from '../src/shared/shortcut-catalog';
import { CLOSE_TEMPLATES, keyOf } from '../src/shared/close-templates';
import { classifyKey } from '../src/shared/key-map';

const SCOPES = Object.keys(SCOPE_TITLES) as ShortcutScope[];

describe('catálogo de atajos', () => {
  test('cada atajo tiene teclas, descripción y un ámbito conocido', () => {
    for (const shortcut of SHORTCUTS) {
      expect(shortcut.keys.length).toBeGreaterThan(0);
      expect(shortcut.keys.every((key) => key.trim() !== '')).toBe(true);
      expect(shortcut.description.trim().length).toBeGreaterThan(10);
      expect(SCOPES).toContain(shortcut.scope);
    }
  });

  test('no repite el mismo atajo dentro de un ámbito', () => {
    for (const scope of SCOPES) {
      const combos = shortcutsFor(scope).map((s) => `${s.chord ? '+' : '|'}${s.keys.join(' ')}`);
      expect(new Set(combos).size).toBe(combos.length);
    }
  });

  test('todos los ámbitos tienen atajos y título, y se avisa que el 911 nunca tiene atajo', () => {
    for (const scope of SCOPES) {
      expect(shortcutsFor(scope).length).toBeGreaterThan(0);
      expect(SCOPE_TITLES[scope].title).not.toBe('');
    }
    expect(SHORTCUTS.some((s) => /911/.test(s.description))).toBe(true);
  });

  test('la ayuda no queda vieja: la rueda dice sus teclas reales y Ctrl+Enter no promete cortar', () => {
    const wheel = SHORTCUTS.find((x) => x.keys.join() === '.')!.description;
    const last = keyOf(CLOSE_TEMPLATES[CLOSE_TEMPLATES.length - 1]!);
    expect(wheel).toContain(last === '0' ? '1 a 9 y 0' : `1 a ${last}`);
    for (const ce of SHORTCUTS.filter((x) => x.keys.join('+') === 'Ctrl+Enter')) expect(ce.description).not.toMatch(/corta la llamada/);
    // Alt+Q está en la ayuda y en la tabla de teclas es «cortar»
    expect(SHORTCUTS.some((x) => x.keys.join('+') === 'Alt+Q')).toBe(true);
    const k = { key: 'q', code: 'KeyQ', altKey: true, ctrlKey: false, shiftKey: false, metaKey: false, isComposing: false, altGraph: false };
    expect(classifyKey(k)?.kind).toBe('hangup');
  });
});
