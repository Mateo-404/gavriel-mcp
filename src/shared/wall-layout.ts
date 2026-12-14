/**
 * Pared de cámaras: qué cuadros mostrar y cómo repartir la pantalla.
 *
 * - `isNoSignal`: el grabador Hikvision manda, para un canal sin cámara, un cuadro gris parejo con el logo chico al centro
 *   (y la fecha arriba). Se reconoce en una miniatura: casi todos los píxeles del mismo gris oscuro. Una cámara de noche
 *   tiene ruido, texturas y bordes: no da parejo. No se adivina por el nombre ni por el canal.
 * - `justify`: filas justificadas (como las galerías de fotos): cada cámara conserva su forma (se ve entera, sin recorte),
 *   las de una fila tienen el mismo alto y la fila llena el ancho; se prueban todas las cantidades de filas y se queda con
 *   la que deja más superficie de video dentro de la pantalla.
 */

/** ¿Es el cuadro «sin video» del grabador? `rgba` = miniatura (p. ej. 32×18) en RGBA. */
export function isNoSignal(rgba: Uint8ClampedArray | readonly number[]): boolean {
  const n = Math.floor(rgba.length / 4);
  if (!n) return false;
  const lum: number[] = [];
  for (let i = 0; i < n; i++) lum.push(Math.round(0.299 * rgba[i * 4]! + 0.587 * rgba[i * 4 + 1]! + 0.114 * rgba[i * 4 + 2]!));
  const sorted = [...lum].sort((a, b) => a - b);
  const median = sorted[n >> 1]!;
  if (median > 60) return false; // el fondo de «sin video» es gris muy oscuro
  const flat = lum.filter((v) => Math.abs(v - median) <= 6).length / n;
  return flat >= 0.85;
}

export interface Placed {
  index: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Reparte `ratios` (ancho/alto de cada cámara, en orden) en filas justificadas dentro de `width`×`height`. */
export function justify(ratios: readonly number[], width: number, height: number, gap = 4): Placed[] {
  const n = ratios.length;
  if (!n || width <= 0 || height <= 0) return [];
  let best: { rows: number[][]; scale: number; area: number } | null = null;
  for (let k = 1; k <= n; k++) {
    // Partir en k filas seguidas con sumas de forma lo más parejas posible (programación dinámica sobre el máximo)
    const rows = balancedRows(ratios, k);
    const heights = rows.map((r) => (width - gap * (r.length - 1)) / r.reduce((s, i) => s + ratios[i]!, 0));
    const total = heights.reduce((s, h) => s + h, 0);
    const scale = Math.min(1, (height - gap * (k - 1)) / total);
    if (scale <= 0) continue;
    const area = rows.reduce((s, r, ri) => s + r.reduce((a, i) => a + ratios[i]! * (heights[ri]! * scale) ** 2, 0), 0);
    if (!best || area > best.area) best = { rows, scale, area };
  }
  if (!best) return [];
  const { rows, scale } = best;
  const heights = rows.map((r) => ((width - gap * (r.length - 1)) / r.reduce((s, i) => s + ratios[i]!, 0)) * scale);
  const used = heights.reduce((s, h) => s + h, 0) + gap * (rows.length - 1);
  let y = Math.max(0, (height - used) / 2);
  const out: Placed[] = [];
  rows.forEach((r, ri) => {
    const h = heights[ri]!;
    const rowW = r.reduce((s, i) => s + ratios[i]! * h, 0) + gap * (r.length - 1);
    let x = Math.max(0, (width - rowW) / 2);
    for (const i of r) {
      const w = ratios[i]! * h;
      out.push({ index: i, x: Math.round(x), y: Math.round(y), w: Math.floor(w), h: Math.floor(h) });
      x += w + gap;
    }
    y += h + gap;
  });
  return out.sort((a, b) => a.index - b.index);
}

/** k filas seguidas minimizando la fila más «ancha» (suma de formas). */
function balancedRows(ratios: readonly number[], k: number): number[][] {
  const n = ratios.length;
  const prefix = [0];
  for (const r of ratios) prefix.push(prefix[prefix.length - 1]! + r);
  const sum = (a: number, b: number): number => prefix[b]! - prefix[a]!;
  // cost[j][i] = mejor máximo usando j filas para los primeros i; cut para reconstruir
  const cost = Array.from({ length: k + 1 }, () => Array.from({ length: n + 1 }, () => Infinity));
  const cut = Array.from({ length: k + 1 }, () => Array.from({ length: n + 1 }, () => 0));
  cost[0]![0] = 0;
  for (let j = 1; j <= k; j++)
    for (let i = j; i <= n; i++)
      for (let p = j - 1; p < i; p++) {
        const c = Math.max(cost[j - 1]![p]!, sum(p, i));
        if (c < cost[j]![i]!) {
          cost[j]![i] = c;
          cut[j]![i] = p;
        }
      }
  const rows: number[][] = [];
  let i = n;
  for (let j = k; j >= 1; j--) {
    const p = cut[j]![i]!;
    rows.unshift(Array.from({ length: i - p }, (_, t) => p + t));
    i = p;
  }
  return rows;
}
