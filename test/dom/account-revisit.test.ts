import { expect, test } from 'bun:test';

/**
 * Al salir de una cuenta y volver a entrar (aunque sea a la misma), se vuelve a abrir la pestaña «Contactos» y a mostrar la
 * clave. Antes, `account.ts` solo corría en la pantalla de la cuenta: en el panel nunca olvidaba la visita anterior y, al volver,
 * ya habían pasado los 15 s de la primera visita y no hacía nada.
 */
const wait = (ms = 30): Promise<void> => new Promise((r) => setTimeout(r, ms));

function mountAccount(counts: { tab: number; reveal: number }): void {
  document.body.innerHTML =
    '<div role="tablist"><button role="tab" aria-selected="false" id="t">Contactos</button></div>' +
    '<button aria-label="Ver clave" id="k"></button>';
  document.getElementById('t')!.addEventListener('mousedown', () => counts.tab++);
  document.getElementById('k')!.addEventListener('click', () => counts.reveal++);
}

test('volver a la misma cuenta después de pasar por el panel vuelve a abrir Contactos y a mostrar la clave', async () => {
  const realNow = Date.now;
  let offset = 0;
  Date.now = () => realNow() + offset;
  const counts = { tab: 0, reveal: 0 };
  try {
    history.pushState({}, '', '/monitoring-panel/account-analysis?accountId=cuenta-1');
    mountAccount(counts);
    await import('../../src/content/account');
    await wait(250);
    expect(counts).toEqual({ tab: 1, reveal: 1 }); // primera visita

    // sale al panel, y pasa más tiempo del que la extensión insiste en una visita (15 s)
    history.pushState({}, '', '/monitoring-panel');
    document.body.innerHTML = '<div id="x"></div>';
    offset += 60_000;
    document.getElementById('x')!.append(document.createElement('i')); // la página cambia: el observador corre
    await wait(250);

    // vuelve a la misma cuenta: la pantalla se dibuja de nuevo, con la clave oculta y otra pestaña
    history.pushState({}, '', '/monitoring-panel/account-analysis?accountId=cuenta-1');
    mountAccount(counts);
    await wait(250);
    expect(counts).toEqual({ tab: 2, reveal: 2 }); // segunda visita: lo vuelve a hacer
  } finally {
    Date.now = realNow;
    history.pushState({}, '', '/monitoring-panel');
    document.body.innerHTML = '';
  }
});
