import { afterEach, describe, expect, test } from 'bun:test';
import { createCallRound, type RoundContact } from '../../src/content/call-round';

let calling = false;
let n = 0;
let account: string | null = 'acc0';
let repaints = 0;
const round = createCallRound({ isCalling: () => calling, accountId: () => account, repaint: () => void repaints++, storage: null });

function mount(names: string[]): { contacts: RoundContact[]; heading: HTMLElement } {
  document.body.innerHTML = '<section><p id="h">Contactos de emergencia</p></section>';
  const section = document.querySelector('section')!;
  const contacts = names.map((name) => {
    const card = document.createElement('div');
    const button = document.createElement('button');
    button.setAttribute('aria-label', 'Llamar');
    card.append(button);
    section.append(card);
    return { name, button, card };
  });
  return { contacts, heading: document.getElementById('h')! };
}

const states = (contacts: RoundContact[]): string[] => contacts.map((c) => c.card.getAttribute('data-gv-round') ?? 'sin');
const label = (): string => document.querySelector('.gv-round-text')?.textContent ?? '';

afterEach(() => {
  round.forget(true);
  round.setEnabled(false);
  round.setEnabled(true);
  calling = false;
  account = `acc${++n}`;
  repaints = 0;
  document.body.innerHTML = '';
});

