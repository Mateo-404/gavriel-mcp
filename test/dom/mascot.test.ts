import { describe, expect, test } from 'bun:test';
import { createMascot } from '../../src/content/mascot';
import { CLAUDE, POSES, SPINNER, body, renderFrame, renderScenery } from '../../src/shared/clawd-sprite';
import { isNight, pickTrip } from '../../src/shared/mascot-mood';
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
  const visible = (m: ReturnType<typeof createMascot>): string[] => [m.pose()];

  test('aparece con el ajuste, reacciona a Gavriel y desaparece al apagarla', () => {
    document.body.innerHTML = '';
    const m = createMascot(() => 0.5);
    m.sense({ ringing: true, calling: false, music: false }); // apagada: no hace nada
    expect(document.querySelector('.gv-mascot')).toBeNull();

    m.setEnabled(true);
    expect(document.body.contains(m.root)).toBe(true);
    expect(visible(m)).toEqual(['idle']);
    expect(m.root.querySelectorAll('svg rect').length).toBeGreaterThan(5); // dibujó a Claude
    // Sin franja (pruebas: ancho 0) no camina: cada reacción se ve enseguida
    m.sense({ ringing: false, calling: true, music: false });
    expect(visible(m)).toEqual(['call']);
    m.sense({ ringing: true, calling: true, music: false });
    expect(visible(m)).toEqual(['ring']);
    m.sense({ ringing: false, calling: false, music: true });
    expect(visible(m)).toEqual(['music']);
    m.cheer();
    expect(visible(m)).toEqual(['happy']);
    m.alert();
    expect(visible(m)).toEqual(['alert']);

    m.setEnabled(false);
    expect(document.querySelector('.gv-mascot')).toBeNull();
    expect(m.pose()).toBe('idle');
  });
});

describe('salidas y bosque', () => {
  test('de noche no vuela ni anda en bici; nunca repite la salida anterior; de día hay de todo', () => {
    const day = new Set<string>();
    for (let r = 0; r < 1; r += 0.02) {
      expect(['fish', 'campfire']).toContain(pickTrip(null, r, 23));
      expect(pickTrip('bike', r, 12)).not.toBe('bike');
      day.add(pickTrip(null, r, 12));
    }
    expect(day).toEqual(new Set(['bike', 'plane', 'fish', 'campfire']));
    expect(isNight(22)).toBe(true);
    expect(isNight(14)).toBe(false);
  });

  test('el fondo dibuja colinas, pinos, estanque, leña y los vehículos estacionados; de noche, estrellas', () => {
    const base = { width: 900, height: 70, at: (s: number) => Math.round(s * 804), pondAt: 0.3, fireAt: 0.58, night: false };
    const day = renderScenery({ ...base, bikeAt: 0.06, planeAt: 0.8 });
    expect(day).toContain('gv-clouds');
    expect(day).not.toContain('gv-star');
    expect(day).toMatch(/#788c5d|#4f5d3e/); // pinos (cerca o lejos)
    expect(day).not.toContain('height="0"');
    expect(day).toContain('#6a9bcc'); // estanque
    const out = renderScenery({ ...base, bikeAt: null, planeAt: null, night: true });
    expect(out).toContain('gv-star');
    expect(out.length).toBeLessThan(day.length); // sin bici ni avioneta estacionadas
    expect(renderScenery({ ...base, bikeAt: 0.06, planeAt: 0.8 })).toBe(day); // el mismo bosque siempre
  });
});

describe('clawd-sprite (pixel art de Claude Code)', () => {
  const key = (px: readonly (readonly [number, number, string])[]): string[] => px.map(([x, y]) => `${x},${y}`).sort();

  test('el cuerpo es exactamente el Claude de bloques de la terminal (▐▛███▜▌ / ▝▜█████▛▘ / ▘▘ ▝▝)', () => {
    const grid = Array.from({ length: 5 }, (_, y) =>
      Array.from({ length: 18 }, (_, x) => (body().some(([px, py]) => px === x && py === y) ? '#' : '.')).join(''),
    );
    expect(grid).toEqual([
      '...############...',
      '...##.######.##...',
      '.################.',
      '...############...',
      '....#.#....#.#....',
    ]);
    expect(new Set(body().map(([, , c]) => c))).toEqual(new Set([CLAUDE]));
  });

  test('ojos, brazos y patas cambian solo lo que deben', () => {
    expect(key(body({ eyes: 'closed' })).length).toBe(key(body()).length + 2);
    expect(key(body({ arms: 'up' }))).toContain('1,0');
    expect(key(body({ legs: 'a' })).filter((k) => k.endsWith(',4'))).toEqual(['11,4', '4,4']);
    expect(key(body({ dy: -1 }))).toContain('3,-1');
  });

  test('cada pose dibuja cuadros válidos durante un ciclo largo, dentro de la zona y sin HTML inesperado', () => {
    for (const [name, pose] of Object.entries(POSES)) {
      expect(pose.fps).toBeGreaterThan(0);
      for (let t = 0; t < 60; t++) {
        const svg = renderFrame(pose.frame(t));
        expect(svg, name).toMatch(/^(<rect x="\d+" y="\d+" width="\d+" height="2" fill="#[0-9a-f]{6}"\/>)+(<text [^<]+>[^<]{1,2}<\/text>)?$/);
      }
    }
    expect(SPINNER).toContain('✻');
  });
});
