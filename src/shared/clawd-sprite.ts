/**
 * Claude en pixel art, cuadro a cuadro (lógica pura: arma cada cuadro y lo pasa a SVG).
 *
 * El cuerpo sale exacto del bichito que Claude Code dibuja en la terminal con caracteres de bloque:
 *
 *      ▐▛███▜▌
 *     ▝▜█████▛▘
 *       ▘▘ ▝▝
 *
 * Cada carácter son 2×2 «píxeles» y las celdas de la terminal son el doble de altas que anchas, así que acá cada píxel
 * mide 1 de ancho por 2 de alto. Queda una grilla de 18×5: cuerpo de x 3 a 14, ojos (huecos) en la fila 1, bracitos en
 * la fila 2 y cuatro patitas en la fila 4. El color es el de Claude Code: rgb(215, 119, 87).
 *
 * Reglas de pixel art (pocos cuadros pero buenos, sin suavizado, siluetas legibles, paleta corta): los accesorios usan la
 * paleta de Anthropic y el «pensando» es el spinner real de Claude Code (· ✢ ✳ ✶ ✻ ✽).
 */
import type { Pose } from './mascot-mood';

export const CLAUDE = '#d77757';
const C = { cream: '#faf9f5', gray: '#b0aea5', blue: '#6a9bcc', green: '#788c5d', dark: '#141413', brown: '#8a5a44', gold: '#e8c468' };

/** [x, y, color] en la grilla de píxeles (y negativo = arriba de la cabeza). */
export type Px = readonly [number, number, string];
export interface Frame {
  px: Px[];
  glyph?: { ch: string; x: number; y: number; color: string };
}

/** Zona dibujable: x de -4 a 19 y filas de -3 a 4 (24×8 píxeles = 24×16 unidades del SVG). */
export const GRID = { x0: -4, y0: -3, cols: 24, rows: 8 } as const;
export const VIEWBOX = `0 0 ${GRID.cols} ${GRID.rows * 2}`;

type Eyes = 'open' | 'closed' | 'left' | 'right';
type Arms = 'down' | 'up' | 'lup' | 'rup';
type Legs = 'all' | 'a' | 'b';

/** El cuerpo de Claude Code, con ojos, brazos y patas en distintas posiciones. */
export function body({ dx = 0, dy = 0, eyes = 'open' as Eyes, arms = 'down' as Arms, legs = 'all' as Legs } = {}): Px[] {
  const out: Px[] = [];
  const add = (x: number, y: number, color = CLAUDE): void => void out.push([x + dx, y + dy, color]);
  const holes = eyes === 'closed' ? [] : eyes === 'left' ? [4, 11] : eyes === 'right' ? [6, 13] : [5, 12];
  for (let x = 3; x <= 14; x++) {
    add(x, 0);
    if (!holes.includes(x)) add(x, 1);
    add(x, 2);
    add(x, 3);
  }
  const leftUp = arms === 'up' || arms === 'lup';
  const rightUp = arms === 'up' || arms === 'rup';
  for (const [x, y] of leftUp ? [[2, 1], [1, 0]] : [[1, 2], [2, 2]]) add(x!, y!);
  for (const [x, y] of rightUp ? [[15, 1], [16, 0]] : [[15, 2], [16, 2]]) add(x!, y!);
  for (const x of legs === 'all' ? [4, 6, 11, 13] : legs === 'a' ? [4, 11] : [6, 13]) add(x, 4);
  return out;
}

