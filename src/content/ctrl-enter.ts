/**
 * Qué hace Ctrl+Enter ahora mismo (null = no interceptar la tecla). Es la decisión sola, sin tocar la página: `shortcuts.ts` le
 * pasa sondas que leen la pantalla, y cada una se consulta solo si hace falta (las más caras recorren los botones), en este orden
 * de prioridad:
 *
 *  1. un diálogo abierto → confirmarlo (tiene prioridad sobre todo lo demás);
 *  2. sin llamada en curso: llamada entrante → atenderla; número escrito en el marcador (con el foco ahí) → marcar;
 *  5. en el panel, sin escribir ni menú abierto: tarjetas seleccionadas → cierre rápido; si no, filtro activo → «Procesar masivo»;
 *  6. sin escribir ni diálogo abierto, en una cuenta intervenida → abrir «Cerrar intervención»;
 *  7. en llamada y nada de lo anterior → solo avisar «Para cortar: Alt+Q».
 *
 * Ctrl+Enter NUNCA corta una llamada (11/12/2026, pedido del usuario): «cortar» tenía prioridad sobre «cerrar» y en llamada
 * cerrar una intervención o un cierre masivo cortaba la llamada (error de modo). Cortar es irreversible: tiene su tecla, Alt+Q.
 */
export type PrimaryAction = 'confirm' | 'hangup' | 'answer' | 'dial' | 'closeSelected' | 'bulk' | 'close' | 'page' | 'hangupHint';

export interface PlanProbe {
  /** Hay un diálogo con botón principal. */
  dialogPrimary: () => boolean;
  calling: () => boolean;
  /** Hay una llamada entrante con su botón «Atender». */
  answer: () => boolean;
  /** El campo del marcador tiene el foco, un número escrito y botón para marcar. */
  dialReady: () => boolean;
  /** Pantalla del panel de eventos. */
  panelActive: () => boolean;
  /** El foco está escribiendo en un campo. */
  editing: () => boolean;
  /** Hay un menú o diálogo modal abierto. */
  modal: () => boolean;
  /** Hay tarjetas del panel seleccionadas (Ctrl+clic). */
  hasSelection: () => boolean;
  /** Hay filtro activo con botón «Procesar masivo». */
  bulkButton: () => boolean;
  /** Hay botón «Cerrar intervención» (cuenta intervenida). */
  closeButton: () => boolean;
  /** Botón principal de la pantalla (Nuevo Ticket, Buscar…; ver page.ts findPagePrimary). Opcional. */
  pageButton?: () => boolean;
}

export function planPrimary(probe: PlanProbe): PrimaryAction | null {
  if (probe.dialogPrimary()) return 'confirm';
  const calling = probe.calling();
  // En llamada no se atiende otra ni se marca con la misma tecla (dejaría la actual en espera)
  if (!calling && probe.answer()) return 'answer';
  if (!calling && probe.dialReady()) return 'dial';
  let modalSeen: boolean | undefined;
  const modal = (): boolean => (modalSeen ??= probe.modal());
  if (probe.panelActive() && !probe.editing() && !modal()) {
    if (probe.hasSelection()) return 'closeSelected';
    if (probe.bulkButton()) return 'bulk';
  }
  // Nunca mientras escribís en un campo ni con un diálogo abierto (podría ser el Ctrl+Enter de otro formulario)
  if (!probe.editing() && !modal() && probe.closeButton()) return 'close';
  if (!modal() && probe.pageButton?.()) return 'page';
  return calling ? 'hangupHint' : null;
}
