import { beforeEach, describe, expect, test } from 'bun:test';
import { createSelectByType, readCards, toggleCards } from '../../src/content/select-by-type';

/** Tarjeta como la de Gavriel: casilla (button role=checkbox que alterna aria-checked al hacer clic) y un bloque por tipo de evento. */
function card(types: string[]): string {
  const blocks = types.map((t) => `<div class="monitoring-panel-event-block"><span class="text-sm font-semibold">${t}</span><span class="text-sm">(1)</span></div>`).join('');
  return `<div class="monitoring-panel-event-card"><span class="monitoring-panel-card-title"><button type="button" role="checkbox" aria-checked="false"></button></span>${blocks}</div>`;
}

function mount(cards: string[][]): void {
  document.body.innerHTML = `<div class="monitoring-panel-toolbar-filters"><button class="monitoring-panel-filter-btn">x</button></div>${cards.map(card).join('')}`;
  for (const box of document.querySelectorAll<HTMLElement>('[role="checkbox"]')) {
    box.addEventListener('click', () => box.setAttribute('aria-checked', String(box.getAttribute('aria-checked') !== 'true')));
  }
}

const checked = (): number => document.querySelectorAll('[aria-checked="true"]').length;

describe('seleccionar por tipo', () => {
  beforeEach(() => mount([['Corte de energía'], ['Corte de energía'], ['Batería baja'], ['Corte de energía', 'Batería baja']]));

  test('agrupa por tipo; una tarjeta con dos tipos cuenta para los dos', () => {
    const { all, groups } = readCards();
    expect(all).toHaveLength(4);
    expect(groups.map((g) => [g.name, g.cards.length])).toEqual([['Corte de energía', 3], ['Batería baja', 2]]);
  });

  test('toggleCards marca las que faltan y, si ya están todas, las desmarca', () => {
    const { groups } = readCards();
    expect(toggleCards(groups[0]!.cards)).toBe(3);
    expect(checked()).toBe(3);
    expect(toggleCards(groups[1]!.cards)).toBe(1); // la del medio ya estaba marcada
    expect(checked()).toBe(4);
    toggleCards(groups[0]!.cards);
    expect(checked()).toBe(1); // queda solo la que es solo de «Batería baja»
  });

  test('la fila se dibuja debajo de los filtros, con «Todas» y un botón por tipo; los clics combinan tipos', () => {
    const feature = createSelectByType();
    feature.setEnabled(true);
    feature.refresh();
    const bar = document.querySelector('.gv-seltype')!;
    expect(bar.previousElementSibling?.className).toBe('monitoring-panel-toolbar-filters');
    const labels = [...bar.querySelectorAll('button')].map((b) => b.textContent);
    expect(labels).toEqual(['Todas (4)', 'Corte de energía (3)', 'Batería baja (2)']);

    bar.querySelectorAll('button')[1]!.click();
    bar.querySelectorAll('button')[2]!.click();
    expect(checked()).toBe(4);
    feature.refresh();
    expect(document.querySelector('.gv-seltype button')!.textContent).toBe('Quitar todas');
    feature.setEnabled(false);
    expect(document.querySelector('.gv-seltype')).toBeNull();
  });

  test('sin tarjetas no hay fila', () => {
    mount([]);
    const feature = createSelectByType();
    feature.setEnabled(true);
    feature.refresh();
    expect(document.querySelector('.gv-seltype')).toBeNull();
    feature.setEnabled(false);
  });
});