// ---------- Accesorios (paleta de Anthropic) ----------
const row = (x0: number, x1: number, y: number, color: string): Px[] => Array.from({ length: x1 - x0 + 1 }, (_, i) => [x0 + i, y, color] as const);
const headphones = (color: string, dy = 0): Px[] => [...row(4, 13, -1 + dy, color), [2, 0 + dy, color], [2, 1 + dy, color], [15, 0 + dy, color], [15, 1 + dy, color]];
const headset = (): Px[] => [...row(4, 13, -1, C.gray), [2, 0, C.gray], [2, 1, C.gray], [15, 0, C.gray], [15, 1, C.gray], [3, 3, C.gray], [4, 3, C.cream]];
const mug = (raised: boolean): Px[] => (raised ? [[16, -1, C.cream], [17, -1, C.cream], [16, 0, C.cream], [17, 0, C.cream], [18, -1, C.cream]] : [[17, 1, C.cream], [18, 1, C.cream], [17, 2, C.cream], [18, 2, C.cream], [19, 1, C.cream]]);
const book = (page: boolean): Px[] => [...row(5, 12, 2, C.blue), ...row(5, 12, 3, C.blue), [8, 2, page ? C.cream : C.blue], [9, 2, C.cream], [8, 3, C.cream], [9, 3, page ? C.blue : C.cream]];
const laptop = (): Px[] => [...row(5, 12, 2, C.gray), ...row(4, 13, 3, C.dark), [8, 2, C.cream]];
const sparkles = (t: number): Px[] => (t % 2 ? [[-1, -2, C.gold], [18, -2, C.gold], [-2, 1, C.gold]] : [[0, -1, C.gold], [19, -1, C.gold], [18, 1, C.gold]]);

// ---------- Vehículos y lugares (también se dibujan estacionados en el fondo) ----------
const wheel = (cx: number, t: number): Px[] => [
  ...row(cx - 1, cx + 1, 2, C.gray),
  [cx - 2, 3, C.gray],
  [cx + 2, 3, C.gray],
  ...row(cx - 1, cx + 1, 4, C.gray),
  [cx, 3, t % 2 ? C.cream : C.gray],
];
/** Bici: dos ruedas, cuadro azul y manubrio. */
export const bike = (t = 0): Px[] => [...wheel(1, t), ...wheel(16, t + 1), ...row(3, 14, 3, C.blue), [15, 2, C.gray], [16, 1, C.gray], [17, 1, C.gray], [4, 2, C.dark], [5, 2, C.dark]];
/** Avioneta crema con franja naranja, mirando a la derecha; la hélice gira. */
export const plane = (t = 0): Px[] => [
  [-3, 0, C.cream], [-3, 1, C.cream], [-2, 1, C.cream],
  ...row(-2, 17, 2, C.cream),
  ...row(-2, 17, 3, CLAUDE),
  [18, 2, C.gray], [18, 3, C.gray],
  ...(t % 2 ? ([[19, 1, C.gray], [19, 2, C.gray]] as Px[]) : ([[19, 3, C.gray], [19, 4, C.gray]] as Px[])),
  ...row(5, 11, 4, C.gray),
  [2, 4, C.dark], [14, 4, C.dark],
];
const flame = (t: number): Px[] => [
  ...row(16, 19, 4, C.brown),
  [17, 3, t % 3 === 0 ? C.gold : CLAUDE],
  [18, 3, t % 3 === 1 ? C.gold : CLAUDE],
  [t % 2 ? 17 : 18, 2, C.gold],
  ...(t % 4 === 0 ? ([[18, 1, CLAUDE]] as Px[]) : []),
];

/** El spinner de Claude Code, ida y vuelta. */
export const SPINNER = ['·', '✢', '✳', '✶', '✻', '✽', '✻', '✶', '✳', '✢'] as const;
const spin = (t: number): Frame['glyph'] => ({ ch: SPINNER[t % SPINNER.length]!, x: 17.5, y: -0.6, color: CLAUDE });

const at = (t: number, every: number, from: number, to = from): boolean => t % every >= from && t % every <= to;

