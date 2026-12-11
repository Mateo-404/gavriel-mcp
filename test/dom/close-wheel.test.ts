import { afterEach, describe, expect, test } from 'bun:test';
import { type ActionCall, type ActionReply } from '../../src/content/close-selected';
import { createCloseWheel } from '../../src/content/close-wheel';
import { until } from '../until';

const CATEGORIES = [
  { id: 'c21', name: '21.No confirmada (SIN AVISO A 911)' },
  { id: 'c22', name: '22.Falsa Alerta - Cancelada-Desactivada (SIN AVISO A 911)' },
  { id: 'c90', name: '90.No confirmada Falla Tecnica-usar con cautela-No Abusar' },
];

type State = 'none' | 'in_progress';

/** Gavriel de mentira (misma forma de respuestas que el real): categorías, intervención abierta y cierre. */
function fakeGavriel(opts: { state?: State; patch?: ActionReply; categories?: unknown } = {}) {
  const log: { method: string; path: string; body?: unknown }[] = [];
  let state: State = opts.state ?? 'in_progress';
  const call: ActionCall = async (request) => {
    const { method, path, body } = request as { method: string; path: string; body?: unknown };
    log.push({ method, path, ...(body !== undefined ? { body } : {}) });
    if (path === '/api/intervention-categories/active') return { status: 200, body: { data: opts.categories ?? CATEGORIES } };
    if (path === '/api/interventions/bulk-transition') {
      state = 'in_progress';
      return { status: 200, body: { message: 'ok' } };
    }
    if (/^\/api\/interventions\/account\/.+\/open$/.test(path)) {
      return { status: 200, body: { openIntervention: state === 'none' ? null : { id: 'int-1', closedAt: null, currentStatus: state }, pendingEventsCount: 1 } };
    }
    if (method === 'PATCH') return opts.patch ?? { status: 200, body: {} };
    return null;
  };
  return { call, log, writes: () => log.filter((l) => l.method !== 'GET') };
}

const key = (k: string, init: KeyboardEventInit = {}): KeyboardEvent => new KeyboardEvent('keydown', { key: k, code: k === '.' ? 'Period' : /^\d$/.test(k) ? `Digit${k}` : k, bubbles: true, cancelable: true, ...init });

function setup(over: { gavriel?: ReturnType<typeof fakeGavriel>; known?: string | null; found?: string | null; account?: string | null } = {}) {
  const gavriel = over.gavriel ?? fakeGavriel();
  const toasts: string[] = [];
  const navigated: string[] = [];
  const closed: string[] = [];
  let account: string | null = over.account === undefined ? 'acc-1' : over.account;
  const wheel = createCloseWheel({
    call: gavriel.call,
    accountId: () => account,
    accountName: () => 'ACME SA',
    knownName: () => (over.known === undefined ? 'JUAN PÉREZ' : over.known),
    findName: async () => (over.found === undefined ? null : over.found),
    toast: (m) => toasts.push(m),
    onClosed: (id) => closed.push(id),
    navigate: (u) => navigated.push(u),
  });
  return { wheel, gavriel, toasts, navigated, closed, leave: () => (account = null) };
}

afterEach(() => (document.body.innerHTML = ''));

