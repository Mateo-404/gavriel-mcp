import { beforeEach, describe, expect, test } from 'bun:test';
import { type ActiveRoundView, createRoundReturn, spaNavigate } from '../../src/content/round-return';

const roundOf = (over: Partial<ActiveRoundView> = {}): ActiveRoundView => ({
  id: 'A1',
  name: 'PALOMA FICTICIA',
  round: 1,
  done: 2,
  total: 4,
  finished: false,
  roundComplete: false,
  calling: false,
  ...over,
});
let active: ActiveRoundView | null = null;
let current: string | null = null;
let calling = false;
const log: string[] = [];

const ui = createRoundReturn({
  active: () => active,
  currentAccountId: () => current,
  accountName: () => undefined,
  isCalling: () => calling,
  dismiss: () => log.push('dismiss'),
  say: (m) => log.push(`say:${m}`),
  navigate: (url) => log.push(`navigate:${url}`),
});

const box = (): HTMLElement | null => document.querySelector('.gv-rr');
const shown = (): boolean => !!box() && !box()!.hidden;
const text = (sel: string): string => box()!.querySelector(sel)!.textContent ?? '';

beforeEach(() => {
  active = roundOf();
  current = null;
  calling = false;
  log.length = 0;
  document.body.innerHTML = '';
  ui.update();
});

describe('aviso «Volver a la ronda»', () => {
  test('aparece fuera de la cuenta de la ronda con estado, nombre y avance; en la cuenta, no', () => {
    expect(shown()).toBe(true);
    expect(text('.gv-rr-label')).toBe('Ronda 1/2');
    expect(text('.gv-rr-name')).toBe('PALOMA FICTICIA');
    expect(text('.gv-rr-count')).toBe('2/4');
    expect(box()!.dataset.state).toBe('waiting');
    current = 'A1';
    ui.update();
    expect(shown()).toBe(false);
    active = null;
    current = 'OTRA';
    ui.update();
    expect(shown()).toBe(false);
  });

  test('«Llamando» solo mientras la llamada de la ronda sigue; ronda 2 cambia el color', () => {
    active = roundOf({ calling: true });
    calling = true;
    ui.update();
    expect(box()!.dataset.state).toBe('calling');
    expect(text('.gv-rr-label')).toBe('Llamando');
    calling = false;
    ui.update();
    expect(box()!.dataset.state).toBe('waiting');
    active = roundOf({ round: 2, done: 0 });
    ui.update();
    expect(box()!.dataset.round).toBe('2');
  });

  test('«Volver» navega a la cuenta sin recargar, también con una llamada en curso', () => {
    calling = true;
    box()!.querySelector<HTMLButtonElement>('.gv-rr-go')!.click();
    expect(log).toEqual(['navigate:https://app.gavriel.com.ar/monitoring-panel/account-analysis?accountId=A1']);
  });

  test('la «×» avisa para ocultarlo', () => {
    box()!.querySelector<HTMLButtonElement>('.gv-rr-x')!.click();
    expect(log).toEqual(['dismiss']);
  });

  test('la navegación sin recargar cambia la dirección y avisa al enrutador (popstate) con el índice siguiente', () => {
    const before = location.href;
    history.replaceState({ usr: null, key: 'k0', idx: 3 }, '', '/monitoring-panel');
    let popped: unknown = null;
    const on = (e: Event): void => void (popped = (e as PopStateEvent).state);
    window.addEventListener('popstate', on);
    spaNavigate('/monitoring-panel/account-analysis?accountId=A1');
    window.removeEventListener('popstate', on);
    expect(location.pathname + location.search).toBe('/monitoring-panel/account-analysis?accountId=A1');
    expect(popped).toMatchObject({ idx: 4 });
    history.replaceState(null, '', before); // los otros tests usan la dirección de la página
  });

  test('si la página limpió el body, vuelve a aparecer', () => {
    document.body.innerHTML = '';
    ui.update();
    expect(shown()).toBe(true);
  });
});