/** Cada pose: cuadros por segundo y cómo se ve el cuadro `t`. */
export const POSES: Readonly<Record<Pose, { fps: number; frame: (t: number) => Frame }>> = {
  idle: { fps: 4, frame: (t) => ({ px: body({ eyes: at(t, 18, 17) ? 'closed' : at(t, 40, 24, 27) ? 'left' : at(t, 40, 30, 33) ? 'right' : 'open' }) }) },
  walk: { fps: 8, frame: (t) => ({ px: body({ legs: (['all', 'a', 'all', 'b'] as const)[t % 4], eyes: at(t, 24, 23) ? 'closed' : 'open' }) }) },
  sleep: { fps: 2, frame: (t) => ({ px: body({ eyes: 'closed', dy: 0 }), glyph: { ch: t % 4 < 2 ? 'z' : 'Z', x: 16.5 + (t % 4) * 0.5, y: -0.5 - (t % 4) * 0.6, color: C.gray } }) },
  happy: { fps: 6, frame: (t) => ({ px: [...body({ arms: t % 4 === 3 ? 'down' : 'up', dy: t % 4 === 1 || t % 4 === 2 ? -1 : 0, eyes: 'closed' }), ...sparkles(t)] }) },
  alert: { fps: 6, frame: (t) => ({ px: body({ arms: 'up', dy: t % 6 === 1 ? -1 : 0 }), glyph: t % 2 ? undefined : { ch: '!', x: 17.5, y: -0.4, color: CLAUDE } }) },
  ring: { fps: 10, frame: (t) => ({ px: body({ dx: t % 2 ? 1 : 0, arms: t % 4 < 2 ? 'lup' : 'rup' }), glyph: t % 4 < 2 ? { ch: '!', x: 17.5, y: -0.4, color: CLAUDE } : undefined }) },
  call: { fps: 3, frame: (t) => ({ px: [...body({ eyes: at(t, 12, 11) ? 'closed' : 'open', arms: at(t, 9, 6, 8) ? 'lup' : 'down' }), ...headset()] }) },
  music: { fps: 4, frame: (t) => ({ px: [...body({ legs: t % 2 ? 'a' : 'b', eyes: t % 4 < 2 ? 'closed' : 'open' }), ...headphones(C.blue)], glyph: { ch: '♪', x: 17 + (t % 3) * 0.6, y: -0.4 - (t % 3) * 0.6, color: C.blue } }) },
  dance: { fps: 6, frame: (t) => ({ px: [...body({ dx: t % 4 < 2 ? 0 : 1, arms: t % 2 ? 'lup' : 'rup', legs: t % 2 ? 'a' : 'b', eyes: 'closed' }), ...headphones(C.blue).map(([x, y, c]) => [x + (t % 4 < 2 ? 0 : 1), y, c] as const)] }) },
  coffee: { fps: 3, frame: (t) => ({ px: [...body({ arms: at(t, 14, 10, 13) ? 'rup' : 'down', eyes: at(t, 14, 11, 12) ? 'closed' : 'open' }), ...mug(at(t, 14, 10, 13)), ...(at(t, 14, 10, 13) ? [] : t % 2 ? ([[18, -1, C.gray]] as Px[]) : ([[17, -2, C.gray]] as Px[]))] }) },
  reading: { fps: 2, frame: (t) => ({ px: [...body({ eyes: at(t, 10, 9) ? 'closed' : t % 4 < 2 ? 'left' : 'right' }), ...book(at(t, 16, 14, 15))] }) },
  coding: { fps: 6, frame: (t) => ({ px: [...body({ arms: t % 2 ? 'lup' : 'rup', eyes: at(t, 30, 29) ? 'closed' : 'open' }), ...laptop()], glyph: spin(t) }) },
  thinking: { fps: 8, frame: (t) => ({ px: body({ eyes: Math.floor(t / 12) % 2 ? 'left' : 'right' }), glyph: spin(t) }) },
  meditating: { fps: 2, frame: (t) => ({ px: body({ eyes: 'closed', dy: t % 4 < 2 ? -1 : 0, legs: 'a' }) }) },
  yawn: { fps: 4, frame: (t) => ({ px: body({ eyes: 'closed', arms: at(t, 8, 1, 5) ? 'up' : 'down' }) }) },
  peek: { fps: 3, frame: (t) => ({ px: body({ eyes: t % 6 < 3 ? 'left' : 'right' }) }) },
  wave: { fps: 6, frame: (t) => ({ px: body({ arms: t % 2 ? 'rup' : 'down' }) }) },
  pet: { fps: 4, frame: (t) => ({ px: body({ eyes: 'closed', arms: 'up' }), glyph: { ch: '♥', x: 17.5, y: t % 2 ? -0.5 : -0.8, color: CLAUDE } }) },
  // En bici: va sentado (un píxel más arriba) y pedalea
  bike: { fps: 8, frame: (t) => ({ px: [...bike(t), ...body({ dy: -1, legs: t % 2 ? 'a' : 'b', eyes: at(t, 20, 19) ? 'closed' : 'open' }).filter(([, y]) => y < 3 || y === 3)] }) },
  // En la avioneta: solo asoma la cabeza (las dos filas de arriba del cuerpo)
  plane: { fps: 10, frame: (t) => ({ px: [...body({ eyes: at(t, 30, 29) ? 'closed' : 'open' }).filter(([, y]) => y <= 1), ...plane(t)] }) },
  // Pescando: caña al hombro, tanza al agua y de vez en cuando salta un pez
  fish: {
    fps: 3,
    frame: (t) => ({
      px: [
        ...body({ arms: 'rup', eyes: at(t, 16, 15) ? 'closed' : 'open' }),
        [17, -1, C.brown], [18, -2, C.brown], [19, -3, C.brown],
        ...[-2, -1, 0, 1, 2, 3].map((y) => [19, y, C.gray] as const),
        [19, 4, t % 4 < 2 ? C.cream : CLAUDE],
        ...(at(t, 24, 20, 21) ? ([[17, 3, C.blue], [16, 2, C.blue]] as Px[]) : []),
      ],
    }),
  },
  // En la fogata: sentado, a veces cierra los ojos; el fuego titila
  campfire: { fps: 5, frame: (t) => ({ px: [...body({ eyes: at(t, 25, 15, 24) ? 'closed' : 'open', arms: at(t, 40, 30, 36) ? 'up' : 'down' }), ...flame(t)] }) },
};

