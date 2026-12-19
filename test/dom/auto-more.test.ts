import { afterEach, describe, expect, test } from 'bun:test';
import { createAutoMore, MIN_GAP_MS, type AutoMore } from '../../src/content/auto-more';
import { ATTR } from '../../src/shared/html-attrs';

let auto: AutoMore | null = null;
afterEach(() => {
  auto?.stop();
  auto = null;
  document.body.innerHTML = '';
});

/** Observador falso: guarda el aviso para dispararlo a mano (cerca / lejos de la pantalla). */
function setup(path = '/monitoring-panel/account-analysis?accountId=acc1') {
  history.replaceState(null, '', path);
  document.body.innerHTML = `<main><div class="account-analysis-event-list"></div><div class="flex flex-col items-center gap-2 p-2"><button>Cargar más eventos</button></div></main>`;
  const button = document.querySelector('button')!;
  let clicks = 0;
  button.addEventListener('click', () => clicks++);
  let notify: ((near: boolean) => void) | null = null;
  let clock = 10_000;
  auto = createAutoMore({ now: () => clock, observe: (_el, fn) => ((notify = fn), () => (notify = null)) });
  auto.scan();
  return { button, clicks: () => clicks, near: (v: boolean) => notify?.(v), tick: (ms: number) => (clock += ms), observed: () => notify !== null };
}

describe('«Cargar más eventos» automático', () => {
  test('el botón queda oculto y su lugar muestra el indicador', () => {
    const { button } = setup();
    expect(button.parentElement!.hasAttribute(ATTR.autoMore)).toBe(true);
  });

  test('aprieta solo cuando el final de la lista se acerca, con freno entre clics', () => {
    const t = setup();
    expect(t.clicks()).toBe(0); // lejos: no pide nada
    t.near(true);
    expect(t.clicks()).toBe(1);
    auto!.scan(); // la página agregó eventos y sigue cerca, pero no pasó el freno
    expect(t.clicks()).toBe(1);
    t.tick(MIN_GAP_MS);
    auto!.scan();
    expect(t.clicks()).toBe(2);
    t.near(false); // el operador subió: no se sigue cargando
    t.tick(MIN_GAP_MS);
    auto!.scan();
    expect(t.clicks()).toBe(2);
  });

  test('con el botón deshabilitado (Gavriel está cargando) no aprieta', () => {
    const t = setup();
    t.button.disabled = true;
    t.near(true);
    expect(t.clicks()).toBe(0);
  });

  test('sin más eventos el botón desaparece y se va el indicador', () => {
    const t = setup();
    const host = t.button.parentElement!;
    t.button.remove();
    auto!.scan();
    expect(host.hasAttribute(ATTR.autoMore)).toBe(false);
    expect(t.observed()).toBe(false);
  });

  test('fuera de la pantalla de una cuenta no toca nada', () => {
    const t = setup('/monitoring-panel');
    expect(t.button.parentElement!.hasAttribute(ATTR.autoMore)).toBe(false);
    t.near(true);
    expect(t.clicks()).toBe(0);
  });
});
