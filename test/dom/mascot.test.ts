import { describe, expect, test } from 'bun:test';
import { createMascot } from '../../src/content/mascot';
import { QUIRKS, SLEEP_AFTER_MS, moodOf, nextQuirkDelay, pickQuirk } from '../../src/shared/mascot-mood';

const calm = { ringing: false, calling: false, music: false, cheering: false, alerting: false, sleepy: false };

describe('moodOf', () => {
  test('lo urgente gana: llamada entrante > evento > celebración > llamada > música > sueño', () => {
    expect(moodOf(calm)).toBe('idle');
    expect(moodOf({ ...calm, sleepy: true })).toBe('sleep');
    expect(moodOf({ ...calm, sleepy: true, music: true })).toBe('music');
    expect(moodOf({ ...calm, music: true, calling: true })).toBe('call');
    expect(moodOf({ ...calm, calling: true, cheering: true })).toBe('happy');
    expect(moodOf({ ...calm, cheering: true, alerting: true })).toBe('alert');
    expect(moodOf({ ...calm, alerting: true, ringing: true })).toBe('ring');
  });

  test('los gestos y los tiempos quedan dentro de rango', () => {
    for (const r of [-1, 0, 0.5, 0.999, 1, 7]) expect(QUIRKS).toContain(pickQuirk(r));
    expect(nextQuirkDelay(0)).toBe(12_000);
    expect(nextQuirkDelay(1)).toBe(30_000);
    expect(SLEEP_AFTER_MS).toBeGreaterThan(60_000);
  });
});

describe('createMascot (DOM)', () => {
  test('aparece y desaparece con el ajuste, y reacciona a lo que pasa', () => {
    document.body.innerHTML = '';
    const m = createMascot(() => 0.5);
    m.sense({ ringing: true, calling: false, music: false }); // apagada: no hace nada
    expect(m.mood()).toBe('idle');
    expect(document.querySelector('.gv-mascot')).toBeNull();

    m.setEnabled(true);
    expect(document.body.contains(m.root)).toBe(true);
    m.sense({ ringing: false, calling: false, music: true });
    expect(m.root.dataset.mood).toBe('music');
    m.sense({ ringing: true, calling: true, music: true });
    expect(m.root.dataset.mood).toBe('ring');
    m.sense({ ringing: false, calling: false, music: false });
    expect(m.root.dataset.mood).toBe('idle');
    m.cheer();
    expect(m.root.dataset.mood).toBe('happy');
    m.alert();
    expect(m.root.dataset.mood).toBe('alert');

    m.setEnabled(false);
    expect(document.querySelector('.gv-mascot')).toBeNull();
    expect(m.mood()).toBe('idle');
  });

  test('el dibujo trae todos los estados y es de la extensión (data-gv-hint)', () => {
    const m = createMascot();
    for (const cls of ['m-eyes-open', 'm-eyes-blink', 'm-eyes-happy', 'm-eyes-wide', 'm-phones', 'm-zzz', 'm-bang', 'm-note', 'm-spark']) {
      expect(m.root.querySelector(`.${cls}`)).not.toBeNull();
    }
    expect(m.root.hasAttribute('data-gv-hint')).toBe(true);
  });
});