// ---------- Fondo: bosque en pixel art (colinas, pinos, estanque, fogata, vehículos estacionados, cielo) ----------

/** Números pseudoaleatorios repetibles (el bosque es siempre el mismo para el mismo ancho). */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Pinos de 3 a 5 filas: copa triangular y tronco. */
const PINES: readonly (readonly string[])[] = [
  ['..#..', '.###.', '..|..'],
  ['..#..', '.###.', '#####', '..|..'],
  ['..#..', '.###.', '#####', '.###.', '#####', '..|..'],
];

export interface SceneProps {
  /** Ancho y alto del escenario en px. */
  width: number;
  height: number;
  /** Dónde queda el borde izquierdo del personaje (px) al estar en cada lugar. */
  at: (spot: number) => number;
  bikeAt: number | null;
  planeAt: number | null;
  pondAt: number;
  fireAt: number;
  night: boolean;
}

/** Fondo en SVG (en px). Los píxeles miden 4×8 como los del personaje y el piso coincide con sus patas. */
export function renderScenery(o: SceneProps): string {
  const P = 4;
  const ground = o.height - 7; // donde apoyan las patas
  const top = ground - 64; // arriba del dibujo del personaje
  /** Píxel de la grilla del personaje parado en `left` → rectángulo en px. */
  const cell = (left: number, x: number, y: number, color: string, extra = ''): string =>
    `<rect x="${left + (x - GRID.x0) * P}" y="${top + (y - GRID.y0) * 8}" width="${P}" height="8" fill="${color}"${extra}/>`;
  let out = '';

  // Cielo: estrellas y luna de noche; nubes que pasan de día
  const sky = seeded(7);
  if (o.night) {
    for (let i = 0; i < Math.max(6, Math.round(o.width / 70)); i++) {
      out += `<rect class="gv-star" x="${Math.round(sky() * o.width)}" y="${4 + Math.round(sky() * 22)}" width="2" height="2" fill="${C.cream}" style="animation-delay:${(sky() * 3).toFixed(1)}s"/>`;
    }
    const mx = Math.round(o.width * 0.78);
    out += `<g fill="${C.cream}" opacity="0.8"><rect x="${mx}" y="6" width="8" height="12"/><rect x="${mx - 4}" y="10" width="4" height="4"/></g>`;
  } else {
    out += '<g class="gv-clouds">';
    for (let i = 0; i < Math.max(2, Math.round(o.width / 260)); i++) {
      const cx = Math.round(sky() * o.width);
      const cy = 6 + Math.round(sky() * 10);
      out += `<rect x="${cx}" y="${cy}" width="24" height="4" fill="${C.gray}"/><rect x="${cx + 6}" y="${cy - 4}" width="12" height="4" fill="${C.gray}"/>`;
    }
    out += '</g>';
  }

  // Colinas lejanas: columnas de 4 px con alturas suaves
  for (let x = 0; x < o.width; x += P) {
    const h = Math.round((10 + 6 * Math.sin(x / 95) + 4 * Math.sin(x / 41 + 1)) / 4) * 4;
    if (h > 0) out += `<rect x="${x}" y="${ground - h}" width="${P}" height="${h}" fill="#2a2a26"/>`;
  }

  // Pinos, sin tapar los lugares donde pasan cosas
  const keep = [o.at(o.pondAt) + 80, o.at(o.fireAt) + 80, o.bikeAt === null ? -999 : o.at(o.bikeAt) + 48, o.planeAt === null ? -999 : o.at(o.planeAt) + 48];
  const rnd = seeded(Math.round(o.width));
  for (let x = 4 + rnd() * 20; x < o.width - 24; x += 30 + rnd() * 50) {
    if (keep.some((k) => Math.abs(k - x) < 60)) continue;
    const pine = PINES[Math.floor(rnd() * PINES.length)]!;
    const far = rnd() < 0.4;
    pine.forEach((line, r) => {
      const y = ground - (pine.length - r) * 8;
      [...line].forEach((ch, c) => {
        if (ch === '#') out += `<rect x="${Math.round(x) + c * P}" y="${y}" width="${P}" height="8" fill="${far ? '#4f5d3e' : C.green}"/>`;
        else if (ch === '|') out += `<rect x="${Math.round(x) + c * P}" y="${y}" width="${P}" height="8" fill="#6b4f3a"/>`;
      });
    });
  }

  // Estanque (donde cae la tanza al pescar) y leña de la fogata
  const pond = o.at(o.pondAt) + (19 - GRID.x0) * P - 20;
  out += `<rect x="${pond}" y="${ground - 4}" width="56" height="4" fill="${C.blue}"/><rect x="${pond + 8}" y="${ground - 4}" width="12" height="2" fill="${C.cream}" opacity="0.6"/>`;
  out += [16, 17, 18, 19].map((x) => cell(o.at(o.fireAt), x, 4, C.brown)).join('');

  // Vehículos estacionados (cuando no los está usando)
  if (o.bikeAt !== null) out += bike().map(([x, y, c]) => cell(o.at(o.bikeAt!), x, y, c)).join('');
  if (o.planeAt !== null) out += plane().map(([x, y, c]) => cell(o.at(o.planeAt!), x, y, c)).join('');
  return out;
}

