import { beforeEach, describe, expect, test } from 'bun:test';
import { createSelectByType, readCards, toggleCards } from '../../src/content/select-by-type';

/** Tarjeta como la de Gavriel: casilla (button role=checkbox que alterna aria-checked al hacer clic) y un bloque por tipo de evento. */
function card(types: string[]): string {
  const blocks = types.map((t) => `<div class="monitoring-panel-event-block"><span class="text-sm font-semibold">${t}</span><span class="text-sm">(1)</span></div>`).join('');
  return `<div class="monitoring-panel-event-card"><span class="monitoring-panel-card-title"><button type="button" role="checkbox" aria-checked="false"></button></span>${blocks}</div>`;
}

let nativeFilterClicks = 0;

function mount(cards: string[][]): void {
  nativeFilterClicks = 0;
  document.body.innerHTML = `<div class="monitoring-panel-toolbar-filters"><button class="monitoring-panel-filter-btn">Corte de energía(3)</button><button class="monitoring-panel-filter-btn">Batería baja(2)</button></div>${cards.map(card).join('')}`;
  for (const box of document.querySelectorAll<HTMLElement>('[role="checkbox"]')) {
    box.addEventListener('click', () => box.setAttribute('aria-checked', String(box.getAttribute('aria-checked') !== 'true')));
  }
  for (const f of document.querySelectorAll('.monitoring-panel-filter-btn')) f.addEventListener('click', () => nativeFilterClicks++);
}

const checked = (): number => document.querySelectorAll('[aria-checked="true"]').length;
const filters = (): HTMLButtonElement[] => [...document.querySelectorAll<HTMLButtonElement>('.monitoring-panel-filter-btn')];
const selectAll = (): HTMLButtonElement | null => document.querySelector('button.gv-selall');

describe('seleccionar por tipo (nativo)', () => {
  beforeEach(() => mount([['Corte de energía'], ['Corte de energía'], ['Batería baja'], ['Corte de energía', 'Batería baja']]));

  test('agrupa por tipo; una tarjeta con dos tipos cuenta para los dos', () => {
    const { all, groups } = readCards();
    expect(all).toHaveLength(4);
    expect(groups.map((g) => [g.name, g.cards.length])).toEqual([['Corte de energía', 3], ['Batería baja', 2]]);
  });

  test('toggleCards marca las que faltan y, si ya están todas, las desmarca', () => {
    const { groups } = readCards();
    expect(toggleCards(groups[0]!.cards)).toBe(3);
    expect(toggleCards(groups[1]!.cards)).toBe(1);
    expect(checked()).toBe(4);
    toggleCards(groups[0]!.cards);
    expect(checked()).toBe(1);
  });

  test('un clic en un filtro marca sus tarjetas (sin filtrar) y lo resalta; varios tipos se combinan', () => {
    const feature = createSelectByType();
    feature.setEnabled(true);
    feature.refresh();
    filters()[0]!.click();
    expect(checked()).toBe(3);
    expect(filters()[0]!.hasAttribute('data-gv-on')).toBe(true);
    expect(filters()[1]!.hasAttribute('data-gv-on')).toBe(false);
    filters()[1]!.click();
    expect(checked()).toBe(4);
    expect(filters().every((f) => f.hasAttribute('data-gv-on'))).toBe(true);
    expect(nativeFilterClicks).toBe(0);
    filters()[0]!.click(); // desmarca
    expect(checked()).toBe(1);
    feature.setEnabled(false);
  });

  test('con Alt el filtro es el de Gavriel', () => {
    const feature = createSelectByType();
    feature.setEnabled(true);
    filters()[0]!.dispatchEvent(new MouseEvent('click', { bubbles: true, altKey: true }));
    expect(nativeFilterClicks).toBe(1);
    expect(checked()).toBe(0);
    feature.setEnabled(false);
  });

  test('«Seleccionar todas» va al final de la fila de filtros y alterna', () => {
    const feature = createSelectByType();
    feature.setEnabled(true);
    feature.refresh();
    const btn = selectAll()!;
    expect(btn.parentElement?.className).toBe('monitoring-panel-toolbar-filters');
    expect(btn.textContent).toBe('Seleccionar todas (4)');
    btn.click();
    expect(checked()).toBe(4);
    expect(selectAll()!.textContent).toBe('Quitar selección');
    selectAll()!.click();
    expect(checked()).toBe(0);
    feature.setEnabled(false);
    expect(selectAll()).toBeNull();
    expect(document.querySelector('[data-gv-on]')).toBeNull();
  });

  test('sin tarjetas no hay botón', () => {
    mount([]);
    const feature = createSelectByType();
    feature.setEnabled(true);
    feature.refresh();
    expect(selectAll()).toBeNull();
    feature.setEnabled(false);
  });
});