describe('rueda de cierre con plantillas', () => {
  test('«.» la abre con ocho plantillas y otra «.» o Esc la cierran sin escribir nada', () => {
    const t = setup();
    t.wheel.open();
    expect(t.wheel.isOpen()).toBe(true);
    expect(document.querySelectorAll('.gv-wheel-slice').length).toBe(10);
    expect(document.querySelector('.gv-wheel-name')?.textContent).toBe('JUAN PÉREZ');
    expect(t.wheel.onKey(key('.'))).toBe(true);
    expect(t.wheel.isOpen()).toBe(false);
    t.wheel.open();
    expect(t.wheel.onKey(key('Escape'))).toBe(true);
    expect(t.wheel.isOpen()).toBe(false);
    expect(t.gavriel.writes()).toEqual([]);
  });

  test('fuera de una cuenta no se abre', () => {
    const t = setup({ account: null });
    t.wheel.open();
    expect(t.wheel.isOpen()).toBe(false);
  });

  test('con la rueda cerrada no toma ninguna tecla', () => {
    const t = setup();
    expect(t.wheel.onKey(key('5'))).toBe(false);
  });

  test('el 3: cierra con la categoría 21, «NOMBRE → texto», y vuelve al panel sin recargar', async () => {
    const t = setup();
    t.wheel.open();
    t.wheel.onKey(key('3'));
    await until(() => t.navigated.length > 0);
    expect(t.gavriel.writes()).toEqual([
      { method: 'PATCH', path: '/api/interventions/int-1', body: { currentStatus: 'closed', categoryId: 'c21', resolution: 'JUAN PÉREZ → Cliente va a Corroborar. Otorga la Clave Bien.' } },
    ]);
    expect(t.navigated).toEqual(['/monitoring-panel']);
    expect(t.closed).toEqual(['acc-1']);
    expect(t.wheel.isOpen()).toBe(false);
  });

  test('el 7 (sin nombre) usa la 90 aunque no haya nombre', async () => {
    const t = setup({ known: null });
    t.wheel.open();
    await until(() => document.querySelector('.gv-wheel-name')?.textContent === 'sin contacto');
    t.wheel.onKey(key('7'));
    await until(() => t.navigated.length > 0);
    expect(t.gavriel.writes()[0]).toMatchObject({ body: { categoryId: 'c90', resolution: 'Se encuentra Todo en Orden en Receptora.' } });
  });

  test('una plantilla con nombre y sin nombre no escribe nada y avisa; las demás siguen andando', async () => {
    const t = setup({ known: null, found: null });
    t.wheel.open();
    await until(() => document.querySelector('.gv-wheel-name')?.textContent === 'sin contacto');
    t.wheel.onKey(key('1'));
    await until(() => t.toasts.length > 0);
    expect(t.toasts[0]).toContain('No encontré a quién llamaste');
    expect(t.gavriel.writes()).toEqual([]);
    expect(t.wheel.isOpen()).toBe(true);
    expect(document.querySelector('.gv-wheel-slice')?.classList.contains('is-wait')).toBe(true);
  });

  test('si el nombre sale de la pantalla (respaldo), la plantilla espera y cierra con él', async () => {
    const t = setup({ known: null, found: 'MARÍA GÓMEZ' });
    t.wheel.open();
    t.wheel.onKey(key('4'));
    await until(() => t.navigated.length > 0);
    expect(t.gavriel.writes()[0]).toMatchObject({ body: { categoryId: 'c22', resolution: expect.stringContaining('MARÍA GÓMEZ → Error de cliente') } });
  });

  test('un evento nuevo (sin intervención) pasa primero a «En intervención» y después se cierra', async () => {
    const t = setup({ gavriel: fakeGavriel({ state: 'none' }) });
    t.wheel.open();
    t.wheel.onKey(key('8'));
    await until(() => t.navigated.length > 0);
    expect(t.gavriel.writes().map((w) => `${w.method} ${w.path}`)).toEqual(['POST /api/interventions/bulk-transition', 'PATCH /api/interventions/int-1']);
  });

  test('si Gavriel rechaza el cierre: avisa, no navega y la rueda sigue abierta', async () => {
    const t = setup({ gavriel: fakeGavriel({ patch: { status: 500, body: { message: 'boom' } } }) });
    t.wheel.open();
    t.wheel.onKey(key('4'));
    await until(() => t.toasts.length > 0);
    expect(t.toasts[0]).toContain('No se pudo cerrar');
    expect(t.navigated).toEqual([]);
    expect(t.closed).toEqual([]);
    expect(t.wheel.isOpen()).toBe(true);
  });

  test('sin una categoría única no cierra nada', async () => {
    const t = setup({ gavriel: fakeGavriel({ categories: [...CATEGORIES, { id: 'otra', name: '21. Repetida' }] }) });
    t.wheel.open();
    t.wheel.onKey(key('2'));
    await until(() => t.toasts.length > 0);
    expect(t.toasts[0]).toContain('No encontré una única categoría «21»');
    expect(t.gavriel.writes()).toEqual([]);
  });

  test('dos teclas seguidas cierran una sola vez', async () => {
    const t = setup();
    t.wheel.open();
    t.wheel.onKey(key('3'));
    t.wheel.onKey(key('3'));
    t.wheel.onKey(key('1'));
    await until(() => t.navigated.length > 0);
    await new Promise((r) => setTimeout(r, 30));
    expect(t.gavriel.writes().length).toBe(1);
  });

  test('con la rueda abierta ningún número llega a los atajos (marcar), pero Ctrl+tecla sí pasa', () => {
    const t = setup();
    t.wheel.open();
    const nine = key('9');
    expect(t.wheel.onKey(nine)).toBe(true);
    expect(nine.defaultPrevented).toBe(true);
    expect(t.wheel.onKey(key(' ', { ctrlKey: true }))).toBe(false);
    expect(t.gavriel.writes()).toEqual([]);
  });

  test('un clic en una porción cierra igual que el número', async () => {
    const t = setup();
    t.wheel.open();
    (document.querySelectorAll('.gv-wheel-slice')[6] as HTMLButtonElement).click();
    await until(() => t.navigated.length > 0);
    expect(t.gavriel.writes()[0]).toMatchObject({ body: { categoryId: 'c90' } });
  });

  test('el 1 (la nueva): categoría 22, «NOMBRE → Cliente indica que se encuentra Todo en Orden…»', async () => {
    const t = setup();
    t.wheel.open();
    t.wheel.onKey(key('1'));
    await until(() => t.navigated.length > 0);
    expect(t.gavriel.writes()).toEqual([
      { method: 'PATCH', path: '/api/interventions/int-1', body: { currentStatus: 'closed', categoryId: 'c22', resolution: 'JUAN PÉREZ → Cliente indica que se encuentra Todo en Orden, otorgó la Clave de manera Correcta.' } },
    ]);
  });

  test('cada porción dice su categoría con nombre y apuntarla muestra el texto exacto que se guarda', () => {
    const t = setup();
    t.wheel.open();
    const slices = [...document.querySelectorAll('.gv-wheel-slice')];
    expect(slices[6]!.querySelector('.gv-wheel-cat')?.textContent).toBe('90 · Falla técnica');
    const help = document.querySelector('.gv-wheel-help')!;
    expect(help.textContent).toBe('1–0 o letra · Esc');
    slices[0]!.dispatchEvent(new MouseEvent('mouseenter'));
    expect(help.textContent).toBe('JUAN PÉREZ → Cliente indica que se encuentra Todo en Orden, otorgó la Clave de manera Correcta.');
    slices[0]!.dispatchEvent(new MouseEvent('mouseleave'));
    expect(help.textContent).toBe('1–0 o letra · Esc');
    expect(slices[3]!.querySelector('.gv-wheel-key')?.textContent).toBe('E');
    expect(slices[0]!.querySelector('.gv-wheel-key')).toBeNull();
  });

  test('la letra de su atajo de Text Blaze cierra igual que el número: «r» es la 7 (Receptora ok), «E» la 4', async () => {
    const t = setup();
    t.wheel.open();
    t.wheel.onKey(key('r'));
    await until(() => t.navigated.length > 0);
    expect(t.gavriel.writes()[0]).toMatchObject({ body: { categoryId: 'c90', resolution: 'Se encuentra Todo en Orden en Receptora.' } });
    const u = setup();
    u.wheel.open();
    u.wheel.onKey(key('E', { shiftKey: true }));
    await until(() => u.navigated.length > 0);
    expect(u.gavriel.writes()[0]).toMatchObject({ body: { categoryId: 'c22', resolution: expect.stringContaining('→ Error de cliente') } });
  });

  test('una letra que no es de ninguna plantilla no hace nada, pero se consume', async () => {
    const t = setup();
    t.wheel.open();
    const z = key('z');
    expect(t.wheel.onKey(z)).toBe(true);
    expect(z.defaultPrevented).toBe(true);
    await new Promise((r) => setTimeout(r, 20));
    expect(t.gavriel.writes()).toEqual([]);
  });

  test('lee la intervención abierta al abrir la rueda: al elegir solo falta el PATCH (una sola lectura en total)', async () => {
    const t = setup();
    t.wheel.open();
    await until(() => t.gavriel.log.some((l) => l.path.endsWith('/open')));
    const before = t.gavriel.log.length;
    t.wheel.onKey(key('3'));
    await until(() => t.navigated.length > 0);
    expect(t.gavriel.log.slice(before).filter((l) => !l.path.includes('categories')).map((l) => l.method)).toEqual(['PATCH']);
    expect(t.gavriel.log.filter((l) => l.path.endsWith('/open')).length).toBe(1);
  });

  test('si pasó mucho desde que se abrió, vuelve a leer antes de escribir', async () => {
    const gavriel = fakeGavriel();
    let clock = 0;
    const navigated: string[] = [];
    const wheel = createCloseWheel({
      call: gavriel.call,
      accountId: () => 'acc-1',
      knownName: () => 'JUAN',
      findName: async () => null,
      toast: () => {},
      onClosed: () => {},
      navigate: (u) => navigated.push(u),
      now: () => clock,
    });
    wheel.open();
    clock = 60_000;
    wheel.onKey(key('3'));
    await until(() => navigated.length > 0);
    expect(gavriel.log.filter((l) => l.path.endsWith('/open')).length).toBe(2);
  });

  test('dos teclas mientras busca el nombre: cierra UNA sola vez (antes las dos esperas seguían y salían dos PATCH)', async () => {
    let found: (n: string) => void = () => {};
    const gavriel = fakeGavriel();
    const navigated: string[] = [];
    const wheel = createCloseWheel({
      call: gavriel.call,
      accountId: () => 'acc-1',
      knownName: () => null,
      findName: () => new Promise((r) => (found = r)),
      toast: () => {},
      onClosed: () => {},
      navigate: (u) => navigated.push(u),
    });
    wheel.open();
    wheel.onKey(key('3'));
    wheel.onKey(key('5'));
    found('JUAN');
    await until(() => navigated.length > 0);
    await new Promise((r) => setTimeout(r, 30));
    expect(gavriel.writes().length).toBe(1);
  });

  test('si la pantalla pasó a otra cuenta con la rueda abierta, no cierra nada y suelta el teclado', async () => {
    let account = 'acc-1';
    const gavriel = fakeGavriel();
    const wheel = createCloseWheel({
      call: gavriel.call,
      accountId: () => account,
      knownName: () => 'JUAN',
      findName: async () => null,
      toast: () => {},
      onClosed: () => {},
      navigate: () => {},
    });
    wheel.open();
    account = 'acc-2';
    const k = key('3');
    expect(wheel.onKey(k)).toBe(false);
    expect(k.defaultPrevented).toBe(false);
    expect(wheel.isOpen()).toBe(false);
    await new Promise((r) => setTimeout(r, 30));
    expect(gavriel.writes()).toEqual([]);
  });

  test('si cambia de cuenta mientras lee la intervención, no escribe', async () => {
    let account = 'acc-1';
    const gavriel = fakeGavriel();
    const slow: typeof gavriel.call = async (r) => {
      await new Promise((res) => setTimeout(res, 20));
      return gavriel.call(r);
    };
    const wheel = createCloseWheel({ call: slow, accountId: () => account, knownName: () => 'JUAN', findName: async () => null, toast: () => {}, onClosed: () => {}, navigate: () => {}, now: () => 0 });
    wheel.open();
    (document.querySelectorAll('.gv-wheel-slice')[2] as HTMLButtonElement).click();
    account = 'acc-2';
    await new Promise((r) => setTimeout(r, 120));
    expect(gavriel.writes()).toEqual([]);
  });

  test('apagado el ajuste, no se abre', () => {
    const t = setup();
    t.wheel.setEnabled(false);
    t.wheel.open();
    expect(t.wheel.isOpen()).toBe(false);
  });
});
