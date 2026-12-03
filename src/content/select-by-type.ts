/**
 * Selección por tipo de evento en el panel de monitoreo, como si fuera nativo de Gavriel.
 *
 * Gavriel solo deja un filtro por tipo a la vez y al cambiar de filtro suelta la selección. Acá los propios botones de filtro pasan a
 * ser multiselección: un clic marca las casillas de todas las tarjetas de ese tipo (otro clic las desmarca) y el botón queda resaltado.
 * Se pueden combinar varios tipos (corte de energía + batería baja) y cerrar todo junto con el cierre rápido. Al final de la fila de
 * filtros se suma «Seleccionar todas». Con Alt apretado el clic hace lo de siempre (filtrar). No se guarda estado propio: lo marcado
 * se lee siempre de las casillas de las tarjetas.
 *
 * Una tarjeta puede traer más de un tipo de evento: cuenta para cada uno de ellos.
 */
import { guard, watchDom } from './runtime';

const CARD = '.monitoring-panel-event-card';
const BOX = 'button[role="checkbox"]';
const TYPE = '.monitoring-panel-event-block span.font-semibold';
const FILTERS = '.monitoring-panel-toolbar-filters';
const FILTER_BUTTON = 'button.monitoring-panel-filter-btn';
export const ALL_CLASS = 'gv-selall';
export const ON_ATTR = 'data-gv-on';

export interface TypeGroup {
  name: string;
  cards: HTMLElement[];
}

const boxOf = (card: Element): HTMLElement | null => card.querySelector<HTMLElement>(BOX);
const isChecked = (card: Element): boolean => boxOf(card)?.getAttribute('aria-checked') === 'true';
/** «Bateria Baja(1)» → «Bateria Baja». */
export const typeOfButton = (button: Element): string => (button.textContent ?? '').replace(/\s*\(\d+\)\s*$/, '').trim();

/** Las tarjetas con casilla, y las mismas agrupadas por tipo de evento (en orden de aparición). */
export function readCards(doc: Document = document): { all: HTMLElement[]; groups: TypeGroup[] } {
  const all = [...doc.querySelectorAll<HTMLElement>(CARD)].filter((card) => boxOf(card) !== null);
  const byName = new Map<string, HTMLElement[]>();
  for (const card of all) {
    const names = new Set([...card.querySelectorAll(TYPE)].map((el) => (el.textContent ?? '').trim()).filter(Boolean));
    for (const name of names) {
      const list = byName.get(name);
      if (list) list.push(card);
      else byName.set(name, [card]);
    }
  }
  return { all, groups: [...byName].map(([name, cards]) => ({ name, cards })) };
}

/** Si todas están marcadas las desmarca; si no, marca las que faltan. Devuelve cuántas casillas tocó. */
export function toggleCards(cards: readonly HTMLElement[]): number {
  const allOn = cards.length > 0 && cards.every(isChecked);
  let touched = 0;
  for (const card of cards) {
    if (isChecked(card) !== allOn) continue;
    boxOf(card)?.click();
    touched++;
  }
  return touched;
}

export interface SelectByType {
  setEnabled: (on: boolean) => void;
  refresh: () => void;
}

export function createSelectByType(doc: Document = document): SelectByType {
  let enabled = false;
  let stop: (() => void) | undefined;

  const visibleFilters = (): HTMLButtonElement[] => [...doc.querySelectorAll<HTMLButtonElement>(FILTER_BUTTON)].filter((b) => b.getClientRects().length > 0);
  const allButton = (): HTMLButtonElement | null => doc.querySelector<HTMLButtonElement>(`button.${ALL_CLASS}`);

  const clear = (): void => {
    allButton()?.remove();
    for (const b of doc.querySelectorAll(`[${ON_ATTR}]`)) b.removeAttribute(ON_ATTR);
  };

  const refresh = (): void => {
    if (!enabled) return clear();
    const buttons = visibleFilters();
    const { all, groups } = readCards(doc);
    const container = buttons[0]?.closest<HTMLElement>(FILTERS) ?? [...doc.querySelectorAll<HTMLElement>(FILTERS)].find((el) => el.getClientRects().length > 0);
    if (!container || all.length === 0) return clear();

    for (const b of buttons) {
      const group = groups.find((g) => g.name === typeOfButton(b));
      const on = !!group && group.cards.every(isChecked);
      if (b.hasAttribute(ON_ATTR) !== on) b.toggleAttribute(ON_ATTR, on);
    }

    const everything = all.every(isChecked);
    let button = allButton();
    if (!button || button.parentElement !== container) {
      button?.remove();
      button = doc.createElement('button');
      button.type = 'button';
      button.className = ALL_CLASS;
      container.append(button);
    }
    const label = everything ? 'Quitar selección' : `Seleccionar todas (${all.length})`;
    if (button.textContent !== label) button.textContent = label;
    if (button.hasAttribute(ON_ATTR) !== everything) button.toggleAttribute(ON_ATTR, everything);
    if (container.lastElementChild !== button) container.append(button);
  };

  const run = guard('seleccionar por tipo', refresh);

  const onClick = guard('seleccionar por tipo (clic)', (event: Event) => {
    if (!enabled || !(event instanceof MouseEvent) || event.altKey) return;
    const target = event.target instanceof Element ? event.target : null;
    const all = target?.closest(`button.${ALL_CLASS}`);
    const filter = target?.closest(FILTER_BUTTON);
    if (!all && !filter) return;
    if (filter?.hasAttribute('data-gv-native')) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const current = readCards(doc);
    toggleCards(all ? current.all : (current.groups.find((g) => g.name === typeOfButton(filter!))?.cards ?? []));
    run();
  });

  return {
    refresh: run,
    setEnabled(on) {
      if (on === enabled) return;
      enabled = on;
      if (on) {
        doc.addEventListener('click', onClick, true);
        stop = watchDom(run, { delayMs: 120, fallbackMs: 1500, routes: /^\/monitoring-panel/, name: 'seleccion-tipo' });
      } else {
        doc.removeEventListener('click', onClick, true);
        stop?.();
        stop = undefined;
        clear();
      }
    },
  };
}
