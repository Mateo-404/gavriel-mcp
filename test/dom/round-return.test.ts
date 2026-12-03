import { beforeEach, describe, expect, test } from 'bun:test';
import { type ActiveRoundView, createRoundReturn, spaNavigate } from '../../src/content/round-return';

const roundOf = (over: Partial<ActiveRoundView> = {}): ActiveRoundView => ({
  id: 'A1',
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
let arrived = true;
const log: string[] = [];

const ui = createRoundReturn({
  active: () => active,
  currentAccountId: () => current,
  accountName: (id) => (id === 'A1' ? 'PALOMA FICTICIA' : undefined),
  isCalling: () => calling,
  dismiss: () => {
    log.push('dismiss');
    active = null;
  },
  arrived: () => arrived,
  say: (m) => log.push(`say:${m}`),
  navigate: (url) => {
    log.push(`navigate:${url}`);
    current = new URL(url).searchParams.get('accountId');
  },
  assign: (url) => log.push(`assign:${url}`),
  settleMs: 0,
});

const box = (): HTMLElement | null => document.querySelector('.gv-rr');
const shown = (): boolean => !!box() && !box()!.hidden;
const URL_A1 = 'https://app.gavriel.com.ar/monitoring-panel/account-analysis?accountId=A1';

beforeEach(() => {
  active = roundOf();
  current = null;
  calling = false;
  arrived = true;
  log.length = 0;
  document.body.innerHTML = '';
  ui.update();
});

describe('«Volver a la cuenta» de la ronda', () => {
  test('aparece fuera de la cuenta de la ronda, con su nombre y avance; en la cuenta, no', () => {
    expect(shown()).toBe(true);
    expect(box()!.querySelector('.gv-rr-name')!.textContent).toBe('PALOMA FICTICIA');
    expect(box()!.querySelector('.gv-rr-count')!.textContent).toBe('2/4');
    expect(box()!.querySelectorAll('.gv-rr-track i.gv-on').length).toBe(2);
    expect(box()!.querySelectorAll('.gv-rr-track i').length).toBe(4);
    expect(box()!.dataset.state).toBe('waiting');
    expect(box()!.querySelector('.gv-rr-status')!.textContent).toBe('Ronda en espera · Ronda 1 de 2');
    current = 'OTRA';
    calling = true;
    active = roundOf({ calling: true });
    ui.update();
    expect(box()!.dataset.state).toBe('calling');
    calling = false; // la llamada terminó aunque la marca siga: ya no dice «Llamando»
    ui.update();
    expect(box()!.dataset.state).toBe('waiting');
    active = roundOf({ round: 2, done: 0 });
    ui.update();
    expect(box()!.dataset.round).toBe('2');
    expect(box()!.querySelectorAll('.gv-rr-track i.gv-on').length).toBe(0);
    current = 'A1';
    ui.update();
    expect(shown()).toBe(false);
    active = null;
    current = 'OTRA';
    ui.update();
    expect(shown()).toBe(false);
  });

  test('vuelve sin recargar; si no llegó y no hay llamada, abre la cuenta de la forma común', async () => {
    await ui.goBack();
    expect(log).toEqual([`navigate:${URL_A1}`]);
    current = null;
    ui.update();
    arrived = false;
    log.length = 0;
    await ui.goBack();
    expect(log).toEqual([`navigate:${URL_A1}`, `assign:${URL_A1}`]);
  });

  test('con una llamada en curso nunca recarga la página', async () => {
    arrived = false;
    calling = true;
    await ui.goBack();
    expect(log.some((l) => l.startsWith('assign:'))).toBe(false);
    expect(log.at(-1)).toContain('say:');
  });

  test('la «×» lo saca sin tocar la ronda', () => {
    box()!.querySelector<HTMLButtonElement>('.gv-rr-x')!.click();
    ui.update();
    expect(log).toEqual(['dismiss']);
    expect(shown()).toBe(false);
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
