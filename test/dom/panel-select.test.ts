import { describe, expect, test } from 'bun:test';
import { installPanelSelect } from '../../src/content/panel-select';
import type { EventCard } from '../../src/content/events-nav';

/** Un panel de mentira que imita a Gavriel: Ctrl+clic alterna la tarjeta, cualquier otro clic «abre la cuenta». */
function panel(n: number) {
  const doc = document.implementation.createHTMLDocument('panel');
  const opened: string[] = [];
  const cards: EventCard[] = [];
  for (let i = 0; i < n; i++) {
    const el = doc.createElement('div');
    el.className = 'monitoring-panel-event-card';
    el.textContent = `c${i}`;
    el.addEventListener('click', (e) => {
      if (e.ctrlKey || e.metaKey) el.classList.toggle('monitoring-panel-event-card-selected');
      else opened.push(`c${i}`);
    });
    doc.body.append(el);
    cards.push({ el, pos: { col: 0, row: i }, key: `c${i}` });
  }
  const toasts: string[] = [];
  const off = installPanelSelect({ enabled: () => true, cards: () => cards, focusedKey: () => null, toast: (m) => void toasts.push(m), doc });
  const click = (i: number, mods: { ctrl?: boolean; shift?: boolean } = {}) =>
    cards[i]!.el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: !!mods.ctrl, shiftKey: !!mods.shift, button: 0 }));
  const selected = () => cards.filter((c) => c.el.classList.contains('monitoring-panel-event-card-selected')).map((c) => c.key);
  return { click, selected, opened, toasts, off };
}

describe('selección por rango en el panel', () => {
  test('Ctrl+clic y después Shift+clic: selecciona el rango sin abrir ninguna cuenta', () => {
    const p = panel(6);
    p.click(1, { ctrl: true });
    p.click(4, { shift: true });
    expect(p.selected()).toEqual(['c1', 'c2', 'c3', 'c4']);
    expect(p.opened).toEqual([]);
  });

  test('Ctrl+Shift+clic suma otro rango salteando las del medio', () => {
    const p = panel(8);
    p.click(0, { ctrl: true });
    p.click(1, { shift: true });
    p.click(4, { ctrl: true }); // deselecciona nada: suma la 4 y mueve el ancla
    p.click(6, { ctrl: true, shift: true });
    expect(p.selected()).toEqual(['c0', 'c1', 'c4', 'c5', 'c6']);
    expect(p.opened).toEqual([]);
  });

  test('un clic común sigue abriendo la cuenta (no se toca)', () => {
    const p = panel(3);
    p.click(2);
    expect(p.opened).toEqual(['c2']);
  });

  test('tope de 20 con aviso', () => {
    const p = panel(30);
    p.click(0, { ctrl: true });
    p.click(29, { shift: true });
    expect(p.selected()).toHaveLength(20);
    expect(p.toasts[0]).toContain('20');
  });
});
