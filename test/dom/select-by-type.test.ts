import { beforeEach, describe, expect, test } from 'bun:test';
import { createSelectByType, readCards, setChecked } from '../../src/content/select-by-type';

/** Tarjeta como la de Gavriel: casilla (button role=checkbox que alterna aria-checked al hacer clic) y un bloque por tipo de evento. */
function card(types: string[]): string {
  const blocks = types.map((t) => `<div class="monitoring-panel-event-block"><span class="text-sm font-semibold">${t}</span><span class="text-sm">(1)</span></div>`).join('');
  return `<div class="monitoring-panel-event-card"><span class="monitoring-panel-card-title"><button type="button" role="checkbox" aria-checked="false"></button></span>${blocks}</div>`;
}

let nativeFilterClicks = 0;
// Un documento propio: otros tests dejan funciones activas en el global y escucharían los mismos clics
let doc: Document = document.implementation.createHTMLDocument("t");

function mount(cards: string[][]): void {
  doc = document.implementation.createHTMLDocument("t");
  nativeFilterClicks = 0;
  doc.body.innerHTML = `<div class="monitoring-panel-toolbar-filters"><button class="monitoring-panel-filter-btn">Corte de energía(3)</button><button class="monitoring-panel-filter-btn">Batería baja(2)</button><button class="monitoring-panel-filter-btn">Fallo(1)</button></div>${cards.map(card).join('')}`;
  for (const box of doc.querySelectorAll<HTMLElement>('[role="checkbox"]')) {
    box.addEventListener('click', () => box.setAttribute('aria-checked', String(box.getAttribute('aria-checked') !== 'true')));
  }
  for (const f of doc.querySelectorAll('.monitoring-panel-filter-btn')) f.addEventListener('click', () => nativeFilterClicks++);
}

const checked = (): number => doc.querySelectorAll('[aria-checked="true"]').length;
const shown = (): number => doc.querySelectorAll('.monitoring-panel-event-card:not([data-gv-hide])').length;
const filters = (): HTMLButtonElement[] => [...doc.querySelectorAll<HTMLButtonElement>('.monitoring-panel-filter-btn')];
const selectAll = (): HTMLButtonElement | null => doc.querySelector('button.gv-selall');

describe('filtro y selección por varios tipos (nativo)', () => {
  beforeEach(() => mount([['Corte de energía'], ['Corte de energía'], ['Batería baja'], ['Corte de energía', 'Batería baja'], ['Fallo']]));

  test('agrupa por tipo; una tarjeta con dos tipos cuenta para los dos', () => {
    const { all, groups } = readCards(doc);
    expect(all).toHaveLength(5);
    expect(groups.map((g) => [g.name, g.cards.length])).toEqual([['Corte de energía', 3], ['Batería baja', 2], ['Fallo', 1]]);
  });

  test('setChecked solo toca las casillas que están al revés', () => {
    const { groups } = readCards(doc);
    expect(setChecked(groups[0]!.cards, true)).toBe(3);
    expect(setChecked(groups[1]!.cards, true)).toBe(1);
    expect(setChecked(groups[1]!.cards, true)).toBe(0);
    expect(checked()).toBe(4);
  });

  test('elegir un tipo filtra y marca; elegir otro suma; sacarlo deja el otro', () => {
    const feature = createSelectByType(doc);
    feature.setEnabled(true);
    feature.refresh();
    expect(shown()).toBe(5);

    filters()[0]!.click();
    expect(shown()).toBe(3);
    expect(checked()).toBe(3);
    expect(filters()[0]!.hasAttribute('data-gv-on')).toBe(true);

    filters()[1]!.click();
    expect(shown()).toBe(4); // los dos tipos; «Fallo» queda oculta
    expect(checked()).toBe(4);
    expect(nativeFilterClicks).toBe(0);

    filters()[0]!.click(); // saca «Corte de energía»: queda solo lo de «Batería baja» (la de dos tipos sigue siendo suya)
    expect(shown()).toBe(2);
    expect(checked()).toBe(2);
    expect(filters()[0]!.hasAttribute('data-gv-on')).toBe(false);
    feature.setEnabled(false);
    expect(shown()).toBe(5);
  });

  test('con Alt el filtro es el de Gavriel', () => {
    const feature = createSelectByType(doc);
    feature.setEnabled(true);
    filters()[0]!.dispatchEvent(new MouseEvent('click', { bubbles: true, altKey: true }));
    expect(nativeFilterClicks).toBe(1);
    expect(checked()).toBe(0);
    expect(shown()).toBe(5);
    feature.setEnabled(false);
  });

  test('«Quitar selección» solo aparece mientras hay tipos elegidos y deja todo como estaba', () => {
    const feature = createSelectByType(doc);
    feature.setEnabled(true);
    feature.refresh();
    expect(selectAll()).toBeNull();
    filters()[2]!.click();
    const btn = selectAll()!;
    expect(btn.parentElement?.className).toBe('monitoring-panel-toolbar-filters');
    expect(btn.textContent).toBe('Quitar selección');
    expect(shown()).toBe(1);
    expect(checked()).toBe(1);
    btn.click();
    expect(checked()).toBe(0);
    expect(shown()).toBe(5);
    expect(selectAll()).toBeNull();
    filters()[2]!.click();
    filters()[2]!.click(); // sacar el único tipo elegido también la hace desaparecer
    expect(selectAll()).toBeNull();
    feature.setEnabled(false);
    expect(doc.querySelector('[data-gv-on]')).toBeNull();
  });


  test('sin tarjetas no hay botón', () => {
    mount([]);
    const feature = createSelectByType(doc);
    feature.setEnabled(true);
    feature.refresh();
    expect(selectAll()).toBeNull();
    feature.setEnabled(false);
  });
});
