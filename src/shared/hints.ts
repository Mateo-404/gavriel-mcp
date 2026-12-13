/** Qué es interactivo en una página (HTML o ARIA): lo usa content/keyboard-access.ts para que Tab llegue a todo. */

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

/** ¿Se escribe en él? (entonces se enfoca en lugar de cliquearlo). */
export const isTextEntry = (el: { tagName: string; getAttribute(name: string): string | null; isContentEditable?: boolean }): boolean => {
  const tag = el.tagName.toLowerCase();
  if (tag === 'textarea' || tag === 'select' || el.isContentEditable) return true;
  if (tag !== 'input') return false;
  const type = (el.getAttribute('type') ?? 'text').toLowerCase();
  return !['button', 'submit', 'reset', 'checkbox', 'radio', 'file', 'image', 'range', 'color'].includes(type);
};
