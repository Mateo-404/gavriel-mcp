import { describe, expect, test } from 'bun:test';
import { createMascot } from '../../src/content/mascot';
import { CLAUDE, POSES, SPINNER, body, dress, headset, renderFrame, renderScenery } from '../../src/shared/clawd-sprite';
import { ACTIVITIES, CHEER_MS, activityDuration, isNight, nextActivity, nextSpot, pickTrip } from '../../src/shared/mascot-mood';

describe('cerebro de la mascota', () => {
  test('rutina: al azar, sin repetir, según la hora (de noche no espía) y con duraciones en rango', () => {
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
    expect(CHEER_MS).toBeLessThan(6_000); // el festejo es un momento
  });

  test('caminata: siempre se mueve una distancia visible y dentro de la franja', () => {
    for (let c = 0; c <= 1; c += 0.1) {
      for (let r = 0; r <= 1; r += 0.1) {
        const s = nextSpot(c, r);
        expect(s).toBeGreaterThanOrEqual(0);
        expect(s).toBeLessThanOrEqual(1);
        expect(Math.abs(s - c)).toBeGreaterThanOrEqual(0.17);
      }
    }
  });
});

describe('createMascot (DOM)', () => {
  test('la llamada solo le pone la vincha y el festejo es un momento: lo que estaba haciendo no cambia', async () => {
    document.body.innerHTML = '';
    const m = createMascot(() => 0.5);
    m.sense({ calling: true }); // apagada: no hace nada
    expect(document.querySelector('.gv-mascot')).toBeNull();

    m.setEnabled(true);
    expect(document.body.contains(m.root)).toBe(true);
    expect(m.pose()).toBe('idle');
    const plain = m.root.querySelectorAll('.gv-claude rect').length;
    expect(plain).toBeGreaterThan(5); // dibujó a Claude

    m.sense({ calling: true });
    expect(m.pose()).toBe('idle'); // sigue en lo suyo…
    expect(m.wearing().headset).toBe(true); // …con la vincha puesta
    expect(m.root.querySelectorAll('.gv-claude rect').length).toBeGreaterThan(plain);

    m.cheer();
    expect(m.shown()).toBe('happy'); // a pie festeja saltando
    expect(m.pose()).toBe('idle'); // y después vuelve a lo que hacía
    expect(m.wearing().headset).toBe(true);

    m.sense({ calling: false });
    expect(m.wearing().headset).toBe(false);

    m.setEnabled(false);
    expect(document.querySelector('.gv-mascot')).toBeNull();
    expect(m.pose()).toBe('idle');
  });

  test('con la pestaña oculta no queda ningún temporizador de cuadros, al volver se retoma, y el redimensionado se agrupa', () => {
    document.body.innerHTML = '';
    const g = globalThis as unknown as Record<string, unknown>;
    const realSet = g.setInterval as typeof setInterval;
    const realClear = g.clearInterval as typeof clearInterval;
    const realRaf = g.requestAnimationFrame as typeof requestAnimationFrame;
    const live = new Set<unknown>();
    let frames = 0;
    g.setInterval = ((fn: () => void, ms?: number) => {
      const id = realSet(fn, ms);
      live.add(id);
      return id;
    }) as typeof setInterval;
    g.clearInterval = ((id: Parameters<typeof clearInterval>[0]) => (live.delete(id), realClear(id))) as typeof clearInterval;
    g.requestAnimationFrame = ((cb: FrameRequestCallback) => (frames++, realRaf(cb))) as typeof requestAnimationFrame;
    const setHidden = (hidden: boolean): void => {
      Object.defineProperty(document, 'hidden', { value: hidden, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    };
    const m = createMascot(() => 0.5);
    try {
      m.setEnabled(true);
      expect(live.size).toBe(1); // reloj de cuadros andando
      setHidden(true);
      expect(live.size).toBe(0); // oculta: nada despierta
      m.sense({ calling: true }); // aunque cambie algo, no arranca el reloj
      expect(live.size).toBe(0);
      setHidden(false);
      expect(live.size).toBeGreaterThanOrEqual(1); // vuelve (otras mascotas de otros tests también escuchan el mismo evento)
      for (let i = 0; i < 10; i++) window.dispatchEvent(new Event('resize'));
      expect(frames).toBeGreaterThanOrEqual(1);
      expect(frames).toBeLessThanOrEqual(2); // diez resize, un solo cálculo por cuadro
      m.setEnabled(false);
      const framesOff = frames;
      const aliveOff = live.size;
      window.dispatchEvent(new Event('resize'));
      expect(frames).toBe(framesOff); // apagada, ya no escucha el redimensionado
      setHidden(true);
      setHidden(false);
      expect(live.size).toBe(aliveOff); // ni el cambio de visibilidad: no arma ningún reloj
    } finally {
      Object.defineProperty(document, 'hidden', { value: false, configurable: true });
      g.setInterval = realSet;
      g.clearInterval = realClear;
      g.requestAnimationFrame = realRaf;
    }
  });

  test('la vincha sigue a la cabeza (en bici más arriba; en la avioneta sin micrófono)', () => {
    expect(headset(-1)).toContainEqual([4, -2, '#b0aea5']);
    expect(headset(0, false).length).toBeLessThan(headset(0).length);
    const bikeFrame = dress(POSES.bike.frame(0), { headset: true, sparkles: false }, 0);
    expect(bikeFrame.px).toContainEqual([4, -2, '#b0aea5']);
    const flying = dress(POSES.plane.frame(0), { headset: true, sparkles: true }, 0);
    expect(flying.px.length).toBeGreaterThan(POSES.plane.frame(0).px.length + headset(0, false).length);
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
