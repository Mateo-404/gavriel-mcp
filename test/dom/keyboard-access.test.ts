import { afterEach, describe, expect, test } from 'bun:test';
import { hintLabels, matchHint } from '../../src/shared/hints';
import { clickables, createKeyboardAccess } from '../../src/content/keyboard-access';

const key = (k: string, extra: KeyboardEventInit = {}): KeyboardEvent => new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...extra });

/** happy-dom no calcula cajas: cada elemento recibe una de 40×20 en su lugar. */
function boxes(): void {
  let y = 100; // debajo de la franja superior de Gavriel
  for (const el of document.body.querySelectorAll<HTMLElement>('*')) {
    const top = (y += 30);
    el.getBoundingClientRect = () => ({ left: 10, top, right: 50, bottom: top + 20, width: 40, height: 20, x: 10, y: top, toJSON: () => ({}) }) as DOMRect;
  }
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('etiquetas del modo pistas', () => {
  test('mismo largo, distintas y ninguna es comienzo de otra', () => {
    expect(hintLabels(3)).toEqual(['a', 's', 'd']);
    const many = hintLabels(40);
    expect(new Set(many).size).toBe(40);
    expect(many.every((l) => l.length === 2)).toBe(true);
    expect(hintLabels(0)).toEqual([]);
  });

  test('tecleando: se achica, se elige o no coincide', () => {
    const labels = ['aa', 'as', 'sa'];
    expect(matchHint(labels, 'a')).toEqual({ kind: 'narrow', keep: [0, 1] });
    expect(matchHint(labels, 'AS')).toEqual({ kind: 'pick', index: 1 });
    expect(matchHint(labels, 'z')).toEqual({ kind: 'none' });
  });
});

describe('todo con el teclado', () => {
  test('encuentra botones, enlaces, campos y divs con cursor de mano (el de más arriba), sin lo oculto ni lo nuestro', () => {
    document.body.innerHTML = `
      <button id="b">Guardar</button>
      <a id="a" href="/x">Ir</a>
      <input id="i">
      <div id="card" style="cursor:pointer"><span id="inner" style="cursor:pointer">Tarjeta</span></div>
      <div id="plain">texto</div>
      <button id="off" disabled>No</button>
      <div style="visibility:hidden"><button id="hidden">Oculto</button></div>
      <div data-gv-hint><button id="own">Nuestro</button></div>`;
    boxes();
    const ids = clickables(document, true).map((el) => el.id);
    expect(ids).toEqual(expect.arrayContaining(['b', 'a', 'i', 'card']));
    for (const no of ['inner', 'plain', 'off', 'hidden', 'own']) expect(ids).not.toContain(no);
  });

  test('F muestra etiquetas; tecleando una se cliquea con la secuencia completa del mouse; Esc sale', () => {
    document.body.innerHTML = `<button id="b1">Uno</button><div id="card" style="cursor:pointer">Tarjeta</div>`;
    boxes();
    const seen: string[] = [];
    const card = document.getElementById('card')!;
    for (const t of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) card.addEventListener(t, () => seen.push(t));
    const kb = createKeyboardAccess({ toast: () => {} });
    expect(kb.openHints()).toBe(true);
    const tags = [...document.querySelectorAll('.gv-hint')].map((t) => t.textContent);
    expect(tags).toEqual(['a', 's']);
    const ev = key('s');
    expect(kb.onKey(ev)).toBe(true);
    expect(ev.defaultPrevented).toBe(true); // la letra no llega a Gavriel
    expect(seen).toEqual(['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']);
    expect(kb.active()).toBe(false);

    kb.openHints();
    kb.onKey(key('Escape'));
    expect(document.querySelector('.gv-hints')).toBeNull();
  });

  test('una pista sobre un campo lo enfoca (no lo cliquea)', () => {
    document.body.innerHTML = `<input id="q">`;
    boxes();
    const kb = createKeyboardAccess({ toast: () => {} });
    kb.openHints();
    kb.onKey(key('a'));
    expect(document.activeElement?.id).toBe('q');
  });

  test('Tab vuelve enfocable un div cliqueable y Enter o Espacio lo activan', () => {
    document.body.innerHTML = `<div id="card" style="cursor:pointer">Tarjeta</div>`;
    boxes();
    let clicks = 0;
    const card = document.getElementById('card')!;
    card.addEventListener('click', () => clicks++);
    const kb = createKeyboardAccess({ toast: () => {} });
    expect(kb.onKey(key('Tab'))).toBe(false); // el navegador sigue moviendo el foco
    expect(card.tabIndex).toBe(0);
    expect(card.getAttribute('role')).toBe('button');
    card.focus();
    expect(kb.onKey(Object.defineProperty(key('Enter'), 'target', { value: card }))).toBe(true);
    expect(kb.onKey(Object.defineProperty(key(' '), 'target', { value: card }))).toBe(true);
    expect(clicks).toBe(2);
  });

  test('sin nada a la vista avisa y no abre', () => {
    const toasts: string[] = [];
    const kb = createKeyboardAccess({ toast: (m) => toasts.push(m) });
    expect(kb.openHints()).toBe(false);
    expect(toasts[0]).toContain('No hay nada');
  });
});

test('dos etiquetas en el mismo lugar: la segunda se corre a la derecha', async () => {
  const { placeHint } = await import('../../src/content/keyboard-access');
  const placed: [number, number][] = [];
  expect(placeHint(placed, 100, 50)).toEqual([100, 50]);
  expect(placeHint(placed, 102, 60)).toEqual([126, 60]); // 10 px más abajo igual pisaba
  expect(placeHint(placed, 100, 90)).toEqual([100, 90]); // lejos: queda en su lugar
});

test('solo lo útil: una etiqueta por tarjeta, sin menú lateral ni iconos sin nombre; los campos siempre', async () => {
  const { usefulHints } = await import('../../src/content/keyboard-access');
  document.body.innerHTML = `
    <nav><a id="menu" href="/x">Cuentas</a><div role="tab" id="tab">Contactos</div></nav>
    <div id="card" role="button">Cuenta<button id="badge">ARM</button><input id="campo"></div>
    <button id="icon"></button>
    <button id="ok" aria-label="Guardar"></button>`;
  boxes(); // todos por debajo de la franja superior
  const all = ['menu', 'tab', 'card', 'badge', 'campo', 'icon', 'ok'].map((id) => document.getElementById(id)!);
  expect(usefulHints(all).map((el) => el.id)).toEqual(['tab', 'card', 'campo', 'ok']);
});
