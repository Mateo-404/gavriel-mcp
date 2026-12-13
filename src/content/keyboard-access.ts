/**
 * Todo Gavriel con el teclado (WCAG 2.1.1 «Teclado» y 2.4.7 «Foco visible»), sin depender de sus clases:
 *
 * 1. Tab llega a todo: lo que tiene cursor de mano pero no recibe foco (divs con onClick de React) se vuelve enfocable
 *    (`tabindex="0"`, `role="button"` si no tiene) y responde a Enter y Espacio como un clic. Se revisa al apretar Tab (antes de
 *    que el foco se mueva), como mucho una vez por segundo: nada corre mientras no se usa el teclado.
 * 2. Foco visible: el CSS (shortcuts.css, `html[data-gv-keys] :focus-visible`) dibuja el anillo aunque Gavriel lo quite.
 * 3. `activate`: el clic completo (pointerdown, mousedown, pointerup, mouseup, click), que también usan las teclas fijas: los
 *    menús de Radix abren con pointerdown y no con click.
 *
 * (El modo pistas con F de v0.96.0–0.96.4 se quitó en v0.97.0 a pedido del usuario: teclas fijas en su lugar.)
 */
import { ATTR } from '../shared/html-attrs';
import { INTERACTIVE, isTextEntry } from '../shared/hints';

const SCAN_EVERY_MS = 1000;
/** Lo nuestro (avisos, mascota, reproductor…) ya es accesible: no se toca. */
const OWN = `[${ATTR.hint}]`;

export interface KeyboardAccess {
  /** Manejador de teclas: true si la consumió (Enter/Espacio sobre algo que hicimos enfocable). */
  onKey: (event: KeyboardEvent) => boolean;
}

/** Clic completo, como el del mouse, en el centro del elemento. Los campos de texto se enfocan. */
export function activate(el: HTMLElement): void {
  if (isTextEntry(el)) {
    el.focus();
    return;
  }
  const r = el.getBoundingClientRect();
  const init = { bubbles: true, cancelable: true, composed: true, view: window, button: 0, buttons: 1, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
  const Pointer = typeof PointerEvent === 'function' ? PointerEvent : MouseEvent;
  el.dispatchEvent(new Pointer('pointerdown', { ...init, pointerType: 'mouse', isPrimary: true }));
  el.dispatchEvent(new MouseEvent('mousedown', init));
  if (el.isConnected && el.tabIndex >= 0) el.focus({ preventScroll: true });
  el.dispatchEvent(new Pointer('pointerup', { ...init, buttons: 0, pointerType: 'mouse', isPrimary: true }));
  el.dispatchEvent(new MouseEvent('mouseup', { ...init, buttons: 0 }));
  el.click();
}

const pointer = (el: Element): boolean => getComputedStyle(el).cursor === 'pointer';

/** Lo cliqueable que no recibe foco: cursor de mano (el de más arriba de cada grupo), visible, sin lo nuestro. */
export function pointerOnly(doc: Document): HTMLElement[] {
  const out: HTMLElement[] = [];
  for (const el of doc.body.querySelectorAll<HTMLElement>('div, span, li, td, tr, img, svg, p, h1, h2, h3, h4, label')) {
    if (el.matches(INTERACTIVE) || el.closest(INTERACTIVE) || el.closest(OWN) || el.closest('[aria-hidden="true"], [inert]')) continue;
    if (!pointer(el)) continue;
    const parent = el.parentElement;
    if (parent && pointer(parent)) continue; // el cursor viene de un contenedor: cuenta el contenedor
    if (el.getBoundingClientRect().width === 0) continue;
    out.push(el);
  }
  return out;
}

export function createKeyboardAccess({ doc = document }: { doc?: Document } = {}): KeyboardAccess {
  let lastScan = 0;

  /** Lo cliqueable sin foco pasa a tener foco y rol (una vez por elemento). */
  const makeFocusable = (): void => {
    const now = Date.now();
    if (now - lastScan < SCAN_EVERY_MS) return;
    lastScan = now;
    for (const el of pointerOnly(doc)) {
      if (el.hasAttribute(ATTR.kb)) continue;
      el.setAttribute(ATTR.kb, '');
      el.tabIndex = 0;
      if (!el.hasAttribute('role')) el.setAttribute('role', 'button');
    }
  };

  return {
    onKey(event) {
      if (event.key === 'Tab' && !event.ctrlKey && !event.altKey && !event.metaKey) {
        makeFocusable(); // antes de que el navegador mueva el foco: lo nuevo ya entra en el orden de Tab
        return false;
      }
      const target = event.target;
      if ((event.key === 'Enter' || event.key === ' ') && target instanceof HTMLElement && target.hasAttribute(ATTR.kb) && !event.ctrlKey && !event.altKey && !event.metaKey && !event.repeat) {
        event.preventDefault();
        event.stopPropagation();
        activate(target);
        return true;
      }
      return false;
    },
  };
}
