import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { createMascot } from '../../src/content/mascot';
import { SLEEP_AFTER_MS, moodOf } from '../../src/shared/mascot-mood';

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
    expect(SLEEP_AFTER_MS).toBeGreaterThan(60_000);
  });
});

describe('createMascot (DOM)', () => {
  test('aparece y desaparece con el ajuste, reacciona y muestra un solo SVG a la vez', () => {
    document.body.innerHTML = '';
    const m = createMascot();
    m.sense({ ringing: true, calling: false, music: false }); // apagada: no hace nada
    expect(m.mood()).toBe('idle');
    expect(document.querySelector('.gv-mascot')).toBeNull();

    m.setEnabled(true);
    expect(document.body.contains(m.root)).toBe(true);
    const visible = (): string[] => [...m.root.querySelectorAll('img')].filter((i) => !i.hidden).map((i) => i.src.split('/').pop()!);
    expect(visible()).toEqual(['clawd-idle-living.svg']);
    m.sense({ ringing: false, calling: false, music: true });
    expect(m.root.dataset.mood).toBe('music');
    expect(visible()).toEqual(['clawd-music.svg']);
    m.sense({ ringing: true, calling: true, music: true });
    expect(visible()).toEqual(['clawd-notification.svg']);
    m.sense({ ringing: false, calling: false, music: false });
    expect(m.root.dataset.mood).toBe('idle');
    m.cheer();
    expect(visible()).toEqual(['clawd-happy.svg']);
    m.alert();
    expect(visible()).toEqual(['clawd-surprised.svg']);

    m.setEnabled(false);
    expect(document.querySelector('.gv-mascot')).toBeNull();
    expect(m.mood()).toBe('idle');
  });

  test('cada SVG que usa existe, es local y no trae scripts ni recursos externos', () => {
    const src = readFileSync('src/content/mascot.ts', 'utf8');
    const files = [...src.matchAll(/'(mascot\/clawd-[\w-]+\.svg)'/g)].map((m) => m[1]!);
    expect(files.length).toBe(7);
    for (const file of files) {
      expect(existsSync(`static/${file}`)).toBe(true);
      const svg = readFileSync(`static/${file}`, 'utf8');
      expect(svg).not.toMatch(/<script|onload=|<image|foreignObject|@import|url\(\s*['"]?https?:/i);
      expect(svg.match(/https?:\/\/[^"' )]+/g)?.every((u) => u === 'http://www.w3.org/2000/svg') ?? true).toBe(true);
    }
  });
});
