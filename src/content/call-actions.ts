/**
 * Acciones que tocan llamadas y el cierre (salieron de shortcuts.ts, sin cambiar su comportamiento):
 *  - `callContact(N)`: llama al contacto N con el botón REAL del contacto (deja el registro «Teléfono» en el historial);
 *    si la lista no está a la vista, por el menú «Llamar a…» del botón flotante. Nunca con `call()` del softphone.
 *  - `hangUp()`: corta por la interfaz (abre el softphone si hace falta y lo deja como estaba).
 *  - `openCloseIntervention()`: abre «Cerrar intervención» y deja el cursor en Resolución (confirmar sigue siendo manual).
 *  - `runPrimary(acción)`: lo que hace Ctrl+Enter una vez decidido (ver ctrl-enter.ts).
 * Seguridad: bloqueo de llamadas dobles de 1,5 s, nunca llama con una llamada en curso ni con un menú o diálogo abierto, y
 * una entrante que llega justo después de que Ctrl+Enter significaba «cortar» no se atiende con esa misma pulsación.
 * Todo lo que toca la página llega por `deps` (ver test/dom/call-actions.test.ts).
 */
import type { PrimaryAction } from './ctrl-enter';
import type { Contact } from './page';
import { activateTab, sleep, waitFor } from './async';
import { ATTR } from '../shared/html-attrs';

export const LOCK_MS = 1500;
/** Si Ctrl+Enter significaba «cortar» hace menos de esto, la primera pulsación no atiende una entrante (era para cortar). */
export const ANSWER_GUARD_MS = 2000;

export interface CallActionsDeps {
  isCalling: () => boolean;
  modalOpen: () => boolean;
  findContacts: () => Contact[];
  findMenuContacts: () => Contact[];
  findHangup: () => HTMLButtonElement | undefined;
  callingFab: () => HTMLButtonElement | undefined;
  findAnswer: () => HTMLButtonElement | undefined;
  findCloseIntervention: () => HTMLButtonElement | undefined;
  dialInput: () => HTMLInputElement | undefined | null;
  dialButtonFor: (input: HTMLInputElement) => HTMLButtonElement | undefined | null;
  visible: (el: Element) => boolean;
  ownText: (el: Element) => string;
  /** Selector del botón «Elegir otro contacto» (menú «Llamar a…») y del botón flotante cerrado. */
  menuToggleSelector: string;
  fabOpenSelector: string;
  toast: (message: string) => void;
  /** Volver a dibujar los indicadores. */
  schedule: () => void;
  sip: { run: (action: 'hangup' | 'answer') => Promise<boolean> };
  confirmDialog: () => void;
  openCloseSelected: () => void;
  openBulk: () => void;
  now?: () => number;
}

export interface CallActions {
  callContact: (position: number) => Promise<boolean>;
  hangUp: () => Promise<void>;
  openCloseIntervention: () => Promise<void>;
  runPrimary: (action: PrimaryAction) => void;
  /** La ronda ya cortó la anterior: el bloqueo de llamadas dobles no aplica. */
  resetCallLock: () => void;
  /** Se acaba de cortar con Alt+Q (ver ANSWER_GUARD_MS). */
  markHangupShown: () => void;
}

