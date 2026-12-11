import { describe, expect, test } from 'bun:test';
import { LEADER_MAP, leaderStep } from '../src/shared/leader';

describe('tecla líder (Espacio + tecla)', () => {
  test('en la cuenta: número llama, letras copian, WhatsApp y rueda', () => {
    expect(leaderStep('cuenta', '', 'Digit3')).toEqual({ done: { kind: 'altDigit', position: 3 } });
    expect(leaderStep('cuenta', '', 'Numpad2')).toEqual({ done: { kind: 'altDigit', position: 2 } });
    expect(leaderStep('cuenta', '', 'KeyC')).toEqual({ done: { kind: 'copyClient' } });
    expect(leaderStep('cuenta', '', 'KeyN')).toEqual({ done: { kind: 'copyLastContact' } });
    expect(leaderStep('cuenta', '', 'KeyW')).toEqual({ done: { kind: 'whatsapp' } });
    expect(leaderStep('cuenta', '', 'KeyX')).toEqual({ done: { kind: 'closeWheel' } });
  });

  test('en el panel: número abre el evento; F abre el grupo de filtros y el número elige', () => {
    expect(leaderStep('panel', '', 'Digit1')).toEqual({ done: { kind: 'altDigit', position: 1 } });
    const group = leaderStep('panel', '', 'KeyF');
    expect('group' in group && group.path).toBe('f');
    expect(leaderStep('panel', 'f', 'Digit4')).toEqual({ done: { kind: 'filter', position: 4, letter: false } });
  });

  test('lo que no está en el menú no hace nada (nunca adivina): 0, letras ajenas, otra pantalla', () => {
    expect(leaderStep('cuenta', '', 'Digit0')).toEqual({ miss: true });
    expect(leaderStep('cuenta', '', 'KeyZ')).toEqual({ miss: true });
    expect(leaderStep('cuenta', '', 'KeyF')).toEqual({ miss: true }); // filtros solo en el panel
    expect(leaderStep('panel', '', 'KeyC')).toEqual({ miss: true }); // copiar solo en la cuenta
    expect(leaderStep('panel', 'f', 'KeyC')).toEqual({ miss: true });
    expect(leaderStep('cuenta', '', 'Space')).toEqual({ miss: true });
    expect(leaderStep('cuenta', '', 'Enter')).toEqual({ miss: true });
  });

  test('cada entrada del menú lleva a un comando (el menú no promete nada que no exista)', () => {
    for (const scope of ['cuenta', 'panel'] as const) {
      for (const entry of LEADER_MAP[scope]) {
        const code = entry.key === '1…9' ? 'Digit5' : `Key${entry.key.toUpperCase()}`;
        const step = leaderStep(scope, '', code);
        expect('miss' in step).toBe(false);
        for (const sub of entry.next ?? []) expect('done' in leaderStep(scope, entry.key, sub.key === '1…9' ? 'Digit5' : `Key${sub.key.toUpperCase()}`)).toBe(true);
      }
    }
  });
});
