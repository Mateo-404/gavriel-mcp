/**
 * «G» y una letra en la página (ver shared/leader.ts): G sola, fuera de un campo y sin diálogo, espera la letra de la pantalla.
 * Si no apretás nada en 400 ms aparece el menú con las pantallas; Esc o una letra que no está la cancelan sin hacer nada.
 * Mientras espera, ninguna tecla llega a la página. Escribiendo en un campo, G es una G.
 */
import { ATTR } from '../shared/html-attrs';
import type { KeyCommand } from '../shared/key-map';
import { GOTO, leaderStep } from '../shared/leader';
import { isEditable } from './page';

export const LEADER_CLASS = 'gv-leader';
/** Si dudás más que esto, aparece el menú. */
export const LEADER_MENU_MS = 400;
/** Sin tecla en este tiempo, la espera se cancela sola. */
export const LEADER_IDLE_MS = 4000;

export interface Leader {
  /** Devuelve true si la tecla fue de la secuencia (ya consumida). */
  onKey: (event: KeyboardEvent) => boolean;
  active: () => boolean;
  cancel: () => void;
}

interface Deps {
  enabled: () => boolean;
  /** Hay un diálogo o menú abierto. */
  blocked: () => boolean;
  run: (command: KeyCommand, event: KeyboardEvent) => void;
  toast: (text: string) => void;
  doc?: Document;
}

export function createLeader({ enabled, blocked, run, toast, doc = document }: Deps): Leader {
  let waiting = false;
  let menuTimer = 0;
  let idleTimer = 0;
  let box: HTMLElement | null = null;

  const consume = (event: KeyboardEvent): void => {
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
  };

  const cancel = (): void => {
    waiting = false;
    window.clearTimeout(menuTimer);
    window.clearTimeout(idleTimer);
    doc.documentElement.removeAttribute(ATTR.leader);
    box?.remove();
    box = null;
  };

  const showMenu = (): void => {
    box = doc.createElement('div');
    box.className = LEADER_CLASS;
    box.setAttribute('role', 'status');
    const title = doc.createElement('div');
    title.className = `${LEADER_CLASS}-title`;
    title.textContent = 'G … ir a';
    const list = doc.createElement('div');
    list.className = `${LEADER_CLASS}-list`;
    for (const e of GOTO) {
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

  const startsHere = (event: KeyboardEvent): boolean =>
    event.code === 'KeyG' &&
    !event.ctrlKey &&
    !event.altKey &&
    !event.shiftKey &&
    !event.metaKey &&
    !event.repeat &&
    !event.isComposing &&
    !isEditable(event.target) &&
    !isEditable(doc.activeElement) &&
    !blocked() &&
    enabled();

  return {
    active: () => waiting,
    cancel,
    onKey(event) {
      if (!waiting) {
        if (!startsHere(event)) return false;
        consume(event);
        waiting = true;
        doc.documentElement.setAttribute(ATTR.leader, '');
        menuTimer = window.setTimeout(() => waiting && showMenu(), LEADER_MENU_MS);
        idleTimer = window.setTimeout(cancel, LEADER_IDLE_MS);
        return true;
      }
      if (['Shift', 'Control', 'Alt', 'Meta', 'CapsLock'].includes(event.key)) return true;
      consume(event);
      if (event.key === 'Escape' || event.ctrlKey || event.altKey || event.metaKey) {
        cancel();
        return true;
      }
      const step = leaderStep(event.code);
      cancel();
      if ('done' in step) run(step.done, event);
      else toast(`G ${event.key.length === 1 ? event.key.toUpperCase() : event.key}: no hace nada (G y esperá para ver el menú)`);
      return true;
    },
  };
}
