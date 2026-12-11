import { describe, expect, test } from 'bun:test';
import { GOTO, leaderStep } from '../src/shared/leader';

describe('G + letra: ir a otra pantalla', () => {
  test('cada letra del menú lleva a su pantalla', () => {
    expect(leaderStep('KeyP')).toEqual({ done: { kind: 'goto', path: '/monitoring-panel' } });
    expect(leaderStep('KeyC')).toEqual({ done: { kind: 'goto', path: '/accounts' } });
    for (const g of GOTO) expect(leaderStep(`Key${g.key.toUpperCase()}`)).toEqual({ done: { kind: 'goto', path: g.path } });
  });

  test('letras sin pantalla, números y teclas raras no hacen nada; no hay letras repetidas', () => {
    for (const code of ['KeyZ', 'Digit1', 'Space', 'Enter']) expect(leaderStep(code)).toEqual({ miss: true });
    expect(new Set(GOTO.map((g) => g.key)).size).toBe(GOTO.length);
  });
});
