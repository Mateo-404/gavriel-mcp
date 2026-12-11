/**
 * Lectura de la pantalla de Gavriel (mundo aislado): dónde están los contactos, el botón de colgar, «Atender», «Cerrar
 * intervención», el marcador, y si hay un diálogo o menú abierto. Solo lee el DOM, no cambia nada.
 *
 * Cómo está armado Gavriel (verificado en su código):
 *   - Los contactos están bajo "Contactos de emergencia", ordenados por su campo `order`; cada uno tiene un botón con
 *     aria-label="Llamar".
 *   - Con una llamada en curso el botón "Colgar" solo existe dentro de la pestaña "Marcador" del softphone; con el panel
 *     cerrado hay que abrirlo. El botón flotante del softphone se pone rojo (bg-destructive) durante la llamada.
 *   - "Atender" también existe en los eventos: la llamada entrante se reconoce porque su tarjeta dice
 *     "Llamada de: <número>" e incluye "Rechazar".
 *
 * Foto por pasada: `snapshot(fn)` consulta los botones de la página UNA vez y todas las búsquedas de `fn` la comparten
 * (antes cada búsqueda recorría todos los botones). Solo se usa en el repintado, que no cambia la página mientras corre;
 * en los atajos de teclado, donde un clic puede cambiar el DOM al instante, cada búsqueda lee la página de nuevo.
 */
import { ATTR } from '../shared/html-attrs';
import { isHangupLabel, parseContactName } from '../shared/labels';
import { accountIdFromLocation } from '../shared/routes';

export interface Contact {
  /** Posición en la lista, empezando en 1: es el número del atajo. */
  position: number;
  name: string;
  /** Botón que inicia la llamada a este contacto. */
  button: HTMLButtonElement;
  /** Elemento junto al cual se muestra el indicador "Alt+N". */
  badgeHost: Element;
  /** Tarjeta del contacto (en el menú, el propio botón). */
  card: HTMLElement;
  /** Título «Contactos de emergencia» (solo en la lista de la pestaña). */
  heading?: HTMLElement;
}

export const HINT_ATTR = ATTR.hint;
/** Contactos que se leen de la lista (la ronda los usa todos; solo los primeros 9 tienen un Alt+N). */
export const MAX_CONTACTS = 20;
const CONTACTS_HEADING = /^contactos de emergencia$/i;
const ACCOUNT_CONTACTS_HEADING = /^contactos de la cuenta$/i;
export const MENU_TOGGLE = 'button[aria-label="Elegir otro contacto"]';
const DIAL_INPUT = 'input[placeholder="Número…"]';
export const FAB_OPEN = 'button[aria-label="Abrir softphone"]';
const FAB_ANY = `${FAB_OPEN}, button[aria-label="Minimizar softphone"]`;
const CALL_BUTTON = 'button[aria-label="Llamar"]';
const EDITABLE = 'input, textarea, select, [contenteditable=""], [contenteditable="true"]';

export const visible = (el: Element): boolean => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';

/** Texto propio de un elemento, sin contar los indicadores que agregamos nosotros. */
export const ownText = (el: Element): string => {
  let text = '';
  el.childNodes.forEach((node) => {
    if (node instanceof Element && node.hasAttribute(HINT_ATTR)) return;
    text += node.textContent ?? '';
  });
  return text.trim();
};

/** ¿El foco está escribiendo en un campo? */
export const isEditable = (el: EventTarget | null): boolean => el instanceof Element && !!el.closest(EDITABLE);

/**
 * Las flechas no son nuestras si estás escribiendo en un campo, dentro de un menú o lista desplegada, o sobre un control
 * que las usa (pestaña, deslizador, opción…). Los diálogos modales se detectan aparte (modalOpen).
 */
export const ownsArrowKeys = (target: EventTarget | null): boolean => {
  if (!(target instanceof Element)) return false;
  if (isEditable(target)) return true;
  if (target.closest('[role="menu"], [role="listbox"]')) return true;
  return !!target.closest('[role="tab"], [role="slider"], [role="option"], [role="menuitem"], [role="combobox"], [role="radio"]');
};

/** Radix abre el menú o diálogo modal bloqueando los clics del resto de la página. */
export const modalOpen = (): boolean => document.body.style.pointerEvents === 'none';
export const dialogOpen = (): boolean => modalOpen() || document.querySelector('[data-slot="dialog-content"], [role="alertdialog"]') !== null;

