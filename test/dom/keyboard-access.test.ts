import { afterEach, describe, expect, test } from 'bun:test';
import { activate, createKeyboardAccess, pointerOnly } from '../../src/content/keyboard-access';

const key = (k: string, extra: KeyboardEventInit = {}): KeyboardEvent => new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...extra });

/** happy-dom no calcula cajas: cada elemento recibe una de 40×20. */
function boxes(): void {
  for (const el of document.body.querySelectorAll<HTMLElement>('*')) {
    el.getBoundingClientRect = () => ({ left: 10, top: 100, right: 50, bottom: 120, width: 40, height: 20, x: 10, y: 100, toJSON: () => ({}) }) as DOMRect;
  }
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('todo con el teclado', () => {
  test('encuentra los divs con cursor de mano (el de más arriba), sin lo que ya es interactivo ni lo nuestro', () => {
    document.body.innerHTML = `
      <button id="b">Guardar</button>
      <div id="card" style="cursor:pointer"><span id="inner" style="cursor:pointer">Tarjeta</span></div>
      <div id="plain">texto</div>
      <div data-gv-hint><div id="own" style="cursor:pointer">Nuestro</div></div>`;
    boxes();
    expect(pointerOnly(document).map((el) => el.id)).toEqual(['card']);
  });

  test('Tab vuelve enfocable un div cliqueable y Enter o Espacio lo activan', () => {
    document.body.innerHTML = `<div id="card" style="cursor:pointer">Tarjeta</div>`;
    boxes();
    let clicks = 0;
    const card = document.getElementById('card')!;
    card.addEventListener('click', () => clicks++);
    const kb = createKeyboardAccess();
    expect(kb.onKey(key('Tab'))).toBe(false); // el navegador sigue moviendo el foco
    expect(card.tabIndex).toBe(0);
    expect(card.getAttribute('role')).toBe('button');
    expect(kb.onKey(Object.defineProperty(key('Enter'), 'target', { value: card }))).toBe(true);
    expect(kb.onKey(Object.defineProperty(key(' '), 'target', { value: card }))).toBe(true);
    expect(clicks).toBe(2);
  });

  test('activate: secuencia completa del mouse (los menús que abren con pointerdown); los campos se enfocan', () => {
    document.body.innerHTML = `<button id="menu">Menú</button><input id="campo">`;
    const seen: string[] = [];
    const menu = document.getElementById('menu')!;
    for (const t of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) menu.addEventListener(t, () => seen.push(t));
    activate(menu);
    expect(seen).toEqual(['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']);
    const campo = document.getElementById('campo') as HTMLInputElement;
    let clicked = false;
    campo.addEventListener('click', () => (clicked = true));
    activate(campo);
    expect(document.activeElement).toBe(campo);
    expect(clicked).toBe(false);
  });

  test('F ya no hace nada (el modo pistas se quitó)', async () => {
    const { classifyKey } = await import('../../src/shared/key-map');
    expect(classifyKey({ key: 'f', code: 'KeyF', altKey: false, ctrlKey: false, shiftKey: false, metaKey: false, isComposing: false, altGraph: false })).toBeNull();
  });
});

test('teclas fijas: P teléfono; A, S, D prioridades; M silencia (solo y con Alt)', async () => {
  const { classifyKey } = await import('../../src/shared/key-map');
  const k = (code: string, extra = {}) => classifyKey({ key: code.slice(3).toLowerCase(), code, altKey: false, ctrlKey: false, shiftKey: false, metaKey: false, isComposing: false, altGraph: false, ...extra });
  expect(k('KeyP')).toEqual({ kind: 'softphone' });
  expect(k('KeyA')).toEqual({ kind: 'prioHigh' });
  expect(k('KeyS')).toEqual({ kind: 'prioMedium' });
  expect(k('KeyD')).toEqual({ kind: 'prioLow' });
  expect(k('KeyM')).toEqual({ kind: 'mute', bare: true });
  expect(k('KeyM', { altKey: true })).toEqual({ kind: 'mute' }); // Alt+M sigue siendo silenciar
});
