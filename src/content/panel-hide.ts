/**
 * Modo enfocado del panel: un botoncito disimulado en la barra de arriba (a la derecha de los botones grilla/mapa) que oculta o muestra
 * a la vez la franja de números + buscador y el menú lateral. Clic derecho: menú para elegir cada cosa por separado.
 *
 * Lo oculto lo hace el CSS (atributos en <html>); acá solo se guarda la elección y se dibuja el botón. El menú lateral oculto deja una
 * tirita de 6 px y, al pasar el mouse por ahí, se despliega solo. La elección se recuerda y se sincroniza entre pestañas de Gavriel.
 */
import { ATTR } from '../shared/html-attrs';
import { guard } from './runtime';

const KEY = 'gv-panel-hide';
const BUTTONSET = '.monitoring-panel-view-buttonset';
export const ATTRS = { strip: ATTR.hideStrip, rail: ATTR.hideRail } as const;
export type Part = keyof typeof ATTRS;
type State = Record<Part, boolean>;

const SVG = (paths: string): string =>
  `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
// lucide: maximize-2 (ocultar = enfocar) y minimize-2 (volver a mostrar)
const ENTER = SVG('<polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" x2="14" y1="3" y2="10"/><line x1="3" x2="10" y1="21" y2="14"/>');
const LEAVE = SVG('<polyline points="4 14 10 14 10 20"/><polyline points="20 10 14 10 14 4"/><line x1="14" x2="21" y1="10" y2="3"/><line x1="3" x2="10" y1="21" y2="14"/>');

const LABELS: Record<Part, string> = { strip: 'Franja de números y buscador', rail: 'Menú lateral' };

export function readState(storage: Pick<Storage, 'getItem'> | null): State {
  try {
    const raw = JSON.parse(storage?.getItem(KEY) ?? '{}') as Partial<State>;
    return { strip: raw.strip === true, rail: raw.rail === true };
  } catch {
    return { strip: false, rail: false };
  }
}

/** Un clic: si ya está todo oculto se muestra todo; si no, se oculta todo. */
export const nextAll = (state: State): State => {
  const hide = !(state.strip && state.rail);
  return { strip: hide, rail: hide };
};

export function installPanelHide(doc: Document = document): { mount: () => void } {
  let storage: Storage | null = null;
  try {
    storage = localStorage;
  } catch {
    /* sin almacenamiento: vale solo para esta pestaña */
  }
  let state = readState(storage);
  const root = doc.documentElement;

  const apply = (): void => {
    for (const part of Object.keys(ATTRS) as Part[]) {
      if (root.hasAttribute(ATTRS[part]) !== state[part]) root.toggleAttribute(ATTRS[part], state[part]);
    }
    paint();
  };
  const set = (next: State): void => {
    if (next.strip === state.strip && next.rail === state.rail) return;
    state = next;
    try {
      storage?.setItem(KEY, JSON.stringify(state));
    } catch {
      /* igual que arriba */
    }
    apply();
  };

  let button: HTMLButtonElement | null = null;
  let menu: HTMLElement | null = null;

  const closeMenu = (): void => {
    menu?.remove();
    menu = null;
    doc.removeEventListener('pointerdown', onOutside, true);
    doc.removeEventListener('keydown', onEsc, true);
  };
  const onOutside = (event: Event): void => {
    if (menu && !menu.contains(event.target as Node) && event.target !== button) closeMenu();
  };
  const onEsc = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') closeMenu();
  };

  const openMenu = (): void => {
    if (!button) return;
    closeMenu();
    const m = doc.createElement('div');
    m.className = 'gv-hidemenu';
    m.setAttribute('role', 'menu');
    for (const part of Object.keys(ATTRS) as Part[]) {
      const item = doc.createElement('button');
      item.type = 'button';
      item.dataset.part = part;
      item.setAttribute('role', 'menuitemcheckbox');
      item.setAttribute('aria-checked', String(state[part]));
      item.textContent = `Ocultar: ${LABELS[part].toLowerCase()}`;
      m.append(item);
    }
    m.addEventListener('click', (event) => {
      const part = (event.target as Element | null)?.closest<HTMLElement>('button[data-part]')?.dataset.part as Part | undefined;
      if (!part || !(part in ATTRS)) return;
      set({ ...state, [part]: !state[part] });
      for (const item of m.querySelectorAll<HTMLElement>('button[data-part]')) item.setAttribute('aria-checked', String(state[item.dataset.part as Part]));
    });
    const r = button.getBoundingClientRect();
    m.style.top = `${Math.round(r.bottom + 6)}px`;
    m.style.right = `${Math.max(8, Math.round(innerWidth - r.right))}px`;
    doc.body.append(m);
    menu = m;
    doc.addEventListener('pointerdown', onOutside, true);
    doc.addEventListener('keydown', onEsc, true);
  };

  function paint(): void {
    if (!button) return;
    const any = state.strip || state.rail;
    const label = any ? 'Mostrar todo (clic derecho: elegir)' : 'Ocultar franja y menú lateral (clic derecho: elegir)';
    if (button.title !== label) {
      button.title = label;
      button.setAttribute('aria-label', label);
      button.innerHTML = any ? LEAVE : ENTER;
    }
    button.setAttribute('aria-pressed', String(any));
  }

  const mount = (): void => {
    const set_ = doc.querySelector(BUTTONSET);
    if (!set_) return;
    if (button?.isConnected && button.previousElementSibling === set_) return;
    if (!button) {
      button = doc.createElement('button');
      button.type = 'button';
      button.className = 'gv-hidebtn';
      button.addEventListener('click', () => {
        closeMenu();
        set(nextAll(state));
      });
      button.addEventListener('contextmenu', (event) => {
        event.preventDefault();
        if (menu) closeMenu();
        else openMenu();
      });
    }
    set_.after(button);
    paint();
  };

  apply();
  // Otra pestaña de Gavriel cambió la elección
  window.addEventListener('storage', (event) => {
    if (event.key === KEY) {
      state = readState(storage);
      apply();
    }
  });
  // Sin observador propio: quien llama invoca `mount` en una pasada que ya existe (es una sola consulta y vuelve enseguida)
  return { mount: guard('ocultar panel', mount) };
}
