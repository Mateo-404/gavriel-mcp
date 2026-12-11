import { afterEach, describe, expect, test } from 'bun:test';
import { LEADER_CLASS, LEADER_MENU_MS, createLeader } from '../../src/content/leader';
import type { KeyCommand } from '../../src/shared/key-map';

const press = (code: string, key: string, mods: KeyboardEventInit = {}): KeyboardEvent =>
  new KeyboardEvent('keydown', { code, key, bubbles: true, cancelable: true, ...mods });

function setup(blocked = false, enabled = true) {
  const ran: KeyCommand[] = [];
  const toasts: string[] = [];
  const leader = createLeader({ enabled: () => enabled, blocked: () => blocked, run: (c) => ran.push(c), toast: (t) => toasts.push(t) });
  return { leader, ran, toasts };
}
const menu = (): Element | null => document.querySelector(`.${LEADER_CLASS}`);

afterEach(() => {
  document.body.innerHTML = '';
  (document.activeElement as HTMLElement | null)?.blur?.();
});

describe('G + letra en la página', () => {
  test('G P va al panel, rápido y sin menú; la G no llega a la página', () => {
    const { leader, ran } = setup();
    const g = press('KeyG', 'g');
    expect(leader.onKey(g)).toBe(true);
    expect(g.defaultPrevented).toBe(true);
    leader.onKey(press('KeyP', 'p'));
    expect(ran).toEqual([{ kind: 'goto', path: '/monitoring-panel' }]);
    expect(leader.active()).toBe(false);
    expect(menu()).toBeNull();
  });

  test('si dudás aparece el menú; Esc cancela sin hacer nada', async () => {
    const { leader, ran } = setup();
    leader.onKey(press('KeyG', 'g'));
    await new Promise((r) => setTimeout(r, LEADER_MENU_MS + 60));
    expect(menu()?.textContent).toContain('Cuentas');
    leader.onKey(press('Escape', 'Escape'));
    expect(menu()).toBeNull();
    expect(ran).toEqual([]);
  });

  test('una letra sin pantalla avisa y no hace nada', () => {
    const { leader, ran, toasts } = setup();
    leader.onKey(press('KeyG', 'g'));
    leader.onKey(press('KeyZ', 'z'));
    expect(ran).toEqual([]);
    expect(toasts[0]).toContain('no hace nada');
  });

  test('escribiendo es una G: en un campo, con Shift, con un diálogo o apagado no empieza nada', () => {
    document.body.innerHTML = '<input id="i"><textarea id="t"></textarea><div id="e" contenteditable="true"></div>';
    const { leader } = setup();
    for (const id of ['i', 't', 'e']) {
      (document.getElementById(id) as HTMLElement).focus();
      expect(leader.onKey(press('KeyG', 'g'))).toBe(false);
    }
    (document.activeElement as HTMLElement).blur();
    expect(leader.onKey(press('KeyG', 'G', { shiftKey: true }))).toBe(false);
    expect(setup(true).leader.onKey(press('KeyG', 'g'))).toBe(false);
    expect(setup(false, false).leader.onKey(press('KeyG', 'g'))).toBe(false);
  });
});

describe('buscador para «/»', () => {
  test('encuentra el de Gavriel aunque esté dentro de un contenedor con clase gv-scope, y no los de la extensión', async () => {
    const { findSearchBox } = await import('../../src/content/page');
    document.body.innerHTML = '<div class="gv-wa"><input placeholder="Buscar mensaje"></div><div class="gv-scope monitoring-panel"><input id="s" placeholder="Buscar por cuenta o evento"></div>';
    for (const el of document.querySelectorAll<HTMLElement>('input')) Object.defineProperty(el, 'offsetParent', { get: () => document.body });
    expect(findSearchBox()?.id).toBe('s');
  });
});

describe('botón principal para Ctrl+Enter', () => {
  const rects = () => {
    for (const el of document.querySelectorAll<HTMLElement>('button')) el.getClientRects = () => [{}] as unknown as DOMRectList;
  };
  test('el único verde con texto, sin contar el teléfono flotante; con dos, ninguno', async () => {
    const { findPagePrimary } = await import('../../src/content/page');
    history.pushState(null, '', '/tickets');
    document.body.innerHTML = '<button class="bg-primary" id="n">Nuevo Ticket</button><div class="fixed"><button class="bg-primary">Teléfono</button></div><button class="bg-primary" aria-label="x"></button>';
    rects();
    expect(findPagePrimary()?.id).toBe('n');
    document.body.insertAdjacentHTML('beforeend', '<button class="bg-primary">Otro</button>');
    rects();
    expect(findPagePrimary()).toBeNull();
  });
  test('escribiendo en un buscador, el «Buscar» de al lado', async () => {
    const { findPagePrimary } = await import('../../src/content/page');
    history.pushState(null, '', '/tickets');
    document.body.innerHTML = '<div><input id="q"><button id="b">Buscar</button></div><button class="bg-primary">Nuevo</button>';
    rects();
    (document.getElementById('q') as HTMLInputElement).focus();
    expect(findPagePrimary()?.id).toBe('b');
  });
});

test('en el panel y en la cuenta no hay botón principal (Ctrl+Enter ya tiene lo suyo)', async () => {
  const { findPagePrimary } = await import('../../src/content/page');
  history.pushState(null, '', '/monitoring-panel/account-analysis?accountId=x');
  document.body.innerHTML = '<button class="bg-primary">Nuevo</button>';
  expect(findPagePrimary()).toBeNull();
  history.pushState(null, '', '/monitoring-panel');
});