export function createCallActions(deps: CallActionsDeps): CallActions {
  const now = deps.now ?? Date.now;
  const { toast, schedule, isCalling } = deps;
  let lastCallAt = 0;
  let callingFromMenu = false;
  let hangingUp = false;
  let closing = false;
  let lastHangupShownAt = 0;

  const startCall = (contact: Contact): void => {
    toast(`Llamando a ${contact.name}…`);
    contact.button.click();
  };

  /**
   * Llama al contacto N desde cualquier pestaña de la cuenta. Si la lista de contactos no está a la vista (Gavriel solo
   * dibuja la pestaña activa), usa el menú "Llamar a…" del botón flotante: lo abre, elige el contacto y, si hizo falta
   * abrirlo, lo deja cerrado.
   */
  const callContact = async (position: number): Promise<boolean> => {
    const refuse = (message: string): boolean => {
      toast(message);
      return false;
    };
    if (isCalling()) return refuse('Ya hay una llamada en curso (Alt+Q para cortar)');
    if (deps.modalOpen()) return refuse('Cerrá el menú o diálogo abierto para llamar');
    if (callingFromMenu || now() - lastCallAt < LOCK_MS) return false; // evita llamadas dobles

    const listed = deps.findContacts().find((c) => c.position === position);
    if (listed) {
      if (listed.button.disabled) return refuse(`No se puede llamar a ${listed.name}`);
      lastCallAt = now();
      startCall(listed);
      return true;
    }
    if (deps.findContacts().length > 0) return refuse(`No hay contacto ${position} en esta cuenta`);

    const toggle = document.querySelector<HTMLButtonElement>(deps.menuToggleSelector);
    // En el celular el menú de contactos de Gavriel queda oculto bajo nuestra barra: igual se abre y se llama por él
    const mobile = document.documentElement.hasAttribute(ATTR.mobile);
    if (!toggle || (!mobile && !deps.visible(toggle))) return refuse('Abrí una cuenta para llamar a sus contactos');

    let started = false;
    callingFromMenu = true;
    try {
      const wasOpen = toggle.getAttribute('aria-expanded') === 'true';
      if (!wasOpen) toggle.click();
      const menuContacts = await waitFor(() => {
        const found = deps.findMenuContacts();
        return found.length > 0 ? found : null;
      }, 700);
      const target = menuContacts?.find((c) => c.position === position);
      if (!target) {
        toast(`No hay contacto ${position} en esta cuenta`);
      } else {
        lastCallAt = now();
        startCall(target); // Gavriel inicia la llamada y cierra el menú
        started = true;
      }
      await sleep(250);
      if (!wasOpen && toggle.getAttribute('aria-expanded') === 'true') toggle.click(); // no lo dejamos abierto
    } finally {
      callingFromMenu = false;
      schedule();
    }
    return started;
  };

  const hangUp = async (): Promise<void> => {
    hangingUp = true;
    try {
      let button = deps.findHangup() ?? null;
      let openedPanel = false;
      if (!button) {
        // Solo se abre si está cerrado: el botón rojo dice "Abrir softphone".
        // Si ya está abierto (dice "Minimizar"), basta con volver a "Marcador".
        const red = deps.callingFab();
        const fab = red ? (red.matches(deps.fabOpenSelector) ? red : null) : document.querySelector<HTMLButtonElement>(deps.fabOpenSelector);
        if (fab) {
          fab.click();
          openedPanel = true;
        }
        button = await waitFor(() => {
          const found = deps.findHangup();
          if (found) return found;
          const marcador = [...document.querySelectorAll<HTMLElement>('[role="tab"]')].find(
            (t) => deps.ownText(t) === 'Marcador' && t.getAttribute('aria-selected') === 'false',
          );
          if (marcador) activateTab(marcador);
          return null;
        }, 900);
      }
      if (!button) return toast('No encontré el botón de colgar');
      toast('Cortando llamada…');
      button.click();
      if (openedPanel) {
        // lo dejamos como estaba: panel minimizado
        await sleep(250);
        document.querySelector<HTMLButtonElement>('button[aria-label="Minimizar softphone"]')?.click();
      }
    } finally {
      hangingUp = false;
      schedule();
    }
  };

  /**
   * Abre el formulario de "Cerrar intervención" y deja el cursor listo en "Resolución". El formulario es un diálogo de Radix:
   * al abrirse manda el foco al primer control (el selector de Categoría, id="category"), así que se espera a que aparezca
   * el textarea (id="resolution") y se lo enfoca. Confirmar sigue siendo manual: el botón queda deshabilitado hasta completar
   * Categoría y Resolución.
   */
  const openCloseIntervention = async (): Promise<void> => {
    const button = deps.findCloseIntervention();
    if (!button) return;
    closing = true;
    try {
      toast('Cerrar intervención: escribí la resolución');
      button.click();
      const area = await waitFor(() => {
        const field = document.getElementById('resolution');
        return field instanceof HTMLTextAreaElement && deps.visible(field) ? field : null;
      }, 2000);
      if (!area) return;
      // Radix enfoca Categoría al abrir; se enfoca Resolución después y se vuelve a comprobar
      for (const pause of [150, 300]) {
        await sleep(pause);
        if (document.activeElement !== area) area.focus();
      }
    } finally {
      closing = false;
      schedule();
    }
  };

  const runPrimary = (action: PrimaryAction): void => {
    if (action === 'confirm') {
      deps.confirmDialog();
    } else if (action === 'hangup') {
      if (hangingUp) return;
      // Primero se llama a hangup() del softphone (lo mismo que hace «Colgar», sin abrir panel ni pestañas);
      // si no se lo encuentra, se hace el recorrido por la interfaz de siempre
      hangingUp = true;
      void deps.sip.run('hangup').then((direct) => {
        hangingUp = false;
        if (direct) {
          toast('Llamada cortada');
          schedule();
        } else if (isCalling()) {
          void hangUp(); // respaldo por la interfaz, solo si sigue habiendo llamada
        }
      });
    } else if (action === 'closeSelected') {
      deps.openCloseSelected();
    } else if (action === 'bulk') {
      toast('Procesar masivo: escribí el motivo');
      deps.openBulk();
    } else if (action === 'close') {
      if (!closing) void openCloseIntervention();
    } else if (action === 'answer') {
      // Si hace un instante Ctrl+Enter era «cortar», la tecla era para eso: no se atiende la que entra justo ahora
      if (now() - lastHangupShownAt < ANSWER_GUARD_MS) {
        lastHangupShownAt = 0; // una sola vez: la próxima pulsación sí atiende
        return toast('Entró una llamada: Ctrl+Enter de nuevo para atender');
      }
      void deps.sip.run('answer').then((direct) => {
        toast('Atendiendo llamada…');
        if (!direct) deps.findAnswer()?.click();
        schedule();
      });
    } else {
      const input = deps.dialInput();
      const dial = input && deps.dialButtonFor(input);
      const t = now();
      if (input && dial && !dial.disabled && t - lastCallAt >= LOCK_MS) {
        lastCallAt = t;
        toast(`Llamando a ${input.value.trim()}…`);
        dial.click();
      }
    }
  };

  return {
    callContact,
    hangUp,
    openCloseIntervention,
    runPrimary,
    resetCallLock: () => {
      lastCallAt = 0;
    },
    markHangupShown: () => {
      lastHangupShownAt = now();
    },
  };
}
