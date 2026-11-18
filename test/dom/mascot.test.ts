import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { createMascot } from '../../src/content/mascot';
import { ACTIVITIES, activityDuration, moodOf, nextActivity, nextSpot, reactionOf, walkMs } from '../../src/shared/mascot-mood';

const calm = { ringing: false, calling: false, music: false, cheering: false, alerting: false };

describe('cerebro de la mascota', () => {
  test('lo urgente gana: llamada entrante > evento > festejo > llamada > música > rutina', () => {
    expect(reactionOf(calm)).toBeNull();
    expect(moodOf(calm, 'reading')).toBe('reading');
    expect(moodOf({ ...calm, music: true }, 'reading')).toBe('music');
    expect(moodOf({ ...calm, music: true, calling: true }, 'sleep')).toBe('call');
    expect(moodOf({ ...calm, calling: true, cheering: true }, 'idle')).toBe('happy');
    expect(moodOf({ ...calm, cheering: true, alerting: true }, 'idle')).toBe('alert');
    expect(moodOf({ ...calm, alerting: true, ringing: true }, 'idle')).toBe('ring');
  });

  test('rutina: al azar, sin repetir, según la hora (de madrugada no espía) y con duraciones en rango', () => {
    const seen = new Set<string>();
    for (const prev of ACTIVITIES.map((a) => a.id)) {
      for (let r = 0; r <= 1; r += 0.04) {
        const next = nextActivity(prev, r);
        expect(next).not.toBe(prev);
        seen.add(next);
        expect(nextActivity(prev, r, 3)).not.toBe('peek');
      }
    }
    expect(seen.size).toBe(ACTIVITIES.length);
    expect(activityDuration('yawn', 0)).toBe(4_000);
    expect(activityDuration('coding', 1)).toBe(50_000);
  });

  test('caminata: siempre se mueve una distancia visible, dentro de la franja, a paso tranquilo o corriendo', () => {
    for (let c = 0; c <= 1; c += 0.1) {
      for (let r = 0; r <= 1; r += 0.1) {
        const s = nextSpot(c, r);
        expect(s).toBeGreaterThanOrEqual(0);
        expect(s).toBeLessThanOrEqual(1);
        expect(Math.abs(s - c)).toBeGreaterThanOrEqual(0.17);
      }
    }
    expect(walkMs(340)).toBe(10_000);
    expect(walkMs(-160, true)).toBe(1_000);
    expect(walkMs(1)).toBe(300);
  });
});

describe('createMascot (DOM)', () => {
  const visible = (m: ReturnType<typeof createMascot>): string[] =>
    [...m.root.querySelectorAll('img')].filter((i) => !i.hidden).map((i) => i.src.split('/').pop()!);

  test('aparece con el ajuste, reacciona a Gavriel y desaparece al apagarla', () => {
    document.body.innerHTML = '';
    const m = createMascot(() => 0.5);
    m.sense({ ringing: true, calling: false, music: false }); // apagada: no hace nada
    expect(document.querySelector('.gv-mascot')).toBeNull();

    m.setEnabled(true);
    expect(document.body.contains(m.root)).toBe(true);
    expect(visible(m)).toEqual(['clawd-idle-living.svg']);
    // Sin franja (pruebas: ancho 0) no camina: cada reacción se ve enseguida
    m.sense({ ringing: false, calling: true, music: false });
    expect(visible(m)).toEqual(['clawd-working-oncall.svg']);
    m.sense({ ringing: true, calling: true, music: false });
    expect(visible(m)).toEqual(['clawd-notification.svg']);
    m.sense({ ringing: false, calling: false, music: true });
    expect(visible(m)).toEqual(['clawd-music.svg']);
    m.cheer();
    expect(visible(m)).toEqual(['clawd-celebrating.svg']);
    m.alert();
    expect(visible(m)).toEqual(['clawd-surprised.svg']);

    m.setEnabled(false);
    expect(document.querySelector('.gv-mascot')).toBeNull();
    expect(m.pose()).toBe('idle');
  });

  test('cada SVG que usa existe, es local y no trae scripts ni recursos externos', () => {
    const src = readFileSync('src/content/mascot.ts', 'utf8');
    const files = [...new Set([...src.matchAll(/'(mascot\/clawd-[\w-]+\.svg)'/g)].map((m) => m[1]!))];
    expect(files.length).toBe(18);
    for (const file of files) {
      expect(existsSync(`static/${file}`)).toBe(true);
      const svg = readFileSync(`static/${file}`, 'utf8');
      expect(svg).not.toMatch(/<script|onload=|<image|foreignObject|@import|url\(\s*['"]?https?:/i);
      expect(svg.match(/https?:\/\/[^"' )]+/g)?.every((u) => u === 'http://www.w3.org/2000/svg') ?? true).toBe(true);
    }
  });
});
