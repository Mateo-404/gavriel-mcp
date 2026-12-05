/**
 * Shift+clic y Ctrl+Shift+clic en las tarjetas del panel: selección por rango (la lógica está en shared/range-select.ts).
 *
 * Escucha el clic en captura, antes que React. Con Shift lo frena (en Gavriel abriría la cuenta) y llega a la selección pedida
 * repitiendo el Ctrl+clic de Gavriel solo en las tarjetas que tienen que cambiar: así la selección sigue siendo la de Gavriel
 * (Ctrl+Enter, la barra de acciones y el cierre rápido la ven igual). Nunca abre una cuenta: los clics propios llevan Ctrl.
 * El Ctrl+clic solo pasa de largo (lo maneja Gavriel) y mueve el ancla.
 */
import { planRange } from '../shared/range-select';
import { MAX_ACCOUNTS } from '../shared/intervention-actions';
import type { EventCard } from './events-nav';

const CARD = '.monitoring-panel-event-card';
const SELECTED = 'monitoring-panel-event-card-selected';

export interface PanelSelectDeps {
  enabled: () => boolean;
  cards: () => EventCard[];
  focusedKey: () => string | null;
  toast: (message: string) => void;
  doc?: Document;
}

export function installPanelSelect(deps: PanelSelectDeps): () => void {
  const doc = deps.doc ?? document;
  let anchor: string | null = null;
  /** Mientras se repiten los Ctrl+clic propios, el oyente no los toma como del usuario. */
  let replaying = false;

  const onClick = (event: MouseEvent): void => {
    if (replaying || event.button !== 0 || !deps.enabled()) return;
    const el = (event.target as Element | null)?.closest?.<HTMLElement>(CARD);
    if (!el) return;
    const all = deps.cards();
    const hit = all.find((c) => c.el === el);
    if (!hit) return;
    const ctrl = event.ctrlKey || event.metaKey;

    if (!event.shiftKey) {
      if (ctrl) anchor = hit.key; // el Ctrl+clic lo hace Gavriel
      return;
    }

    // Shift: Gavriel abriría la cuenta; acá se selecciona el rango
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
    const keys = all.map((c) => c.key);
    const selected = new Set(all.filter((c) => c.el.classList.contains(SELECTED)).map((c) => c.key));
    const plan = planRange(keys, selected, anchor ?? deps.focusedKey(), hit.key, ctrl, MAX_ACCOUNTS);
    if (!plan) return;
    anchor = plan.anchor;
    replaying = true;
    try {
      const byKey = new Map(all.map((c) => [c.key, c.el]));
      for (const key of plan.toggle) {
        const card = byKey.get(key);
        if (!card?.isConnected) continue;
        card.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true, button: 0, view: doc.defaultView }));
      }
    } finally {
      replaying = false;
    }
    if (plan.clipped) deps.toast(`Se seleccionan hasta ${MAX_ACCOUNTS} cuentas a la vez`);
  };

  // Shift+clic selecciona texto en el navegador: se evita sobre las tarjetas
  const onMouseDown = (event: MouseEvent): void => {
    if (event.shiftKey && deps.enabled() && (event.target as Element | null)?.closest?.(CARD)) event.preventDefault();
  };

  doc.addEventListener('click', onClick, true);
  doc.addEventListener('mousedown', onMouseDown, true);
  return () => {
    doc.removeEventListener('click', onClick, true);
    doc.removeEventListener('mousedown', onMouseDown, true);
  };
}
