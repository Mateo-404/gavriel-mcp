/**
 * Filtro y selección por varios tipos de evento en el panel de monitoreo, como si fuera nativo de Gavriel.
 *
 * Gavriel solo deja un filtro por tipo a la vez y al cambiar de filtro suelta la selección. Acá los propios botones de filtro pasan a
 * ser multiselección: un clic en un tipo lo suma (se ven solo las tarjetas de los tipos elegidos y se marcan sus casillas); otro clic
 * lo saca. Con «Corte de energía» + «Batería baja» elegidos quedan a la vista y marcadas las de ambos, listas para el cierre rápido.
 * Al final de la fila de filtros hay «Seleccionar todas (N)», que pasa a «Quitar selección» (vuelve todo a como estaba). Con Alt
 * apretado el clic hace lo de siempre (el filtro de Gavriel). Las casillas se marcan con un clic real sobre la casilla de Gavriel.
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
export const HIDE_ATTR = 'data-gv-hide';

export interface TypeGroup {
  name: string;
  cards: HTMLElement[];
}

const boxOf = (card: Element): HTMLElement | null => card.querySelector<HTMLElement>(BOX);
const isChecked = (card: Element): boolean => boxOf(card)?.getAttribute('aria-checked') === 'true';
/** «Bateria Baja(1)» → «Bateria Baja». */
export const typeOfButton = (button: Element): string => (button.textContent ?? '').replace(/\s*\(\d+\)\s*$/, '').trim();

/** Las tipos de evento de una tarjeta. */
function typesOf(card: Element): Set<string> {
  return new Set([...card.querySelectorAll(TYPE)].map((el) => (el.textContent ?? '').trim()).filter(Boolean));
}

/** Las tarjetas con casilla, y las mismas agrupadas por tipo de evento (en orden de aparición). */
export function readCards(doc: Document = document): { all: HTMLElement[]; groups: TypeGroup[] } {
  const all = [...doc.querySelectorAll<HTMLElement>(CARD)].filter((card) => boxOf(card) !== null);
  const byName = new Map<string, HTMLElement[]>();
  for (const card of all) {
    for (const name of typesOf(card)) {
      const list = byName.get(name);
      if (list) list.push(card);
      else byName.set(name, [card]);
    }
  }
  return { all, groups: [...byName].map(([name, cards]) => ({ name, cards })) };
}

/** Deja las casillas de esas tarjetas en `on` (solo toca las que están al revés). Devuelve cuántas tocó. */
export function setChecked(cards: readonly HTMLElement[], on: boolean): number {
  let touched = 0;
  for (const card of cards) {
    if (isChecked(card) === on) continue;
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
  /** Tipos elegidos (vacío = sin filtro: se ven todas). */
  const active = new Set<string>();

  const visibleFilters = (): HTMLButtonElement[] => [...doc.querySelectorAll<HTMLButtonElement>(FILTER_BUTTON)].filter((b) => b.getClientRects().length > 0);
  const allButton = (): HTMLButtonElement | null => doc.querySelector<HTMLButtonElement>(`button.${ALL_CLASS}`);
  const matches = (card: Element): boolean => active.size === 0 || [...typesOf(card)].some((t) => active.has(t));

  const clear = (): void => {
    allButton()?.remove();
    for (const b of doc.querySelectorAll(`[${ON_ATTR}]`)) b.removeAttribute(ON_ATTR);
    for (const c of doc.querySelectorAll(`[${HIDE_ATTR}]`)) c.removeAttribute(HIDE_ATTR);
  };

  const refresh = (): void => {
    if (!enabled) return clear();
    const buttons = visibleFilters();
    const { all, groups } = readCards(doc);
    const container = buttons[0]?.closest<HTMLElement>(FILTERS) ?? [...doc.querySelectorAll<HTMLElement>(FILTERS)].find((el) => el.getClientRects().length > 0);
    if (!container || all.length === 0) {
      active.clear();
      return clear();
    }
    for (const name of [...active]) if (!groups.some((g) => g.name === name)) active.delete(name); // ya no hay de ese tipo

    for (const card of all) {
      const hide = !matches(card);
      if (card.hasAttribute(HIDE_ATTR) !== hide) card.toggleAttribute(HIDE_ATTR, hide);
    }
    for (const b of buttons) {
      const on = active.has(typeOfButton(b));
      if (b.hasAttribute(ON_ATTR) !== on) b.toggleAttribute(ON_ATTR, on);
    }

    const shown = all.filter(matches);
    const resettable = active.size > 0 || all.some(isChecked);
    let button = allButton();
    if (!button || button.parentElement !== container) {
      button?.remove();
      button = doc.createElement('button');
      button.type = 'button';
      button.className = ALL_CLASS;
      container.append(button);
    }
    const label = resettable ? 'Quitar selección' : `Seleccionar todas (${shown.length})`;
    if (button.textContent !== label) button.textContent = label;
    if (button.hasAttribute(ON_ATTR) !== resettable) button.toggleAttribute(ON_ATTR, resettable);
    if (container.lastElementChild !== button) container.append(button);
  };

  const run = guard('seleccionar por tipo', refresh);

  const toggleType = (name: string): void => {
    const { groups } = readCards(doc);
    const mine = groups.find((g) => g.name === name)?.cards ?? [];
    if (active.has(name)) {
      active.delete(name);
      // Se desmarcan las suyas, salvo las que también son de otro tipo todavía elegido
      setChecked(mine.filter((card) => ![...typesOf(card)].some((t) => active.has(t))), false);
    } else {
      active.add(name);
      setChecked(mine, true);
    }
  };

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
    if (filter) toggleType(typeOfButton(filter));
    else if (active.size > 0 || current.all.some(isChecked)) {
      active.clear(); // «Quitar selección»: se ve todo de nuevo y no queda nada marcado
      setChecked(current.all, false);
    } else setChecked(current.all, true);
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
        active.clear();
        clear();
      }
    },
  };
}
