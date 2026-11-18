import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { createMascot } from '../../src/content/mascot';
import { ACTIVITIES, activityDuration, moodOf, nextActivity } from '../../src/shared/mascot-mood';

const calm = { ringing: false, calling: false, music: false, cheering: false, alerting: false };

describe('moodOf y rutina', () => {
  test('lo urgente gana: llamada entrante > evento > celebración > llamada > música > rutina', () => {
    expect(moodOf(calm, 'reading')).toBe('reading');
    expect(moodOf({ ...calm, music: true }, 'reading')).toBe('music');
    expect(moodOf({ ...calm, music: true, calling: true }, 'sleep')).toBe('call');
    expect(moodOf({ ...calm, calling: true, cheering: true }, 'idle')).toBe('happy');
    expect(moodOf({ ...calm, cheering: true, alerting: true }, 'idle')).toBe('alert');
    expect(moodOf({ ...calm, alerting: true, ringing: true }, 'idle')).toBe('ring');
  });

  test('la rutina elige al azar, nunca repite la anterior y cubre todas las actividades', () => {
    const seen = new Set<string>();
    for (const prev of ACTIVITIES.map((a) => a.id)) {
      for (let r = 0; r <= 1; r += 0.05) {
        const next = nextActivity(prev, r);
        expect(next).not.toBe(prev);
        seen.add(next);
      }
    }
    expect(seen.size).toBe(ACTIVITIES.length);
    expect(nextActivity('idle', Number.NaN)).not.toBe('idle');
    expect(activityDuration(0)).toBe(45_000);
    expect(activityDuration(1)).toBe(120_000);
  });
});

describe('createMascot (DOM)', () => {
  const visible = (m: ReturnType<typeof createMascot>): string[] =>
    [...m.root.querySelectorAll('img')].filter((i) => !i.hidden).map((i) => i.src.split('/').pop()!);

  test('se ubica en la barra de arriba (o en el cuerpo si no hay), reacciona y muestra un solo SVG a la vez', () => {
    document.body.innerHTML = '<div class="layout-topbar"></div>';
    const m = createMascot(() => 0.5);
    m.sense({ ringing: true, calling: false, music: false }); // apagada: no hace nada
    expect(m.mood()).toBe('idle');
    expect(document.querySelector('.gv-mascot')).toBeNull();

    m.setEnabled(true);
    expect(m.root.parentElement?.className).toBe('layout-topbar');
    expect(m.root.classList.contains('gv-mascot-top')).toBe(true);
    expect(visible(m)).toEqual(['clawd-idle-living.svg']);
    m.sense({ ringing: false, calling: false, music: true });
    expect(visible(m)).toEqual(['clawd-music.svg']);
    m.sense({ ringing: true, calling: true, music: true });
    expect(visible(m)).toEqual(['clawd-notification.svg']);
    m.sense({ ringing: false, calling: false, music: false });
    expect(m.mood()).toBe('idle');
    m.cheer();
    expect(visible(m)).toEqual(['clawd-happy.svg']);
    m.alert();
    expect(visible(m)).toEqual(['clawd-surprised.svg']);

    document.body.innerHTML = ''; // la barra desapareció: baja al cuerpo
    m.ensureMounted();
    expect(m.root.parentElement).toBe(document.body);
    expect(m.root.classList.contains('gv-mascot-top')).toBe(false);

    m.setEnabled(false);
    expect(document.querySelector('.gv-mascot')).toBeNull();
    expect(m.mood()).toBe('idle');
  });

  test('cada SVG que usa existe, es local y no trae scripts ni recursos externos', () => {
    const src = readFileSync('src/content/mascot.ts', 'utf8');
    const files = [...src.matchAll(/'(mascot\/clawd-[\w-]+\.svg)'/g)].map((m) => m[1]!);
    expect(files.length).toBe(12);
    for (const file of files) {
      expect(existsSync(`static/${file}`)).toBe(true);
      const svg = readFileSync(`static/${file}`, 'utf8');
      expect(svg).not.toMatch(/<script|onload=|<image|foreignObject|@import|url\(\s*['"]?https?:/i);
      expect(svg.match(/https?:\/\/[^"' )]+/g)?.every((u) => u === 'http://www.w3.org/2000/svg') ?? true).toBe(true);
    }
  });
});