describe('ronda de llamadas (DOM)', () => {
  test('al entrar: todos tildados, sin color y la barra marca la ronda 1', () => {
    const { contacts, heading } = mount(['Paula', 'Guillermo', 'Maria']);
    round.paint(contacts, heading);
    expect(states(contacts)).toEqual(['', '', '']);
    expect(contacts.every((c) => c.card.querySelector<HTMLInputElement>('.gv-round-check')!.checked)).toBe(true);
    expect(label()).toBe('Ronda 1 de 2 · 0/3 llamados');
    expect(heading.nextElementSibling!.className).toBe('gv-round-bar');
  });

  test('la ronda avanza en orden, pinta verde al que llama y amarillo al ya llamado', () => {
    const { contacts, heading } = mount(['Paula', 'Guillermo', 'Maria']);
    round.paint(contacts, heading);
    const first = round.peek(contacts);
    expect(first).toEqual({ position: 1, round: 1 });
    round.commit(1, 1);
    calling = true;
    round.paint(contacts, heading);
    expect(states(contacts)).toEqual(['calling', '', '']);
    calling = false; // cortó
    round.paint(contacts, heading);
    expect(states(contacts)).toEqual(['once', '', '']);
    expect(label()).toBe('Ronda 1 de 2 · 1/3 llamados');
    expect(round.peek(contacts)).toEqual({ position: 2, round: 1 });
  });

  test('segunda ronda: rojo a los que ya se llamaron dos veces, y al terminar avisa', () => {
    const { contacts, heading } = mount(['A', 'B']);
    round.paint(contacts, heading);
    for (let i = 0; i < 4; i++) {
      const pick = round.peek(contacts);
      if ('message' in pick) throw new Error(pick.message);
      round.commit(pick.position, pick.round);
      calling = true;
      round.paint(contacts, heading);
      calling = false;
      round.paint(contacts, heading);
    }
    expect(states(contacts)).toEqual(['twice', 'twice']);
    const done = round.peek(contacts);
    expect('message' in done && done.message).toContain('Ronda terminada');
    expect(label()).toBe('Ronda 2 de 2 terminada');
  });

  test('destildar saca al contacto de la ronda y lo atenúa', () => {
    const { contacts, heading } = mount(['A', 'B', 'C']);
    round.paint(contacts, heading);
    const check = contacts[1]!.card.querySelector<HTMLInputElement>('.gv-round-check')!;
    check.checked = false;
    check.dispatchEvent(new Event('change'));
    expect(repaints).toBeGreaterThan(0);
    round.paint(contacts, heading);
    expect(states(contacts)).toEqual(['', 'off', '']);
    round.commit(1, 1);
    expect(round.peek(contacts)).toEqual({ position: 3, round: 1 }); // salta al destildado
  });

  test('la casilla del tilde va sola (sin texto) y Shift+clic aplica lo mismo desde el último tocado', () => {
    const { contacts, heading } = mount(['A', 'B', 'C', 'D', 'E']);
    round.paint(contacts, heading);
    const check = (i: number) => contacts[i]!.card.querySelector<HTMLInputElement>('.gv-round-check')!;
    expect(contacts[0]!.card.querySelector('.gv-round-pick')).toBeNull(); // la tarjeta no suma ningún rótulo
    expect(contacts.every((c) => c.card.textContent?.trim() === '')).toBe(true);
    // clic normal en B
    check(1).click();
    round.paint(contacts, heading);
    expect(states(contacts)).toEqual(['', 'off', '', '', '']);
    expect(check(1).checked).toBe(false);
    // Shift+clic en D: B, C y D quedan fuera
    check(3).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, shiftKey: true }));
    round.paint(contacts, heading);
    expect(states(contacts)).toEqual(['', 'off', 'off', 'off', '']);
    // Shift+clic hacia atrás desde D hasta A para volver a incluir
    check(0).click(); // A sale
    check(3).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, shiftKey: true })); // D entra: A..D entran
    round.paint(contacts, heading);
    expect(states(contacts)).toEqual(['', '', '', '', '']);
  });

  test('«Reiniciar ronda» vuelve a tildar todo y a la ronda 1', () => {
    const { contacts, heading } = mount(['A', 'B']);
    round.paint(contacts, heading);
    round.commit(1, 1);
    round.paint(contacts, heading);
    document.querySelector<HTMLButtonElement>('.gv-round-reset')!.click();
    round.paint(contacts, heading);
    expect(states(contacts)).toEqual(['', '']);
    expect(label()).toBe('Ronda 1 de 2 · 0/2 llamados');
  });

  test('al terminar la intervención la ronda de la cuenta vuelve a cero, y las otras cuentas no se tocan', () => {
    const { contacts, heading } = mount(['A', 'B']);
    round.paint(contacts, heading);
    round.commit(1, 1);
    round.paint(contacts, heading);
    expect(label()).toBe('Ronda 1 de 2 · 1/2 llamados');
    const mine = account;
    account = 'otra-cuenta';
    round.commit(1, 1);
    round.forget();
    round.paint(contacts, heading);
    expect(label()).toBe('Ronda 1 de 2 · 0/2 llamados');
    account = mine;
    round.paint(contacts, heading);
    expect(label()).toBe('Ronda 1 de 2 · 1/2 llamados');
    round.forget();
    round.paint(contacts, heading);
    expect(label()).toBe('Ronda 1 de 2 · 0/2 llamados');
    expect(states(contacts)).toEqual(['', '']);
  });

  test('olvida la cuenta que se le indica aunque ya se haya salido de ella, y sin cuenta no borra nada', () => {
    const { contacts, heading } = mount(['A', 'B']);
    round.paint(contacts, heading);
    round.commit(1, 1);
    const mine = account;
    account = null; // ya volvió al panel
    round.forget();
    account = mine;
    round.paint(contacts, heading);
    expect(label()).toBe('Ronda 1 de 2 · 1/2 llamados');
    round.forget(false, mine);
    round.paint(contacts, heading);
    expect(label()).toBe('Ronda 1 de 2 · 0/2 llamados');
  });

  test('en un cierre masivo se olvidan todas las cuentas', () => {
    const { contacts, heading } = mount(['A']);
    round.paint(contacts, heading);
    round.commit(1, 1);
    const mine = account;
    account = 'x1';
    round.commit(1, 1);
    round.forget(true);
    account = mine;
    round.paint(contacts, heading);
    expect(label()).toBe('Ronda 1 de 2 · 0/1 llamados');
  });

  test('el estado es por cuenta: otra cuenta empieza de cero y al volver se conserva', () => {
    const { contacts, heading } = mount(['A', 'B']);
    round.paint(contacts, heading);
    round.commit(1, 1);
    const mine = account;
    account = 'otra';
    round.paint(contacts, heading);
    expect(label()).toBe('Ronda 1 de 2 · 0/2 llamados');
    account = mine;
    round.paint(contacts, heading);
    expect(label()).toBe('Ronda 1 de 2 · 1/2 llamados');
  });

  test('el verde de «llamando» es de la cuenta de la ronda: en otra cuenta no se pinta', () => {
    const { contacts, heading } = mount(['A', 'B']);
    round.paint(contacts, heading);
    round.commit(1, 1);
    calling = true;
    const mine = account;
    account = 'otra';
    const other = mount(['X', 'Y']);
    round.paint(other.contacts, other.heading);
    expect(states(other.contacts)).toEqual(['', '']);
    account = mine;
    const back = mount(['A', 'B']);
    round.paint(back.contacts, back.heading);
    expect(states(back.contacts)).toEqual(['calling', '']);
  });

  test('llamar a mano a un pendiente cuenta como Alt+Enter; a uno ya llamado o con otro nombre, no', () => {
    const { contacts, heading } = mount(['A', 'B', 'C']);
    round.paint(contacts, heading);
    expect(round.commitManual(2, 'B')).toBe(true);
    calling = true;
    round.paint(contacts, heading);
    expect(states(contacts)).toEqual(['', 'calling', '']);
    calling = false;
    round.paint(contacts, heading);
    expect(label()).toBe('Ronda 1 de 2 · 1/3 llamados');
    expect(round.commitManual(2, 'B')).toBe(false); // ya llamado en esta ronda
    expect(round.commitManual(3, 'Otro')).toBe(false); // la fila no coincide
    expect(round.peek(contacts)).toEqual({ position: 1, round: 1 });
  });

  test('la ronda en curso se recuerda para volver; la «×» la oculta solo hasta volver a la cuenta; cerrar la olvida', () => {
    const { contacts, heading } = mount(['A', 'B']);
    round.paint(contacts, heading);
    expect(round.active()).toBeNull();
    round.commit(1, 1);
    const mine = account!;
    account = 'panel';
    expect(round.active()).toMatchObject({ id: mine, label: 'Ronda 1 de 2 · 1/2 llamados', round: 1, done: 1, total: 2, calling: true });
    round.dismiss();
    expect(round.active()).toBeNull();
    account = 'otra';
    expect(round.active()).toBeNull(); // sigue oculto mientras no vuelvas
    account = mine;
    round.active(); // volviste
    account = 'panel';
    expect(round.active()?.id).toBe(mine); // al salir otra vez, reaparece
    account = mine;
    round.forget(false, mine);
    account = 'panel';
    expect(round.active()).toBeNull();
  });

  test('una recarga de la página no pierde la ronda (se guarda en la pestaña), y cerrarla la borra', () => {
    const saved = new Map<string, string>();
    const storage = { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => void saved.set(k, v), removeItem: (k: string) => void saved.delete(k) };
    const deps = { isCalling: () => false, accountId: () => account, repaint: () => {}, storage, accountName: () => 'ACASTELLO GUIDO' };
    const before = createCallRound(deps);
    const { contacts, heading } = mount(['A', 'B', 'C']);
    before.paint(contacts, heading);
    before.commit(1, 1);
    const mine = account!;
    account = 'panel';
    const after = createCallRound({ ...deps, accountName: () => undefined }); // la página se recargó
    expect(after.active()).toMatchObject({ id: mine, name: 'ACASTELLO GUIDO', done: 1, total: 3 });
    account = mine;
    after.forget(false, mine);
    account = 'panel';
    expect(createCallRound(deps).active()).toBeNull();
    expect(saved.size).toBe(0);
  });

  test('un contacto sin teléfono (botón deshabilitado) se salta', () => {
    const { contacts, heading } = mount(['A', 'Sin tel', 'C']);
    contacts[1]!.button.disabled = true;
    round.paint(contacts, heading);
    round.commit(1, 1);
    expect(round.peek(contacts)).toEqual({ position: 3, round: 1 });
  });

  test('si el softphone nunca confirma la llamada, el verde se va solo (no queda pegado)', async () => {
    const { contacts, heading } = mount(['A']);
    round.paint(contacts, heading);
    round.commit(1, 1);
    const realNow = Date.now;
    Date.now = () => realNow() + 7000;
    try {
      round.paint(contacts, heading);
    } finally {
      Date.now = realNow;
    }
    expect(states(contacts)).toEqual(['once']);
  });

  test('desactivada no dibuja nada y deja la página como estaba', () => {
    const { contacts, heading } = mount(['A']);
    round.paint(contacts, heading);
    round.setEnabled(false);
    expect(document.querySelector('.gv-round-bar')).toBeNull();
    expect(document.querySelector('.gv-round-check')).toBeNull();
    expect(contacts[0]!.card.hasAttribute('data-gv-round')).toBe(false);
    round.paint(contacts, heading);
    expect(document.querySelector('.gv-round-bar')).toBeNull();
  });

  test('sin cuenta abierta o sin lista de contactos pide abrir la pestaña', () => {
    const { contacts } = mount(['A']);
    account = null;
    const none = round.peek(contacts);
    expect('message' in none && none.message).toContain('cuenta');
    account = 'acc9';
    const empty = round.peek([]);
    expect('message' in empty && empty.message).toContain('Contactos');
  });

  test('no toca el DOM si nada cambió (sin re-escrituras en cada observación)', () => {
    const { contacts, heading } = mount(['A', 'B']);
    round.paint(contacts, heading);
    const records: MutationRecord[] = [];
    const observer = new MutationObserver((r) => records.push(...r));
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
    round.paint(contacts, heading);
    round.paint(contacts, heading);
    return Promise.resolve().then(() => {
      observer.disconnect();
      expect(records.length).toBe(0);
    });
  });
});

describe('casilla de la ronda: ubicación', () => {
  test('con la tarjeta de Gavriel va al final del grupo de botones de la derecha', () => {
    document.body.innerHTML = '<section><p id="h">Contactos de emergencia</p></section>';
    const section = document.querySelector('section')!;
    const card = document.createElement('div');
    card.innerHTML = '<div class="row" style="display:flex"><span class="ico"><svg></svg></span><div class="info">Ana</div><div class="actions" style="display:flex"><span>1</span><button aria-label="Llamar"></button><a href="#">wa</a></div></div>';
    section.append(card);
    round.paint([{ name: 'Ana', button: card.querySelector('button')!, card }], document.getElementById('h')!);
    const actions = card.querySelector('.actions')!;
    expect(actions.lastElementChild?.className).toBe('gv-round-check');
    expect(card.querySelector('.row')!.firstElementChild?.className).toBe('ico'); // la izquierda queda como en Gavriel
  });
});