export function createPage() {
  let snap: HTMLButtonElement[] | undefined;

  const buttons = (): HTMLButtonElement[] => snap ?? [...document.querySelectorAll<HTMLButtonElement>('button')];

  /** Ejecuta `fn` con una única lectura de los botones de la página (ver el encabezado). */
  const snapshot = <T>(fn: () => T): T => {
    snap = [...document.querySelectorAll<HTMLButtonElement>('button')];
    try {
      return fn();
    } finally {
      snap = undefined;
      memo.clear();
    }
  };

  /**
   * Dentro de un snapshot, cada búsqueda cara (colgar, atender, cerrar intervención) se hace una sola vez aunque la pasada la
   * pida varias veces (indicadores, mascota, tarjeta de llamada…): cada una recorre todos los botones y mide cuáles se ven.
   * Fuera de un snapshot (al apretar una tecla) siempre lee la página en el momento.
   */
  const memo = new Map<string, unknown>();
  const once = <T>(key: string, read: () => T): T => {
    if (!snap) return read();
    if (!memo.has(key)) memo.set(key, read());
    return memo.get(key) as T;
  };

  /** Contactos de la cuenta, en el orden en que se ven (sin Jurisdicción ni 911). */
  const findContacts = (): Contact[] => once('contacts', readContacts); // la pasada lo pide 2 veces (indicadores y ronda)
  const readContacts = (): Contact[] => {
    const heading =[...document.querySelectorAll<HTMLElement>('p, h2, h3, h4')].find(
      (el) => el.children.length === 0 && CONTACTS_HEADING.test(el.textContent?.trim() ?? '') && visible(el),
    );
    const section = heading?.parentElement;
    if (!section) return [];

    const contacts: Contact[] = [];
    for (const callButton of section.querySelectorAll<HTMLButtonElement>(CALL_BUTTON)) {
      if (!visible(callButton)) continue;
      // La tarjeta es el ancestro más grande (sin salir de la sección) que sigue conteniendo un único botón de llamar
      let card: HTMLElement = callButton;
      while (card.parentElement && card.parentElement !== section && card.parentElement.querySelectorAll(CALL_BUTTON).length === 1) {
        card = card.parentElement;
      }
      contacts.push({
        position: contacts.length + 1,
        name: parseContactName(card.innerText) || 'contacto',
        button: callButton,
        badgeHost: callButton,
        card,
        heading,
      });
    }
    return contacts.slice(0, MAX_CONTACTS);
  };

  /**
   * Contactos del menú "Llamar a…" del botón flotante, que existe en todas las pestañas de la cuenta. Es la misma lista y el
   * mismo orden que "Contactos de emergencia" (Gavriel solo descarta los que no tienen teléfono). Un clic en un ítem inicia
   * la llamada y Gavriel cierra el menú solo.
   */
  const findMenuContacts = (): Contact[] => {
    const menu = [...document.querySelectorAll<HTMLElement>('[role="menu"]')].find((m) => /Llamar a/.test(m.textContent ?? '')); // textContent: no fuerza a recalcular el diseño en cada pasada
    const heading =
      menu &&
      [...menu.querySelectorAll<HTMLElement>('div')].find((el) => el.children.length === 0 && ACCOUNT_CONTACTS_HEADING.test(el.textContent?.trim() ?? ''));
    const section = heading?.parentElement;
    if (!section) return [];
    return [...section.querySelectorAll<HTMLButtonElement>('button')]
      .filter(visible)
      .slice(0, MAX_CONTACTS)
      .map((button, index) => ({
        position: index + 1,
        name: parseContactName(button.innerText) || 'contacto',
        button,
        badgeHost: button.lastElementChild ?? button, // el teléfono: el indicador va antes
        card: button,
      }));
  };

  /** Contactos que se ven ahora: la lista de la pestaña Contactos o, si no está, el menú abierto. */
  const visibleContacts = (): Contact[] => {
    const listed = findContacts();
    return listed.length > 0 ? listed : findMenuContacts();
  };

  const findHangup = (): HTMLButtonElement | undefined =>
    once('hangup', () =>
      buttons().find((b) => !b.disabled && [b.getAttribute('aria-label'), b.title, ownText(b)].some((label) => isHangupLabel(label)) && visible(b)),
    );

  /** El botón flotante del softphone se pone rojo (bg-destructive) durante una llamada. */
  const callingFab = (): HTMLButtonElement | undefined =>
    [...document.querySelectorAll<HTMLButtonElement>(FAB_ANY)].find((f) => f.classList.contains('bg-destructive'));

  const isCalling = (): boolean => !!findHangup() || !!callingFab();

  /**
   * "Atender" de una llamada entrante. Los eventos también tienen un "Atender": la tarjeta de la llamada es la que tiene
   * "Llamada de: <número>", "Rechazar" y un único "Atender".
   */
  const findAnswer = (): HTMLButtonElement | undefined =>
    once('answer', () =>
      buttons().find((b) => {
        if (b.disabled || ownText(b) !== 'Atender') return false;
        let el: HTMLElement | null = b.parentElement;
        for (let depth = 0; depth < 3 && el && el !== document.body; depth++, el = el.parentElement) {
          // Primero lo barato: textContent no fuerza a recalcular el diseño (innerText sí) y descarta las tarjetas de eventos
          if (!el.textContent?.includes('Llamada de:')) continue;
          const labels = [...el.querySelectorAll('button')].map(ownText);
          if (labels.includes('Rechazar') && labels.filter((t) => t === 'Atender').length === 1) return visible(b);
        }
        return false;
      }),
    );

  /** Botón "Cerrar intervención" de la cuenta (abre un formulario: no cierra nada por sí solo). */
  const findCloseIntervention = (): HTMLButtonElement | undefined =>
    once('close', () => buttons().find((b) => !b.disabled && ownText(b) === 'Cerrar intervención' && visible(b)));

  /** «Volver a panel» de la cuenta (a veces solo con el ícono: se reconoce por su aria-label). */
  const backButton = (): HTMLButtonElement | null => {
    const b = document.querySelector<HTMLButtonElement>('button[aria-label="Volver a panel"]');
    return b && !b.disabled && visible(b) ? b : null;
  };

  const goBack = (): boolean => {
    const button = backButton();
    button?.click();
    return button !== null;
  };

  /** Esc vuelve al panel desde una cuenta, salvo que esté escribiendo, haya un menú o diálogo, o pantalla completa. */
  const canGoBack = (target: EventTarget | null): boolean =>
    !!accountIdFromLocation(location.pathname, location.search) &&
    !modalOpen() &&
    !dialogOpen() &&
    !document.fullscreenElement &&
    !isEditable(target) &&
    !(target instanceof Element && target.closest('[role="menu"], [role="listbox"], [role="combobox"]')) &&
    backButton() !== null;

  const dialInput = (): HTMLInputElement | null => document.querySelector<HTMLInputElement>(DIAL_INPUT);

  const dialButtonFor = (input: HTMLElement): HTMLButtonElement | null => {
    let root: HTMLElement | null = input;
    for (let depth = 0; depth < 6 && root; depth++, root = root.parentElement) {
      const button = [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) => ownText(b) === 'Llamar');
      if (button) return button;
    }
    return null;
  };

  const menuToggle = (): HTMLButtonElement | null => {
    const toggle = document.querySelector<HTMLButtonElement>(MENU_TOGGLE);
    return toggle && visible(toggle) ? toggle : null;
  };

  return {
    snapshot,
    once,
    buttons,
    findContacts,
    findMenuContacts,
    visibleContacts,
    findHangup,
    callingFab,
    isCalling,
    findAnswer,
    findCloseIntervention,
    backButton,
    goBack,
    canGoBack,
    dialInput,
    dialButtonFor,
    menuToggle,
  };
}

