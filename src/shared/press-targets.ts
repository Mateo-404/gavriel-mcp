/**
 * Teclas fijas que aprietan un botón de Gavriel (v0.97.0, en lugar del modo pistas con F): qué botón es cada una.
 * Selectores relevados en vivo en el panel (13/12/2026); si Gavriel no muestra el botón, la tecla avisa y no hace nada.
 */
export type PressKind = 'softphone' | 'prioHigh' | 'prioMedium' | 'prioLow';

export const PRESS_TARGETS: Readonly<Record<PressKind, { selector: string; name: string }>> = {
  // «Abrir softphone» (y su variante para cerrarlo)
  softphone: { selector: 'button[aria-label*="softphone" i]', name: 'el teléfono' },
  prioHigh: { selector: 'button.monitoring-panel-card-priority-high', name: 'Prioridad alta' },
  prioMedium: { selector: 'button.monitoring-panel-card-priority-medium', name: 'Prioridad media' },
  prioLow: { selector: 'button.monitoring-panel-card-priority-low', name: 'Prioridad baja' },
};
