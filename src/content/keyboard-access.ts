/**
 * Todo Gavriel con el teclado (WCAG 2.1.1 «Teclado» y 2.4.7 «Foco visible»), sin depender de sus clases:
 *
 * 1. Modo pistas (F, como Vimium): etiqueta con letras todo lo cliqueable a la vista; tecleando la etiqueta se activa (los
 *    campos se enfocan). Esc sale; Retroceso borra una letra.
 * 2. Tab llega a todo: lo que tiene cursor de mano pero no recibe foco (divs con onClick de React) se vuelve enfocable
 *    (`tabindex="0"`, `role="button"` si no tiene) y responde a Enter y Espacio como un clic. Se revisa al apretar Tab (antes de
 *    que el foco se mueva), como mucho una vez por segundo: nada corre mientras no se usa el teclado.
 * 3. Foco visible: el CSS (shortcuts.css, `html[data-gv-keys] :focus-visible`) dibuja el anillo aunque Gavriel lo quite.
 *
 * El clic se simula con la secuencia completa (pointerdown, mousedown, pointerup, mouseup, click): los menús de Radix abren
 * con pointerdown y no con click.
 */
import { ATTR } from '../shared/html-attrs';
import { INTERACTIVE, hintLabels, isTextEntry, matchHint } from '../shared/hints';

const MAX_HINTS = 250;
const SCAN_EVERY_MS = 1000;
/** Lo nuestro (avisos, mascota, reproductor…) ya es accesible: no se toca ni se etiqueta dos veces. */
const OWN = `[${ATTR.hint}]`;

export interface KeyboardAccess {
  /** Manejador de teclas: true si la consumió (modo pistas abierto, o Enter/Espacio sobre algo que hicimos enfocable). */
  onKey: (event: KeyboardEvent) => boolean;
  /** Abre el modo pistas (F). Devuelve false si no hay nada cliqueable a la vista. */
  openHints: () => boolean;
  active: () => boolean;
}

