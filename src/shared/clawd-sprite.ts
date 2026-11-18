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
};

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
