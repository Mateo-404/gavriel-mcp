/**
 * Modo pistas (F, como Vimium): cada cosa cliqueable a la vista recibe una etiqueta de letras y se activa tecleándola. Puro:
 * etiquetas y filtrado. Lo dibuja y ejecuta content/hint-mode.ts.
 *
 * Las etiquetas salen de la fila base (sin mover la mano) y tienen todas el mismo largo, así ninguna es el comienzo de otra:
 * tecleada la última letra se activa sin esperar ni apretar Enter.
 */
/** Las 26 letras, la fila base primero: con hasta 26 cosas a la vista cada una se toca con una sola tecla. */
export const HINT_CHARS = 'asdfjklghqweruiopzxcvbnmty';

/** `n` etiquetas distintas del mismo largo (el mínimo que alcanza). */
export function hintLabels(n: number, chars = HINT_CHARS): string[] {
  if (n <= 0) return [];
  let length = 1;
  while (chars.length ** length < n) length++;
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    let label = '';
    let rest = i;
    for (let p = 0; p < length; p++) {
      label = chars[rest % chars.length]! + label;
      rest = Math.floor(rest / chars.length);
    }
    out.push(label);
  }
  return out;
}

/** Qué hacer con lo tecleado: seguir esperando (y qué etiquetas siguen en juego), activar una, o nada coincide. */
export function matchHint(labels: readonly string[], typed: string): { kind: 'pick'; index: number } | { kind: 'narrow'; keep: number[] } | { kind: 'none' } {
  const t = typed.toLowerCase();
  const exact = labels.indexOf(t);
  if (exact >= 0) return { kind: 'pick', index: exact };
  const keep = labels.flatMap((l, i) => (l.startsWith(t) ? [i] : []));
  return keep.length > 0 ? { kind: 'narrow', keep } : { kind: 'none' };
}

/** Roles ARIA que se activan con un clic. */
export const CLICKABLE_ROLES = ['button', 'link', 'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'option', 'checkbox', 'radio', 'switch', 'combobox', 'treeitem', 'gridcell', 'row'] as const;

/** Selector de lo que ya es interactivo de por sí (HTML o ARIA). */
export const INTERACTIVE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([type="hidden"]):not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'summary',
  '[contenteditable="true"]',
  '[tabindex]:not([tabindex="-1"])',
  ...CLICKABLE_ROLES.map((r) => `[role="${r}"]`),
].join(',');

/** ¿Se escribe en él? (entonces la pista lo enfoca en lugar de cliquearlo). */
export const isTextEntry = (el: { tagName: string; getAttribute(name: string): string | null; isContentEditable?: boolean }): boolean => {
  const tag = el.tagName.toLowerCase();
  if (tag === 'textarea' || tag === 'select' || el.isContentEditable) return true;
  if (tag !== 'input') return false;
  const type = (el.getAttribute('type') ?? 'text').toLowerCase();
  return !['button', 'submit', 'reset', 'checkbox', 'radio', 'file', 'image', 'range', 'color'].includes(type);
};