/** Clic completo, como el del mouse, en el centro del elemento. */
export function activate(el: HTMLElement): void {
  if (isTextEntry(el)) {
    el.focus();
    if (el instanceof HTMLSelectElement) {
      try {
        el.showPicker();
      } catch {
        /* sin showPicker: queda enfocado, las flechas eligen */
      }
    }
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

const visibleRect = (el: Element, view: { w: number; h: number }): DOMRect | null => {
  const r = el.getBoundingClientRect();
  if (r.width < 4 || r.height < 4 || r.bottom <= 0 || r.right <= 0 || r.top >= view.h || r.left >= view.w) return null;
  return r;
};

/** ¿Se ve (no lo tapa otra cosa)? Mira el punto central; sin elementFromPoint (tests) se da por visible. */
function onTop(doc: Document, el: Element, r: DOMRect): boolean {
  if (typeof doc.elementFromPoint !== 'function') return true;
  const x = Math.min(Math.max(r.left + r.width / 2, 0), doc.documentElement.clientWidth - 1);
  const y = Math.min(Math.max(r.top + r.height / 2, 0), doc.documentElement.clientHeight - 1);
  const hit = doc.elementFromPoint(x, y);
  return hit === null || hit === el || el.contains(hit) || hit.contains(el);
}

const pointer = (el: Element): boolean => getComputedStyle(el).cursor === 'pointer';

/**
 * Lo cliqueable de la página: lo interactivo de por sí y lo que tiene cursor de mano (solo el de más arriba de cada grupo:
 * un div con onClick y sus hijos heredan el cursor). Sin ocultos, deshabilitados ni lo nuestro.
 */
export function clickables(doc: Document, inViewport: boolean): HTMLElement[] {
  const view = { w: doc.documentElement.clientWidth || window.innerWidth, h: doc.documentElement.clientHeight || window.innerHeight };
  const out: HTMLElement[] = [];
  const seen = new Set<Element>();
  const consider = (el: HTMLElement): void => {
    if (seen.has(el) || el.closest(OWN) || el.closest('[aria-hidden="true"], [inert]')) return;
    if (el.matches(':disabled, [aria-disabled="true"]')) return;
    const r = inViewport ? visibleRect(el, view) : el.getBoundingClientRect();
    if (!r || (!inViewport && r.width === 0)) return;
    const style = getComputedStyle(el);
    if (style.visibility === 'hidden' || style.pointerEvents === 'none') return;
    if (inViewport && !onTop(doc, el, r)) return;
    seen.add(el);
    out.push(el);
  };
  for (const el of doc.querySelectorAll<HTMLElement>(INTERACTIVE)) consider(el);
  for (const el of doc.body.querySelectorAll<HTMLElement>('div, span, li, td, tr, img, svg, p, h1, h2, h3, h4, label')) {
    if (el.matches(INTERACTIVE) || el.closest(INTERACTIVE)) continue; // ya cubierto por su contenedor interactivo
    if (!pointer(el)) continue;
    const parent = el.parentElement;
    if (parent && pointer(parent)) continue; // el cursor viene de un contenedor: cuenta el contenedor
    consider(el);
  }
  // Un contenedor y algo interactivo adentro: queda el de adentro (la etiqueta cae donde se ve el botón)
  return out.filter((el) => !out.some((other) => other !== el && el.contains(other) && !el.matches(INTERACTIVE))).slice(0, MAX_HINTS);
}

/** Tamaño aproximado de una etiqueta de 2 letras, para que no se pisen. */
const TAG_W = 26;
const TAG_H = 18;

/**
 * Lugar de la etiqueta: arriba a la izquierda del elemento; si pisa a otra ya puesta (una tarjeta y un enlace adentro, por
 * ejemplo), se corre a la derecha hasta quedar libre.
 */
export function placeHint(placed: [number, number][], x: number, y: number): [number, number] {
  let nx = x;
  for (let guard = 0; guard < 40; guard++) {
    const hit = placed.find(([px, py]) => Math.abs(px - nx) < TAG_W && Math.abs(py - y) < TAG_H);
    if (!hit) break;
    nx = hit[0] + TAG_W;
  }
  placed.push([nx, y]);
  return [nx, y];
}

export function createKeyboardAccess({ toast, doc = document }: { toast: (message: string) => void; doc?: Document }): KeyboardAccess {
  let layer: HTMLElement | null = null;
  let targets: HTMLElement[] = [];
  let labels: string[] = [];
  let typed = '';
  let lastScan = 0;

  const close = (): void => {
    layer?.remove();
    layer = null;
    targets = [];
    labels = [];
    typed = '';
  };

  const paint = (keep: readonly number[]): void => {
    if (!layer) return;
    const show = new Set(keep);
    layer.querySelectorAll<HTMLElement>('.gv-hint').forEach((tag, i) => {
      tag.hidden = !show.has(i);
      const label = labels[i] ?? '';
      tag.replaceChildren(Object.assign(doc.createElement('b'), { textContent: label.slice(0, typed.length) }), label.slice(typed.length));
    });
  };

  const openHints = (): boolean => {
    close();
    targets = clickables(doc, true);
    if (targets.length === 0) {
      toast('No hay nada para cliquear a la vista');
      return false;
    }
    labels = hintLabels(targets.length);
    layer = doc.createElement('div');
    layer.className = 'gv-hints';
    layer.setAttribute(ATTR.hint, '');
    layer.setAttribute('aria-hidden', 'true'); // ayuda visual: los lectores de pantalla ya tienen Tab
    const frag = doc.createDocumentFragment();
    const placed: [number, number][] = [];
    targets.forEach((el, i) => {
      const r = el.getBoundingClientRect();
      const tag = doc.createElement('span');
      tag.className = 'gv-hint';
      tag.textContent = labels[i]!;
      const [x, y] = placeHint(placed, Math.max(0, Math.round(r.left)), Math.max(0, Math.round(r.top)));
      tag.style.transform = `translate(${x}px, ${y}px)`;
      frag.append(tag);
    });
    layer.append(frag);
    doc.body.append(layer);
    return true;
  };

  /** Lo cliqueable sin foco pasa a tener foco y rol (una vez por elemento). */
  const makeFocusable = (): void => {
    const now = Date.now();
    if (now - lastScan < SCAN_EVERY_MS) return;
    lastScan = now;
    for (const el of clickables(doc, false)) {
      if (el.matches(INTERACTIVE) || el.hasAttribute(ATTR.kb)) continue;
      el.setAttribute(ATTR.kb, '');
      el.tabIndex = 0;
      if (!el.hasAttribute('role')) el.setAttribute('role', 'button');
    }
  };

  return {
    active: () => layer !== null,
    openHints,
    onKey(event) {
      if (layer) {
        // Modo pistas: todas las teclas son suyas (nada llega a Gavriel ni a los otros atajos)
        event.preventDefault();
        event.stopPropagation();
        if (event.key === 'Escape') return close(), true;
        if (event.key === 'Backspace') {
          typed = typed.slice(0, -1);
          paint(matchHint(labels, typed).kind === 'none' ? [] : labels.map((_, i) => i).filter((i) => labels[i]!.startsWith(typed)));
          return true;
        }
        if (!/^[a-z]$/i.test(event.key) || event.ctrlKey || event.altKey || event.metaKey) return true;
        typed += event.key.toLowerCase();
        const m = matchHint(labels, typed);
        if (m.kind === 'pick') {
          const el = targets[m.index]!;
          close();
          if (el.isConnected) activate(el);
        } else if (m.kind === 'narrow') paint(m.keep);
        else {
          close();
          toast('Esa etiqueta no existe: F para empezar de nuevo');
        }
        return true;
      }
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
