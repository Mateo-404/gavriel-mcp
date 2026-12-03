/**
 * Selección por tipo de evento en el panel de monitoreo, para el cierre rápido (y el masivo de Gavriel).
 *
 * Gavriel solo deja un filtro por tipo a la vez, y al cambiar de filtro suelta la selección. Acá se agrega, debajo de sus filtros,
 * una fila «Seleccionar:» con un botón «Todas (N)» y un botón por cada tipo que hay en pantalla. Cada uno marca (o desmarca) las
 * casillas de sus tarjetas con un clic real sobre la casilla de Gavriel, así que se pueden combinar varios tipos (corte de energía +
 * batería baja) y después cerrar todo junto. No se guarda estado propio: lo marcado se lee siempre de las casillas.
 *
 * Una tarjeta puede traer más de un tipo de evento: cuenta para cada uno de ellos.
 */
import { guard, watchDom } from './runtime';

const CARD = '.monitoring-panel-event-card';
const BOX = 'button[role="checkbox"]';
const TYPE = '.monitoring-panel-event-block span.font-semibold';
const FILTERS = '.monitoring-panel-toolbar-filters';
export const BAR_CLASS = 'gv-seltype';

export interface TypeGroup {
  name: string;
  cards: HTMLElement[];
}

const boxOf = (card: Element): HTMLElement | null => card.querySelector<HTMLElement>(BOX);
const isChecked = (card: Element): boolean => boxOf(card)?.getAttribute('aria-checked') === 'true';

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
  let bar: HTMLElement | null = null;
  let stop: (() => void) | undefined;
  let signature = '';

  const remove = (): void => {
    bar?.remove();
    bar = null;
    signature = '';
  };

  const button = (label: string, on: boolean, title: string, key: string): HTMLButtonElement => {
    const b = doc.createElement('button');
    b.type = 'button';
    b.className = `gv-seltype-btn${on ? ' gv-on' : ''}`;
    b.textContent = label;
    b.title = title;
    b.setAttribute('aria-pressed', String(on));
    b.dataset.key = key;
    return b;
  };

  const refresh = (): void => {
    if (!enabled) return remove();
    const filters = [...doc.querySelectorAll<HTMLElement>(FILTERS)].find((el) => el.getClientRects().length > 0);
    const { all, groups } = readCards(doc);
    if (!filters || all.length === 0) return remove();

    const everything = all.every(isChecked);
    const next = JSON.stringify([everything, all.length, groups.map((g) => [g.name, g.cards.length, g.cards.every(isChecked)])]);
    if (bar && bar.isConnected && bar.previousElementSibling === filters && next === signature) return;
    signature = next;

    if (!bar) {
      bar = doc.createElement('div');
      bar.className = BAR_CLASS;
      bar.addEventListener('click', (event) => {
        const target = (event.target as Element | null)?.closest<HTMLElement>('button[data-key]');
        if (!target) return;
        const current = readCards(doc);
        const key = target.dataset.key ?? '';
        toggleCards(key === '*' ? current.all : (current.groups.find((g) => g.name === key)?.cards ?? []));
      });
    }
    const label = doc.createElement('span');
    label.className = 'gv-seltype-label';
    label.textContent = 'Seleccionar:';
    const items: Node[] = [label, button(everything ? 'Quitar todas' : `Todas (${all.length})`, everything, 'Marca o desmarca todas las tarjetas que se ven', '*')];
    for (const g of groups) items.push(button(`${g.name} (${g.cards.length})`, g.cards.every(isChecked), g.name, g.name));
    bar.replaceChildren(...items);
    if (bar.previousElementSibling !== filters) filters.after(bar);
  };

  const run = guard('seleccionar por tipo', refresh);
  return {
    refresh: run,
    setEnabled(on) {
      enabled = on;
      if (on && !stop) stop = watchDom(run, { delayMs: 120, fallbackMs: 1500, routes: /^\/monitoring-panel/, name: 'seleccion-tipo' });
      if (!on) {
        stop?.();
        stop = undefined;
        remove();
      }
    },
  };
}