export type Page = ReturnType<typeof createPage>;

/**
 * Buscador de la pantalla actual (para «/»): el campo visible cuyo texto de ayuda dice «Buscar…» o «Búsqueda…»
 * («Buscar por cuenta o evento» en el panel, «Búsqueda general» en Cuentas). Fuera de diálogos y de lo nuestro.
 */
export function findSearchBox(doc: Document = document): HTMLInputElement | null {
  const inputs = [...doc.querySelectorAll<HTMLInputElement>('input:not([type="hidden"]):not([disabled])')].filter(
    // Gavriel también usa clases «gv-…» (p. ej. gv-scope en el panel): se excluyen solo las ventanas de la extensión
    (i) => i.offsetParent !== null && !i.closest('[role="dialog"], [role="alertdialog"], .gv-asearch, .gv-closesel, .gv-wa, .gv-wheel, .gv-media, .gv-leader'),
  );
  const label = (i: HTMLInputElement): string => `${i.placeholder} ${i.getAttribute('aria-label') ?? ''} ${i.type}`;
  return inputs.find((i) => /busc|búsq|search/i.test(label(i))) ?? null;
}

/**
 * Botón principal de la pantalla para Ctrl+Enter cuando no hay otra cosa que hacer (p. ej. «Nuevo Ticket» en Tickets):
 *  1. Escribiendo en un campo con un botón «Buscar/Filtrar/Aplicar» cerca (hasta 4 niveles arriba): ese.
 *  2. Si no, el único botón primario visible (verde, `bg-primary`) fuera de diálogos. Si hay más de uno, ninguno (no se adivina).
 * Nunca en la cuenta ni en el panel (ahí Ctrl+Enter ya tiene sus acciones).
 */
export function findPagePrimary(doc: Document = document): HTMLButtonElement | null {
  const path = doc.defaultView?.location.pathname ?? '';
  if (path.startsWith('/monitoring-panel')) return null;
  const usable = (b: HTMLButtonElement): boolean => !b.disabled && b.getClientRects().length > 0 && !b.closest('[role="dialog"], [role="alertdialog"], [role="menu"]');
  const focus = doc.activeElement;
  if (isEditable(focus)) {
    let box: Element | null = focus;
    for (let i = 0; i < 4 && box; i++, box = box.parentElement) {
      const hit = [...box.querySelectorAll<HTMLButtonElement>('button')].find((b) => usable(b) && /^(buscar|filtrar|aplicar)\b/i.test(ownText(b)));
      if (hit) return hit;
    }
  }
  // Sin el botón flotante del teléfono (también es bg-primary, en todas las pantallas) ni los de solo ícono
  const primaries = [...doc.querySelectorAll<HTMLButtonElement>('button')].filter(
    (b) => usable(b) && b.className.split(/\s+/).includes('bg-primary') && ownText(b) !== '' && !b.closest('.fixed') && !/softphone|tel[eé]fono/i.test(`${b.getAttribute('aria-label') ?? ''} ${ownText(b)}`),
  );
  return primaries.length === 1 ? primaries[0]! : null;
}
