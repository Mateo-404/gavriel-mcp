import { afterEach, describe, expect, test } from 'bun:test';
import { LEADER_CLASS, LEADER_MENU_MS, createLeader } from '../../src/content/leader';
import type { KeyCommand } from '../../src/shared/key-map';
import type { LeaderScope } from '../../src/shared/leader';

const press = (code: string, key: string, mods: KeyboardEventInit = {}): KeyboardEvent =>
  new KeyboardEvent('keydown', { code, key, bubbles: true, cancelable: true, ...mods });

function setup(scope: LeaderScope | null = 'cuenta', blocked = false) {
  const ran: KeyCommand[] = [];
  const toasts: string[] = [];
  const leader = createLeader({ scope: () => scope, blocked: () => blocked, run: (c) => ran.push(c), toast: (t) => toasts.push(t) });
  return { leader, ran, toasts };
}
const menu = (): Element | null => document.querySelector(`.${LEADER_CLASS}`);

afterEach(() => {
  document.body.innerHTML = '';
  (document.activeElement as HTMLElement | null)?.blur?.();
});

describe('tecla líder en la página', () => {
  test('Espacio + N en la cuenta copia el nombre; rápido, sin menú', () => {
    const { leader, ran } = setup();
    const space = press('Space', ' ');
    expect(leader.onKey(space)).toBe(true);
    expect(space.defaultPrevented).toBe(true); // no desplaza la página
    expect(leader.onKey(press('KeyN', 'n'))).toBe(true);
    expect(ran).toEqual([{ kind: 'copyLastContact' }]);
    expect(leader.active()).toBe(false);
    expect(menu()).toBeNull();
  });

  test('si dudás, aparece el menú con las opciones; Esc cancela sin hacer nada', async () => {
    const { leader, ran } = setup();
    leader.onKey(press('Space', ' '));
    await new Promise((r) => setTimeout(r, LEADER_MENU_MS + 60));
    expect(menu()?.textContent).toContain('Copiar el nombre del último llamado');
    expect(menu()?.textContent).toContain('Rueda de cierre');
    leader.onKey(press('Escape', 'Escape'));
    expect(menu()).toBeNull();
    expect(ran).toEqual([]);
  });

  test('en el panel: Espacio F 3 activa el filtro 3, con el menú del grupo a la vista', () => {
    const { leader, ran } = setup('panel');
    leader.onKey(press('Space', ' '));
    leader.onKey(press('KeyF', 'f'));
    expect(menu()?.textContent).toContain('filtro N');
    leader.onKey(press('Digit3', '3'));
    expect(ran).toEqual([{ kind: 'filter', position: 3, letter: false }]);
    expect(menu()).toBeNull();
  });

  test('una tecla que no está en el menú cancela y avisa, sin ejecutar nada', () => {
    const { leader, ran, toasts } = setup();
    leader.onKey(press('Space', ' '));
    leader.onKey(press('KeyZ', 'z'));
    expect(ran).toEqual([]);
    expect(toasts[0]).toContain('no hace nada');
    expect(leader.active()).toBe(false);
  });

  test('con el foco en un botón o en la tarjeta marcada del panel (role=button) Espacio sí es la tecla líder', () => {
    document.body.innerHTML = '<button id="b">Llamar</button><div id="c" role="button" tabindex="0">tarjeta</div>';
    for (const id of ['b', 'c']) {
      const { leader, ran } = setup();
      (document.getElementById(id) as HTMLElement).focus();
      const space = press('Space', ' ');
      expect(leader.onKey(space)).toBe(true);
      expect(space.defaultPrevented).toBe(true); // no vuelve a apretar el botón ni arrastra la tarjeta
      leader.onKey(press('Digit2', '2'));
      expect(ran).toEqual([{ kind: 'altDigit', position: 2 }]);
    }
  });

  test('no roba Espacio: escribiendo, en una casilla, con modificadores, con un diálogo o fuera de cuenta y panel', () => {
    document.body.innerHTML = '<input id="i"><div id="b" role="checkbox" tabindex="0">x</div>';
    const { leader } = setup();
    (document.getElementById('i') as HTMLInputElement).focus();
    expect(leader.onKey(press('Space', ' '))).toBe(false);
    (document.getElementById('b') as HTMLElement).focus();
    expect(leader.onKey(press('Space', ' '))).toBe(false);
    (document.getElementById('b') as HTMLElement).blur();
    expect(leader.onKey(press('Space', ' ', { ctrlKey: true }))).toBe(false); // Ctrl+Espacio es la música
    expect(leader.onKey(press('Space', ' ', { shiftKey: true }))).toBe(false);
    expect(setup('cuenta', true).leader.onKey(press('Space', ' '))).toBe(false);
    expect(setup(null).leader.onKey(press('Space', ' '))).toBe(false);
  });

  test('dentro de la secuencia ninguna tecla llega a la página (ni Shift suelto la corta)', () => {
    const { leader, ran } = setup();
    leader.onKey(press('Space', ' '));
    expect(leader.onKey(press('ShiftLeft', 'Shift', { shiftKey: true }))).toBe(true);
    expect(leader.active()).toBe(true);
    const w = press('KeyW', 'w');
    leader.onKey(w);
    expect(w.defaultPrevented).toBe(true);
    expect(ran).toEqual([{ kind: 'whatsapp' }]);
  });
});
