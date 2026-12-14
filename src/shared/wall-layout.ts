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

/** Cuánto puede deformarse el cuadro respecto de la forma del video (se recorta el borde con object-fit: cover): 20 %. */
export const MAX_STRETCH = 1.2;

/**
 * Reparte `ratios` (ancho/alto de cada cámara, en orden) en filas justificadas dentro de `width`×`height`. Cada fila tiene
 * un solo alto; si sobra espacio, las filas crecen y se estiran hasta llenar ancho y alto, recortando como mucho
 * `stretch` (20 %) del borde de cada cámara. Se prueban todas las cantidades de filas y gana la de más superficie de video.
 */
export function justify(ratios: readonly number[], width: number, height: number, gap = 4, stretch = MAX_STRETCH): Placed[] {
  const n = ratios.length;
  if (!n || width <= 0 || height <= 0) return [];
  let best: { rows: number[][]; heights: number[]; area: number } | null = null;
  for (let k = 1; k <= n; k++) {
    const rows = balancedRows(ratios, k);
    const sums = rows.map((r) => r.reduce((s, i) => s + ratios[i]!, 0));
    // Alto de cada fila para llenar el ancho con la forma real; después todo a escala para entrar en el alto…
    let heights = rows.map((r, ri) => (width - gap * (r.length - 1)) / sums[ri]!);
    const free = height - gap * (k - 1);
    if (free <= 0) continue;
    let total = heights.reduce((s, h) => s + h, 0);
    heights = heights.map((h) => (h * Math.min(1, free / total)));
    // …y si sobra alto, las filas crecen (hasta el tope de recorte) para llenarlo
    total = heights.reduce((s, h) => s + h, 0);
    heights = heights.map((h) => h * Math.min(stretch, free / total));
    const area = rows.reduce((s, r, ri) => s + heights[ri]! * Math.min(width - gap * (r.length - 1), sums[ri]! * heights[ri]! * stretch), 0);
    if (!best || area > best.area + 1) best = { rows, heights, area };
  }
  if (!best) return [];
  const { rows, heights } = best;
  const used = heights.reduce((s, h) => s + h, 0) + gap * (rows.length - 1);
  let y = Math.max(0, (height - used) / 2);
  const out: Placed[] = [];
  rows.forEach((r, ri) => {
    const h = heights[ri]!;
    const room = width - gap * (r.length - 1);
    const natural = r.reduce((s, i) => s + ratios[i]! * h, 0);
    const f = Math.max(1 / stretch, Math.min(stretch, room / natural)); // estirar (o achicar) la fila hasta llenar el ancho
    const rowW = natural * f + gap * (r.length - 1);
    let x = Math.max(0, (width - rowW) / 2);
    for (const i of r) {
      const w = ratios[i]! * h * f;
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

/**
 * Cubre el 100 % de `width`×`height` (salvo los huecos de `gap`): filas que suman exactamente el alto, y en cada fila cuadros
 * que suman exactamente el ancho, repartidos según la forma de cada cámara. Se elige la cantidad de filas (y el reparto)
 * que menos deforma las cámaras: lo que no calza se recorta del borde con object-fit: cover.
 */
export function fillScreen(ratios: readonly number[], width: number, height: number, gap = 4): Placed[] {
  const n = ratios.length;
  if (!n || width <= 0 || height <= 0) return [];
  let best: { rows: number[][]; heights: number[]; cost: number } | null = null;
  for (let k = 1; k <= n; k++) {
    const rows = balancedRows(ratios, k);
    const free = height - gap * (k - 1);
    if (free <= 0) break;
    // Alto natural de cada fila (llenando el ancho con la forma real) y luego todas a escala para sumar el alto exacto
    const natural = rows.map((r) => (width - gap * (r.length - 1)) / r.reduce((s, i) => s + ratios[i]!, 0));
    const total = natural.reduce((s, h) => s + h, 0);
    const heights = natural.map((h) => (h * free) / total);
    // Deformación de la fila = alto real / alto natural; costo = la peor (en log, simétrica entre estirar y achatar)
    const cost = Math.max(...heights.map((h, i) => Math.abs(Math.log(h / natural[i]!))));
    if (!best || cost < best.cost - 1e-9) best = { rows, heights, cost };
  }
  if (!best) return [];
  const out: Placed[] = [];
  let y = 0;
  best.rows.forEach((r, ri) => {
    const isLast = ri === best!.rows.length - 1;
    const h = isLast ? height - y : Math.round(best!.heights[ri]!);
    const room = width - gap * (r.length - 1);
    const sum = r.reduce((s, i) => s + ratios[i]!, 0);
    let x = 0;
    r.forEach((i, j) => {
      const w = j === r.length - 1 ? width - x : Math.round((room * ratios[i]!) / sum);
      out.push({ index: i, x, y, w, h });
      x += w + gap;
    });
    y += h + gap;
  });
  return out.sort((a, b) => a.index - b.index);
}
