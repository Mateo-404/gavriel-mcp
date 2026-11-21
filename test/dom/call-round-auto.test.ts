import { afterEach, describe, expect, test } from 'bun:test';
import { createCallRound } from '../../src/content/call-round';

type Mode = 'off' | 'test' | 'live';
let mode: Mode = 'off';
let toggles = 0;

function setup(withAuto = true) {
  document.body.innerHTML = '<section><p id="h">Contactos de emergencia</p></section>';
  const section = document.querySelector('section')!;
  const card = document.createElement('div');
  const button = document.createElement('button');
  button.setAttribute('aria-label', 'Llamar');
  card.append(button);
  section.append(card);
  const round = createCallRound({
    isCalling: () => false,
    accountId: () => 'acc-auto',
    repaint: () => {},
    ...(withAuto ? { auto: { mode: () => mode, toggle: () => void toggles++ } } : {}),
  });
  const paint = (): void => round.paint([{ name: 'Paula', button, card }], document.getElementById('h')!);
  paint();
  return { paint };
}

const btn = (): HTMLButtonElement | null => document.querySelector('.gv-round-auto');

afterEach(() => {
  mode = 'off';
  toggles = 0;
  document.body.innerHTML = '';
});

describe('botón Automático / Manual de la barra de la ronda', () => {
  test('está al lado de «Reiniciar ronda» (antes de él), arranca en Manual y al tocarlo pide cambiar de modo', () => {
    setup();
    const b = btn()!;
    expect(b.textContent).toBe('Manual');
    expect(b.nextElementSibling?.className).toBe('gv-round-reset');
    expect(b.getAttribute('aria-pressed')).toBe('false');
    b.click();
    expect(toggles).toBe(1);
  });

  test('el texto y el estado siguen al modo: Automático, Prueba y Manual', () => {
    const { paint } = setup();
    mode = 'live';
    paint();
    expect(btn()!.textContent).toBe('Automático');
    expect(btn()!.getAttribute('aria-pressed')).toBe('true');
    expect(btn()!.dataset.mode).toBe('live');
    mode = 'test';
    paint();
    expect(btn()!.textContent).toBe('Prueba');
    mode = 'off';
    paint();
    expect(btn()!.textContent).toBe('Manual');
    expect(btn()!.title).toContain('Alt+Enter');
  });

  test('sin la función automática no se dibuja el botón (la barra queda como antes)', () => {
    setup(false);
    expect(btn()).toBeNull();
    expect(document.querySelector('.gv-round-reset')).not.toBeNull();
  });
});