/** Pasa un cuadro a SVG: un rectángulo por tramo horizontal del mismo color (sin suavizado). */
export function renderFrame(frame: Frame): string {
  const cells = new Map<string, string>();
  for (const [x, y, color] of frame.px) {
    const cx = x - GRID.x0;
    const cy = y - GRID.y0;
    if (cx < 0 || cy < 0 || cx >= GRID.cols || cy >= GRID.rows) continue; // fuera de la zona: no se dibuja
    cells.set(`${cx},${cy}`, color);
  }
  let out = '';
  for (let cy = 0; cy < GRID.rows; cy++) {
    for (let cx = 0; cx < GRID.cols; ) {
      const color = cells.get(`${cx},${cy}`);
      if (!color) {
        cx++;
        continue;
      }
      let end = cx + 1;
      while (end < GRID.cols && cells.get(`${end},${cy}`) === color) end++;
      out += `<rect x="${cx}" y="${cy * 2}" width="${end - cx}" height="2" fill="${color}"/>`;
      cx = end;
    }
  }
  const g = frame.glyph;
  if (g) {
    const ch = g.ch.replace(/[<>&"]/g, ''); // constantes de este archivo; por las dudas
    out += `<text x="${(g.x - GRID.x0).toFixed(1)}" y="${((g.y - GRID.y0) * 2 + 1.5).toFixed(1)}" font-size="5" font-weight="700" text-anchor="middle" fill="${g.color}">${ch}</text>`;
  }
  return out;
}
