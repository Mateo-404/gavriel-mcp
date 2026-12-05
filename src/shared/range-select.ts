/**
 * Selección de tarjetas del panel con Shift y Ctrl+Shift (lógica pura; la usa content/panel-select.ts).
 *
 * Gavriel ya trae Ctrl+clic: alterna una tarjeta (verificado en su código: `onToggleSelect(id)` si hay Ctrl o Meta). Shift+clic
 * en Gavriel abre la cuenta. La extensión agrega:
 *   - Shift+clic: selecciona el rango entre el ancla y la tarjeta tocada (reemplaza la selección, como en cualquier lista).
 *   - Ctrl+Shift+clic: suma ese rango sin perder lo que ya estaba seleccionado (salteando las del medio que no quieras).
 *   - Ctrl+clic: lo hace Gavriel; acá solo mueve el ancla.
 * El ancla: el último Ctrl+clic o Shift+clic; si no hay, la primera seleccionada; si no, la marcada con las flechas.
 * Las claves van en orden de lectura del panel (columna por columna, de arriba hacia abajo).
 */

export interface RangePlan {
  /** Claves a alternar (con el Ctrl+clic de Gavriel) para llegar a la selección pedida. */
  toggle: string[];
  /** Ancla para el próximo Shift+clic (no cambia con Shift: así se puede agrandar o achicar el rango). */
  anchor: string;
  /** El rango pasaba del tope: se cortó en `max` tarjetas, contando desde el ancla. */
  clipped: boolean;
}

export function planRange(
  keys: readonly string[],
  selected: ReadonlySet<string>,
  anchor: string | null,
  target: string,
  additive: boolean,
  max: number,
): RangePlan | null {
  const to = keys.indexOf(target);
  if (to < 0) return null;
  let from = anchor === null ? -1 : keys.indexOf(anchor);
  if (from < 0) from = keys.findIndex((k) => selected.has(k));
  if (from < 0) from = to;
  const step = to >= from ? 1 : -1;
  const range: string[] = [];
  for (let i = from; ; i += step) {
    range.push(keys[i]!);
    if (i === to) break;
  }

  const present = new Set(keys);
  const wanted = new Set<string>(additive ? [...selected].filter((k) => present.has(k)) : []);
  let clipped = false;
  for (const key of range) {
    if (wanted.has(key)) continue;
    if (wanted.size >= max) {
      clipped = true;
      break;
    }
    wanted.add(key);
  }

  const toggle = keys.filter((k) => wanted.has(k) !== selected.has(k));
  return { toggle, anchor: keys[from]!, clipped };
}
