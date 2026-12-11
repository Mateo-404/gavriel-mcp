/**
 * Tecla líder en la página (ver shared/leader.ts): Espacio, fuera de un campo y sin diálogo, en el panel o en una cuenta, empieza
 * una secuencia; la tecla siguiente elige. Si no apretás nada en 400 ms aparece el menú con las opciones (which-key.nvim);
 * Esc o una tecla que no está en el menú la cancelan sin hacer nada. Mientras dura, ninguna tecla llega a la página.
 *
 * No toma Espacio cuando el foco está en una casilla, lista o campo (ahí Espacio es «marcar» o «escribir»), ni con
 * Ctrl/Alt/Shift (Ctrl+Espacio es la música).
 */
import { ATTR } from '../shared/html-attrs';
import type { KeyCommand } from '../shared/key-map';
import { LEADER_MAP, type LeaderEntry, type LeaderScope, leaderStep } from '../shared/leader';
import { isEditable } from './page';

export const LEADER_CLASS = 'gv-leader';
/** Si dudás más que esto, aparece el menú. */
export const LEADER_MENU_MS = 400;
/** Sin tecla en este tiempo, la secuencia se cancela sola. */
export const LEADER_IDLE_MS = 6000;

/**
 * Donde Espacio tiene un significado propio que hay que respetar (marcar una casilla, elegir en una lista o menú). Los botones
 * NO están: después de un clic el foco queda en el botón (o en la tarjeta marcada del panel, que es role=button) y Espacio
 * lo volvía a apretar o empezaba a arrastrar la tarjeta; para eso está Enter.
 */
const INTERACTIVE = 'input, select, textarea, [role="checkbox"], [role="switch"], [role="radio"], [role="tab"], [role="menuitem"], [role="option"], [role="combobox"], [role="slider"], [contenteditable=""], [contenteditable="true"]';

export interface Leader {
  /** Devuelve true si la tecla fue de la secuencia (ya consumida). */
  onKey: (event: KeyboardEvent) => boolean;
  active: () => boolean;
  cancel: () => void;
}

interface Deps {
  /** Pantalla actual para el menú (null = no hay tecla líder acá). */
  scope: () => LeaderScope | null;
  /** Hay un diálogo o menú abierto. */
  blocked: () => boolean;
  run: (command: KeyCommand, event: KeyboardEvent) => void;
  toast: (text: string) => void;
  doc?: Document;
}

export function createLeader({ scope, blocked, run, toast, doc = document }: Deps): Leader {
  let current: LeaderScope | null = null;
  let path = '';
  let menuTimer = 0;
  let idleTimer = 0;
  let box: HTMLElement | null = null;

  const consume = (event: KeyboardEvent): void => {
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
  };

  const hideMenu = (): void => {
    box?.remove();
    box = null;
  };

  const cancel = (): void => {
    current = null;
    path = '';
    window.clearTimeout(menuTimer);
    window.clearTimeout(idleTimer);
    doc.documentElement.removeAttribute(ATTR.leader);
    hideMenu();
  };

  const showMenu = (entries: readonly LeaderEntry[]): void => {
    hideMenu();
    box = doc.createElement('div');
    box.className = LEADER_CLASS;
    box.setAttribute('role', 'status');
    const title = doc.createElement('div');
    title.className = `${LEADER_CLASS}-title`;
    title.textContent = path ? `Espacio ${path.toUpperCase()} …` : 'Espacio …';
    const list = doc.createElement('div');
    list.className = `${LEADER_CLASS}-list`;
    for (const e of entries) {
      const row = doc.createElement('div');
      row.className = `${LEADER_CLASS}-row`;
      const kbd = doc.createElement('kbd');
      kbd.textContent = e.key.toUpperCase();
      const label = doc.createElement('span');
      label.textContent = e.label;
      row.append(kbd, label);
      list.append(row);
    }
    const foot = doc.createElement('div');
    foot.className = `${LEADER_CLASS}-foot`;
    foot.textContent = 'Esc cancela';
    box.append(title, list, foot);
    doc.body.append(box);
  };

  const armIdle = (): void => {
    window.clearTimeout(idleTimer);
    idleTimer = window.setTimeout(cancel, LEADER_IDLE_MS);
  };

  const start = (s: LeaderScope): void => {
    current = s;
    path = '';
    doc.documentElement.setAttribute(ATTR.leader, '');
    menuTimer = window.setTimeout(() => current && showMenu(LEADER_MAP[current]), LEADER_MENU_MS);
    armIdle();
  };

  const startsHere = (event: KeyboardEvent): LeaderScope | null => {
    if (event.code !== 'Space' || event.ctrlKey || event.altKey || event.shiftKey || event.metaKey || event.repeat || event.isComposing) return null;
    const focus = doc.activeElement;
    if (isEditable(event.target) || isEditable(focus)) return null;
    if (focus instanceof Element && focus !== doc.body && focus.closest(INTERACTIVE)) return null;
    if (blocked()) return null;
    return scope();
  };

  return {
    active: () => current !== null,
    cancel,
    onKey(event) {
      if (!current) {
        const s = startsHere(event);
        if (!s) return false;
        consume(event);
        start(s);
        return true;
      }
      // Dentro de la secuencia, ninguna tecla llega a la página
      if (['Shift', 'Control', 'Alt', 'Meta', 'CapsLock'].includes(event.key)) return true;
      consume(event);
      if (event.key === 'Escape' || event.ctrlKey || event.altKey || event.metaKey) {
        cancel();
        return true;
      }
      const s = current;
      const step = leaderStep(s, path, event.code, event.key);
      if ('done' in step) {
        cancel();
        run(step.done, event);
      } else if ('group' in step) {
        path = step.path;
        window.clearTimeout(menuTimer);
        showMenu(step.group); // dentro de un grupo el menú se ve enseguida
        armIdle();
      } else {
        const typed = event.code === 'Space' ? 'Espacio' : event.key.length === 1 ? event.key.toUpperCase() : event.key;
        cancel();
        toast(`Espacio ${path ? `${path.toUpperCase()} ` : ''}${typed}: no hace nada (Espacio y esperá para ver el menú)`);
      }
      return true;
    },
  };
}
