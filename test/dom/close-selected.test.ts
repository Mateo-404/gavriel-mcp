import { afterEach, describe, expect, test } from 'bun:test';
import {
  type AccountStatus,
  type ActionCall,
  type ActionReply,
  type SelectedAccount,
  closeAccounts,
  createCloseSelected,
  inspectAccounts,
  loadCategory,
  readSelection,
  runPool,
  splitCategory,
} from '../../src/content/close-selected';

const wait = (ms = 30): Promise<void> => new Promise((r) => setTimeout(r, ms));
const NOW = Date.parse('2026-11-28T10:00:00Z');

const INDEX: Record<string, { id: string; number: string; name: string }> = Object.fromEntries(
  [
    ['0625', 'TITULAR FICTICIO (VV)'],
    ['2626', 'Cuenta Dos'],
    ['2627', 'Cuenta Tres'],
    ['2628', 'Cuenta Cuatro'],
    ['2629', 'Cuenta Cinco'],
    ['2630', 'Cuenta Seis'],
  ].map(([number, name]) => [number, { id: `id-${number}`, number: number!, name: name! }]),
);
const byNumber = (n: string) => INDEX[n] ?? null;

/** Una tarjeta como la dibuja Gavriel: el nombre es texto directo del título y el número va en su span. */
const card = (name: string, number: string, selected: boolean): string =>
  `<div class="monitoring-panel-event-card ${selected ? 'monitoring-panel-event-card-selected' : ''}">` +
  `<div class="monitoring-panel-card-header"><span class="monitoring-panel-card-title flex"><span class="inline-flex"><button role="checkbox"></button></span>${name}<span class="font-normal text-muted-foreground">${number}</span></span>` +
  '<div><span class="monitoring-panel-card-priority-tag">ARM</span></div></div></div>';

const mount = (...cards: string[]): void => void (document.body.innerHTML = cards.join(''));
afterEach(() => (document.body.innerHTML = ''));

type State = 'none' | 'observation' | 'in_progress';

/**
 * Gavriel de mentira con estado: cada cuenta empieza `none` (evento nuevo, sin intervención) salvo que se diga otra cosa; el paso a
 * «En intervención» deja en progreso las que no estaban así; `/open` contesta con la forma real (`openIntervention` + `pendingEventsCount`).
 */
function fakeGavriel(
  over: {
    states?: Record<string, State>;
    transition?: ActionReply;
    open?: (id: string) => ActionReply | undefined;
    patch?: (id: string) => ActionReply;
    categories?: ActionReply;
  } = {},
) {
  const log: { method: string; path: string; body?: unknown }[] = [];
  const states: Record<string, State> = { ...over.states };
  const stateOf = (id: string): State => states[id] ?? 'none';
  const call: ActionCall = async (request) => {
    const { method, path, body } = request as { method: string; path: string; body?: unknown };
    log.push({ method, path, ...(body !== undefined ? { body } : {}) });
    if (path === '/api/intervention-categories/active') return over.categories ?? { status: 200, body: [{ id: 'c10', name: '10 - Falsa' }, { id: 'c90', name: '90 - Sin novedad' }] };
    if (path === '/api/interventions/bulk-transition') {
      const reply = over.transition ?? { status: 200, body: { successCount: 3, errorCount: 0, message: 'movidas' } };
      if (reply.status >= 200 && reply.status < 300) for (const id of (body as { accountIds: string[] }).accountIds) states[id] = 'in_progress';
      return reply;
    }
    const open = /^\/api\/interventions\/account\/(.+)\/open$/.exec(path);
    if (open) {
      const id = open[1]!;
      const custom = over.open?.(id);
      if (custom) return custom;
      const s = stateOf(id);
      return { status: 200, body: { openIntervention: s === 'none' ? null : { id: `int-${id}`, closedAt: null, currentStatus: s, createdAt: '2026-12-03T02:55:49Z', account: { id, name: 'x' } }, pendingEventsCount: 2 } };
    }
    const target = /^\/api\/interventions\/(.+)$/.exec(path);
    if (target && method === 'PATCH') return (over.patch ?? (() => ({ status: 200, body: {} })))(target[1]!);
    return null;
  };
  return { call, log, states, writes: () => log.filter((l) => l.method !== 'GET'), reads: (re: RegExp) => log.filter((l) => l.method === 'GET' && re.test(l.path)).length };
}

const accounts = (...numbers: string[]): SelectedAccount[] => numbers.map((n) => INDEX[n]!);
const category = { id: 'c90', name: '90 - Sin novedad' };
const inspected = (g: ReturnType<typeof fakeGavriel>, ...numbers: string[]): Promise<AccountStatus[]> => inspectAccounts(g.call, accounts(...numbers));

describe('lectura de la selección del panel', () => {
  test('toma solo las tarjetas seleccionadas y las empareja con el índice por número y nombre', () => {
    mount(card('TITULAR FICTICIO (VV)', '0625', true), card('Cuenta Dos', '2626', false), card('Cuenta Tres', '2627', true));
    const selection = readSelection(byNumber);
    expect(selection.problems).toEqual([]);
    expect(selection.accounts.map((a) => a.id)).toEqual(['id-0625', 'id-2627']);
  });

  test('una cuenta que no está en el índice, o cuyo nombre no coincide, rechaza el pedido (no se adivina)', () => {
    mount(card('TITULAR FICTICIO (VV)', '0625', true), card('Otra Cuenta', '9999', true));
    expect(readSelection(byNumber).problems[0]).toContain('#9999');
    mount(card('Nombre Cambiado', '2626', true));
    const mismatch = readSelection(byNumber);
    expect(mismatch.accounts).toEqual([]);
    expect(mismatch.problems[0]).toContain('no coincide');
    mount('<div class="monitoring-panel-event-card monitoring-panel-event-card-selected"><span class="monitoring-panel-card-title">sin número</span></div>');
    expect(readSelection(byNumber).problems).toHaveLength(1);
  });

  test('espacios dobles y mayúsculas distintas no hacen que una cuenta buena se rechace', () => {
    mount(card('Cuenta   Dos', '2626', true));
    expect(readSelection((n) => (n === '2626' ? { id: 'id-2626', number: '2626', name: ' cuenta dos ' } : null)).accounts).toHaveLength(1);
  });

  test('la misma cuenta en dos tarjetas se cierra una sola vez, y más de 20 se rechaza', () => {
    mount(card('Cuenta Dos', '2626', true), card('Cuenta Dos', '2626', true));
    expect(readSelection(byNumber).accounts).toHaveLength(1);
    const many: Record<string, { id: string; number: string; name: string }> = {};
    mount(...Array.from({ length: 21 }, (_, i) => (many[String(i)] = { id: `i${i}`, number: String(i), name: `C${i}` }) && card(`C${i}`, String(i), true)));
    expect(readSelection((n) => many[n] ?? null).problems.join(' ')).toContain('más de 20');
  });
});

describe('revisión de las cuentas (solo lecturas livianas)', () => {
  test('clasifica cada cuenta: nueva, en observación, ya en intervención, o con error; todas por /open', async () => {
    const g = fakeGavriel({ states: { 'id-2626': 'observation', 'id-2627': 'in_progress' }, open: (id) => (id === 'id-2628' ? { status: 500 } : id === 'id-2629' ? { status: 200, body: { raro: true } } : undefined) });
    const result = await inspected(g, '0625', '2626', '2627', '2628', '2629');
    expect(result.map((r) => r.kind)).toEqual(['nueva', 'observacion', 'activa', 'error', 'error']);
    expect(result[0]!.pending).toBe(2);
    expect(result[1]!.openId).toBe('int-id-2626');
    expect(result[2]!.detail).toBe('En intervención');
    expect(result[3]!.detail).toContain('500');
    expect(result[4]!.detail).toContain('no se entiende');
    expect(g.log.every((l) => l.method === 'GET' && l.path.endsWith('/open'))).toBe(true); // jamás la lista completa (megas)
    expect(g.writes()).toHaveLength(0);
  });

  test('las lecturas van en paralelo (de a 5), no una por una', async () => {
    let running = 0;
    let peak = 0;
    const call: ActionCall = async () => {
      running++;
      peak = Math.max(peak, running);
      await wait(5);
      running--;
      return { status: 200, body: { openIntervention: null, pendingEventsCount: 1 } };
    };
    const many = Array.from({ length: 12 }, (_, i) => ({ id: `a${i}`, number: String(i), name: `C${i}` }));
    const result = await inspectAccounts(call, many);
    expect(result).toHaveLength(12);
    expect(peak).toBeGreaterThan(1);
    expect(peak).toBeLessThanOrEqual(5);
  });

  test('runPool respeta el límite, conserva el orden y deja de arrancar cuando se pide', async () => {
    let running = 0;
    let peak = 0;
    const out = await runPool([1, 2, 3, 4, 5, 6], 2, async (n) => {
      running++;
      peak = Math.max(peak, running);
      await wait(3);
      running--;
      return n * 10;
    });
    expect(out).toEqual([10, 20, 30, 40, 50, 60]);
    expect(peak).toBe(2);
    let stop = false;
    const partial = await runPool([1, 2, 3, 4], 1, async (n) => {
      if (n === 2) stop = true;
      return n;
    }, () => stop);
    expect(partial).toEqual([1, 2, undefined, undefined]);
  });
});

describe('cierre de las cuentas (closeAccounts)', () => {
  test('hace lo mismo que la página: «En intervención» para todas juntas, y por cuenta lee su intervención y la cierra', async () => {
    const g = fakeGavriel({ states: { 'id-2626': 'observation' } });
    const statuses = await inspected(g, '0625', '2626');
    g.log.length = 0;
    const report = await closeAccounts(g.call, statuses, category, '.');
    const order = g.log.map((l) => `${l.method} ${l.path}`);
    expect(order[0]).toBe('POST /api/interventions/bulk-transition');
    expect(g.log[0]!.body).toEqual({ accountIds: ['id-0625', 'id-2626'], targetStatus: 'in_progress' });
    expect(order.slice(1).sort()).toEqual([
      'GET /api/interventions/account/id-0625/open',
      'GET /api/interventions/account/id-2626/open',
      'PATCH /api/interventions/int-id-0625',
      'PATCH /api/interventions/int-id-2626',
    ]);
    // cada cuenta se lee antes de cerrarse
    for (const id of ['id-0625', 'id-2626']) expect(order.indexOf(`GET /api/interventions/account/${id}/open`)).toBeLessThan(order.indexOf(`PATCH /api/interventions/int-${id}`));
    expect(g.writes().filter((w) => w.method === 'PATCH').every((w) => JSON.stringify(w.body) === JSON.stringify({ currentStatus: 'closed', categoryId: 'c90', resolution: '.' }))).toBe(true);
    expect(report.results.map((r) => r.outcome)).toEqual(['cerrada', 'cerrada']);
    expect(report.transitioned).toBe(true);
  });

  test('en cualquier estado se puede cerrar: la que ya está en intervención se cierra directa, sin el paso previo ni otra lectura', async () => {
    const g = fakeGavriel({ states: { 'id-2626': 'in_progress', 'id-2627': 'observation' } });
    const statuses = await inspected(g, '0625', '2626', '2627');
    g.log.length = 0;
    const report = await closeAccounts(g.call, statuses, category, '.');
    expect(report.results.map((r) => r.outcome)).toEqual(['cerrada', 'cerrada', 'cerrada']);
    expect(g.log[0]!.body).toEqual({ accountIds: ['id-0625', 'id-2627'], targetStatus: 'in_progress' }); // la ya activa no entra al paso
    expect(g.log.some((l) => l.path.includes('id-2626/open'))).toBe(false); // y no se la vuelve a leer
    expect(g.writes().filter((w) => w.method === 'PATCH').map((w) => w.path).sort()).toEqual(['/api/interventions/int-id-0625', '/api/interventions/int-id-2626', '/api/interventions/int-id-2627']);
  });

  test('si todas ya están en intervención no hay paso previo: se cierran directo', async () => {
    const g = fakeGavriel({ states: { 'id-2626': 'in_progress' } });
    const statuses = await inspected(g, '2626');
    g.log.length = 0;
    const report = await closeAccounts(g.call, statuses, category, '.');
    expect(g.log.map((l) => l.method)).toEqual(['PATCH']);
    expect(report.results[0]!.outcome).toBe('cerrada');
    expect(report.transitioned).toBe(false);
  });

  test('una cuenta que no se pudo revisar no se toca; si ninguna se pudo revisar, no se escribe nada', async () => {
    const g = fakeGavriel({ open: (id) => (id === 'id-2626' ? { status: 500 } : undefined) });
    const mixed = await inspected(g, '0625', '2626');
    g.log.length = 0;
    const report = await closeAccounts(g.call, mixed, category, '.');
    expect(report.results.map((r) => r.outcome)).toEqual(['cerrada', 'omitida']);
    expect(g.log.some((l) => l.path.includes('id-2626'))).toBe(false);
    const none = await closeAccounts(g.call, mixed.filter((s) => s.kind === 'error'), category, '.');
    expect(none.transitioned).toBe(false);
    expect(none.message).toContain('No se pudo revisar');
  });

  test('si no se puede pasar a «En intervención», no se cierra nada y se dice', async () => {
    const g = fakeGavriel({ transition: { status: 500 } });
    const statuses = await inspected(g, '0625', '2626');
    g.log.length = 0;
    const report = await closeAccounts(g.call, statuses, category, '.');
    expect(g.log).toHaveLength(1);
    expect(report.transitioned).toBe(false);
    expect(report.results.every((r) => r.outcome === 'no-intentada')).toBe(true);
    expect(report.message).toContain('No se cerró nada');
  });

  test('si una cuenta falla al cerrar, se corta: no arranca las que faltan y dice cuál quedó «En intervención»', async () => {
    const g = fakeGavriel({ patch: (id) => (id === 'int-id-0625' ? { status: 409, body: { message: 'ya cerrada' } } : { status: 200 }) });
    const statuses = await inspected(g, '0625', '2626', '2627', '2628', '2629');
    g.log.length = 0;
    const report = await closeAccounts(g.call, statuses, category, '.');
    expect(report.results[0]!.outcome).toBe('fallo');
    expect(report.results[0]!.detail).toContain('409');
    expect(report.results[0]!.detail).toContain('ya cerrada');
    expect(report.results[0]!.detail).toContain('En intervención');
    expect(report.results.at(-1)!.outcome).toBe('no-intentada'); // las que no habían arrancado no se tocan
    expect(g.log.some((l) => l.path.includes('id-2629'))).toBe(false);
    expect(g.writes().filter((w) => w.method === 'PATCH').length).toBeLessThan(5);
  });

  test('cierra de a 3 a la vez, no una por una ni todas juntas', async () => {
    let running = 0;
    let peak = 0;
    const g = fakeGavriel();
    const statuses = await inspected(g, '0625', '2626', '2627', '2628', '2629', '2630');
    const slow: ActionCall = async (request) => {
      const { method } = request as { method: string };
      if (method !== 'PATCH') return g.call(request);
      running++;
      peak = Math.max(peak, running);
      await wait(8);
      running--;
      return g.call(request);
    };
    const report = await closeAccounts(slow, statuses, category, '.');
    expect(report.results.every((r) => r.outcome === 'cerrada')).toBe(true);
    expect(peak).toBe(3);
  });

  test('después del paso a «En intervención» se comprueba el estado: si no quedó en progreso o es otra intervención, no se cierra', async () => {
    const g = fakeGavriel({
      states: { 'id-2626': 'observation' },
      open: (id) => {
        if (!g.states[id] || g.states[id] !== 'in_progress') return undefined; // antes del paso: respuesta normal
        if (id === 'id-0625') return { status: 200, body: { openIntervention: { id: 'int-id-0625', closedAt: null, currentStatus: 'waiting' }, pendingEventsCount: 1 } }; // otro estado
        if (id === 'id-2626') return { status: 200, body: { openIntervention: { id: 'otra-distinta', closedAt: null, currentStatus: 'in_progress' }, pendingEventsCount: 1 } }; // no es la que se vio
        return undefined;
      },
    });
    const statuses = await inspected(g, '0625', '2626', '2627');
    const report = await closeAccounts(g.call, statuses, category, '.');
    expect(report.results.map((r) => r.outcome)).toEqual(['omitida', 'omitida', 'cerrada']);
    expect(g.writes().filter((w) => w.method === 'PATCH').map((w) => w.path)).toEqual(['/api/interventions/int-id-2627']);
  });

  test('si la página no contesta o no hay sesión lo dice claro', async () => {
    const none = await inspectAccounts(async () => null, accounts('0625'));
    expect(none[0]!.kind).toBe('error');
    expect(none[0]!.detail).toContain('no hubo respuesta');
    const noSession = await inspectAccounts(async () => ({ status: 0, error: 'sin-sesion' }), accounts('0625'));
    expect(noSession[0]!.detail).toContain('sin sesión');
    const forced = await closeAccounts(async () => ({ status: 0, error: 'sin-sesion' }), [{ account: INDEX['0625']!, kind: 'nueva', pending: 1, openId: null, detail: '' }], category, '.');
    expect(forced.message).toContain('sin sesión');
  });

  test('la categoría se lee antes de escribir: falta, o hay dos «90», y no se avanza', async () => {
    expect(await loadCategory(fakeGavriel().call)).toEqual({ category: { id: 'c90', name: '90 - Sin novedad' } });
    const missing = await loadCategory(fakeGavriel({ categories: { status: 200, body: [{ id: 'c1', name: '10 - Falsa' }] } }).call);
    expect('error' in missing && missing.error).toContain('90');
    const failing = await loadCategory(fakeGavriel({ categories: { status: 401 } }).call);
    expect('error' in failing && failing.error).toContain('401');
  });

  test('el nombre de la categoría se separa en número y texto para mostrarlo', () => {
    expect(splitCategory('22.Falsa Alerta - Cancelada')).toEqual({ code: '22', label: 'Falsa Alerta - Cancelada' });
    expect(splitCategory('90 - Sin novedad')).toEqual({ code: '90', label: 'Sin novedad' });
    expect(splitCategory('Sin número')).toEqual({ code: '', label: 'Sin número' });
    expect(splitCategory('7')).toEqual({ code: '', label: '7' });
  });
});

describe('la ventana de confirmación', () => {
  const key = (init: KeyboardEventInit): KeyboardEvent => new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
  const setup = (over: Parameters<typeof fakeGavriel>[0] = {}) => {
    const g = fakeGavriel(over);
    const toasts: string[] = [];
    let cleared = 0;
    const feature = createCloseSelected({ call: g.call, byNumber, toast: (m) => toasts.push(m), clearSelection: () => void cleared++, now: () => NOW });
    feature.setEnabled(true);
    return { g, toasts, feature, cleared: () => cleared };
  };
  const box = (): HTMLElement | null => document.querySelector('.gv-closesel');
  const status = (): string => document.querySelector('.gv-closesel-status')?.textContent ?? '';

  test('con el ajuste apagado no hay selección que valga ni ventana', async () => {
    const t = setup();
    t.feature.setEnabled(false);
    mount(card('Cuenta Dos', '2626', true));
    expect(t.feature.hasSelection()).toBe(false);
    await t.feature.open();
    expect(box()).toBeNull();
    expect(t.g.log).toHaveLength(0);
  });

  test('Ctrl+Enter abre la ventana (solo lee la categoría), y recién otro Ctrl+Enter cierra; nada se escribe antes', async () => {
    const t = setup();
    mount(card('TITULAR FICTICIO (VV)', '0625', true), card('Cuenta Dos', '2626', true), card('Cuenta Tres', '2627', false));
    expect(t.feature.hasSelection()).toBe(true);
    const opening = t.feature.open();
    expect(box()).not.toBeNull();
    expect(t.feature.isOpen()).toBe(true);
    // todavía cargando la categoría: Ctrl+Enter no cierra nada
    expect(t.feature.onKey(key({ key: 'Enter', ctrlKey: true }))).toBe(true);
    await opening;
    const picked = document.querySelector('.gv-closesel-picker') as HTMLSelectElement;
    expect(picked.selectedOptions[0]?.textContent).toBe('90 - Sin novedad');
    expect(document.querySelector('.gv-closesel-list')?.textContent).toContain('#0625 · TITULAR FICTICIO (VV)');
    expect((document.querySelector('.gv-closesel-resolution') as HTMLTextAreaElement).value).toBe('.');
    expect(t.g.writes()).toHaveLength(0); // abrir y leer no escribe

    expect(t.feature.onKey(key({ key: 'Enter', ctrlKey: true }))).toBe(true);
    expect(t.feature.onKey(key({ key: 'Enter', ctrlKey: true }))).toBe(true); // un segundo Ctrl+Enter enseguida no vuelve a mandar
    await wait(60);
    const writes = t.g.writes();
    expect(writes.map((w) => w.method)).toEqual(['POST', 'PATCH', 'PATCH']); // una sola tanda
    expect(box()).toBeNull(); // todo salió bien: la ventana se cierra sola, sin paso de «Listo»
    expect(t.feature.isOpen()).toBe(false);
    expect(t.cleared()).toBe(1); // se suelta la selección
    expect(t.toasts.at(-1)).toBe('Cerradas 2 cuentas');
    expect(t.feature.onKey(key({ key: 'Enter', ctrlKey: true }))).toBe(false); // y las teclas vuelven a ser del panel
    expect(t.g.writes()).toHaveLength(3);
  });

  test('la resolución se puede cambiar y no puede quedar vacía', async () => {
    const t = setup();
    mount(card('Cuenta Dos', '2626', true));
    await t.feature.open();
    const area = document.querySelector('.gv-closesel-resolution') as HTMLTextAreaElement;
    area.value = '   ';
    t.feature.onKey(key({ key: 'Enter', ctrlKey: true }));
    await wait();
    expect(t.g.writes()).toHaveLength(0);
    expect(status()).toContain('Escribí una resolución');
    area.value = 'Sin novedad, cliente avisado';
    t.feature.onKey(key({ key: 'Enter', ctrlKey: true }));
    await wait(60);
    const patch = t.g.writes().find((w) => w.method === 'PATCH')!;
    expect(patch.body).toEqual({ currentStatus: 'closed', categoryId: 'c90', resolution: 'Sin novedad, cliente avisado' });
  });

  test('Esc cancela sin escribir nada, también mientras carga', async () => {
    const t = setup();
    mount(card('Cuenta Dos', '2626', true));
    const opening = t.feature.open();
    expect(t.feature.onKey(key({ key: 'Escape' }))).toBe(true);
    await opening;
    expect(box()).toBeNull();
    expect(t.feature.isOpen()).toBe(false);
    expect(t.g.writes()).toHaveLength(0);
    // sin ventana, las teclas no son de nadie
    expect(t.feature.onKey(key({ key: 'Enter', ctrlKey: true }))).toBe(false);
    expect(t.feature.onKey(key({ key: 'Escape' }))).toBe(false);
  });

  test('si una cuenta no se puede identificar, no abre la ventana: avisa por qué', async () => {
    const t = setup();
    mount(card('Cuenta Dos', '2626', true), card('Fantasma', '4040', true));
    await t.feature.open();
    expect(box()).toBeNull();
    expect(t.toasts[0]).toContain('#4040');
    expect(t.g.log).toHaveLength(0);
  });

  test('si no hay categoría 90 la ventana pide elegir una y no cierra nada hasta que se elija', async () => {
    const t = setup({ categories: { status: 200, body: [{ id: 'c1', name: '10 - Falsa' }, { id: 'c2', name: '20 - Otra' }] } });
    mount(card('Cuenta Dos', '2626', true));
    await t.feature.open();
    const picker = document.querySelector('.gv-closesel-picker') as HTMLSelectElement;
    expect(document.querySelector('#category')?.textContent).toContain('Seleccionar categoría');
    t.feature.onKey(key({ key: 'Enter', ctrlKey: true }));
    await wait();
    expect(status()).toContain('Elegí una categoría');
    expect(t.g.writes()).toHaveLength(0);
    picker.value = 'c2';
    t.feature.onKey(key({ key: 'Enter', ctrlKey: true }));
    await wait(60);
    expect(t.g.writes().find((w) => w.method === 'PATCH')!.body).toMatchObject({ categoryId: 'c2' });
  });

  test('al abrir, el foco queda en el selector y las teclas comunes no llegan a los atajos del panel (un número no marca un contacto)', async () => {
    const t = setup();
    mount(card('Cuenta Dos', '2626', true));
    await t.feature.open();
    expect(document.activeElement).toBe(document.querySelector('#category'));
    expect(t.feature.onKey(key({ key: '2' }))).toBe(true);
    // Tab va y viene entre categoría y resolución (pedido del usuario: desde la resolución, Tab vuelve a la categoría)
    expect(t.feature.onKey(key({ key: 'Tab' }))).toBe(true);
    expect(document.activeElement).toBe(document.querySelector('#resolution'));
    expect(t.feature.onKey(key({ key: 'Tab' }))).toBe(true);
    expect(document.activeElement).toBe(document.querySelector('#category'));
    expect(t.feature.onKey(key({ key: 'Tab', shiftKey: true }))).toBe(true);
    expect(document.activeElement).toBe(document.querySelector('#resolution'));
    expect(t.feature.onKey(key({ key: ' ', ctrlKey: true }))).toBe(false); // Ctrl+Espacio sigue siendo de la música
  });

  test('la ventana usa los mismos ids y textos que «Cerrar Intervención» de Gavriel (#category, #resolution)', async () => {
    const t = setup();
    mount(card('Cuenta Dos', '2626', true));
    await t.feature.open();
    expect((document.querySelector('label[for="category"]') as HTMLElement).textContent).toBe('Categoría *');
    expect((document.querySelector('label[for="resolution"]') as HTMLElement).textContent).toBe('Resolución *');
    expect(document.querySelector('button#category')).not.toBeNull();
    const area = document.querySelector('textarea#resolution') as HTMLTextAreaElement;
    expect(area.placeholder).toBe('Describa la resolución de la intervención...');
    expect(area.value).toBe('.');
  });

  test('escribir el número elige la categoría, las flechas la cambian, la lista se abre con Espacio y Esc la cierra sin cerrar la ventana', async () => {
    const cats = [{ id: 'c10', name: '10.Alarma' }, { id: 'c22', name: '22.Falsa Alerta' }, { id: 'c23', name: '23.Otra' }, { id: 'c90', name: '90 - Sin novedad' }];
    const t = setup({ categories: { status: 200, body: cats } });
    mount(card('Cuenta Dos', '2626', true));
    await t.feature.open();
    const picker = document.querySelector('.gv-closesel-picker') as HTMLSelectElement;
    const shown = () => document.querySelector('#category')!.textContent;
    expect(picker.value).toBe('c90');
    const ev1 = key({ key: '2' });
    expect(t.feature.onKey(ev1)).toBe(true);
    expect(ev1.defaultPrevented).toBe(true);
    t.feature.onKey(key({ key: '3' }));
    expect(picker.value).toBe('c23'); // «23» seguidos
    expect(document.querySelector('#category .gv-cs-code')!.textContent).toBe('23');
    expect(shown()).toContain('Otra');
    t.feature.onKey(key({ key: 'ArrowUp' }));
    expect(picker.value).toBe('c22');
    t.feature.onKey(key({ key: ' ' })); // abre la lista
    expect(document.querySelectorAll('.gv-closesel-opt')).toHaveLength(4);
    t.feature.onKey(key({ key: 'ArrowDown' }));
    expect(picker.value).toBe('c23');
    t.feature.onKey(key({ key: 'Escape' })); // cierra la lista, no la ventana
    expect(document.querySelector('.gv-closesel-menu')).toBeNull();
    expect(box()).not.toBeNull();
    // escribir en la resolución no se toca
    const area = document.querySelector('#resolution') as HTMLTextAreaElement;
    const typing = key({ key: '5' });
    Object.defineProperty(typing, 'target', { value: area });
    t.feature.onKey(typing);
    expect(typing.defaultPrevented).toBe(false);
    expect(picker.value).toBe('c23');
    t.feature.onKey(key({ key: 'Enter', ctrlKey: true }));
    await wait(60);
    expect(t.g.writes().find((w) => w.method === 'PATCH')!.body).toMatchObject({ categoryId: 'c23' });
  });

  test('el selector lista todas las categorías de Gavriel y trae la 90 elegida; se puede cambiar', async () => {
    const t = setup({ categories: { status: 200, body: [{ id: 'c10', name: '10 - Falsa' }, { id: 'c90', name: '90 - Sin novedad' }, { id: 'c99', name: '99 - Prueba' }] } });
    mount(card('Cuenta Dos', '2626', true));
    await t.feature.open();
    const picker = document.querySelector('.gv-closesel-picker') as HTMLSelectElement;
    expect([...picker.options].map((o) => o.value)).toEqual(['', 'c10', 'c90', 'c99']);
    expect(picker.value).toBe('c90');
    picker.value = 'c99';
    t.feature.onKey(key({ key: 'Enter', ctrlKey: true }));
    await wait(60);
    expect(t.g.writes().find((w) => w.method === 'PATCH')!.body).toMatchObject({ categoryId: 'c99' });
  });

  test('si algo falla a medias la ventana queda con el detalle y no suelta la selección', async () => {
    const t = setup({ patch: (id) => (id === 'int-id-0625' ? { status: 500 } : { status: 200 }) });
    mount(card('TITULAR FICTICIO (VV)', '0625', true), card('Cuenta Dos', '2626', true), card('Cuenta Tres', '2627', true), card('Cuenta Cuatro', '2628', true), card('Cuenta Cinco', '2629', true));
    await t.feature.open();
    t.feature.onKey(key({ key: 'Enter', ctrlKey: true }));
    await wait(80);
    expect(box()).not.toBeNull();
    expect(status()).toContain('#0625');
    expect(status()).toContain('500');
    expect(t.cleared()).toBe(0);
    expect(t.toasts.at(-1)).toContain('revisá la ventana');
    t.feature.onKey(key({ key: 'Enter', ctrlKey: true })); // «Listo» cierra la ventana
    expect(box()).toBeNull();
  });

  test('cada cuenta muestra su estado real antes de confirmar y se cierran todas, estén como estén', async () => {
    const t = setup({ states: { 'id-2626': 'in_progress', 'id-2627': 'observation' } });
    mount(card('TITULAR FICTICIO (VV)', '0625', true), card('Cuenta Dos', '2626', true), card('Cuenta Tres', '2627', true));
    await t.feature.open();
    const chips = [...document.querySelectorAll('.gv-cs-row')].map((r) => (r as HTMLElement).dataset.state + '|' + r.querySelector('.gv-cs-chip')!.textContent);
    expect(chips).toEqual(['ok|Nuevo · 2 eventos', 'ok|En intervención · 2 eventos', 'ok|En observación · 2 eventos']);
    expect(document.querySelector('.gv-closesel-go')!.textContent).toBe('Cerrar');
    t.feature.onKey(key({ key: 'Enter', ctrlKey: true }));
    await wait(80);
    expect(t.g.writes().filter((w) => w.method === 'PATCH').map((w) => w.path).sort()).toEqual(['/api/interventions/int-id-0625', '/api/interventions/int-id-2626', '/api/interventions/int-id-2627']);
    expect(box()).toBeNull();
    expect(t.toasts.at(-1)).toBe('Cerradas 3 cuentas');
  });

  test('una cuenta que no se pudo revisar no se cierra y el botón dice cuántas sí', async () => {
    const t = setup({ open: (id) => (id === 'id-2626' ? { status: 500 } : undefined) });
    mount(card('TITULAR FICTICIO (VV)', '0625', true), card('Cuenta Dos', '2626', true));
    await t.feature.open();
    expect(document.querySelector('.gv-closesel-go')!.textContent).toBe('Cerrar 1 de 2');
    expect(document.querySelectorAll('.gv-cs-row')[1]!.querySelector('.gv-cs-chip')!.textContent).toBe('No se pudo revisar');
    t.feature.onKey(key({ key: 'Enter', ctrlKey: true }));
    await wait(80);
    expect(t.g.writes().filter((w) => w.method === 'PATCH').map((w) => w.path)).toEqual(['/api/interventions/int-id-0625']);
    expect(t.toasts.at(-1)).toBe('Cerradas 1 cuenta · 1 omitida');
  });

  test('si ninguna se pudo revisar el botón dice que no hay nada para cerrar y no escribe', async () => {
    const t = setup({ open: () => ({ status: 500 }) });
    mount(card('Cuenta Dos', '2626', true));
    await t.feature.open();
    const go = document.querySelector('.gv-closesel-go') as HTMLButtonElement;
    expect(go.textContent).toBe('Nada para cerrar');
    expect(go.disabled).toBe(true);
    t.feature.onKey(key({ key: 'Enter', ctrlKey: true }));
    await wait();
    expect(status()).toContain('No se pudo revisar ninguna');
    expect(t.g.writes()).toHaveLength(0);
  });

  test('al abrir la ventana las cuentas y las categorías se leen juntas, livianas, y las categorías se reutilizan en la próxima apertura', async () => {
    const t = setup();
    mount(card('TITULAR FICTICIO (VV)', '0625', true), card('Cuenta Dos', '2626', true));
    await t.feature.open();
    expect(t.g.reads(/\/open$/)).toBe(2);
    expect(t.g.reads(/intervention-categories/)).toBe(1);
    expect(t.g.log.some((l) => /interventions\/account\/[^/]+$/.test(l.path))).toBe(false); // nunca la lista de megas
    t.feature.onKey(key({ key: 'Escape' }));
    await t.feature.open();
    expect(t.g.reads(/intervention-categories/)).toBe(1); // de la caché
    expect(t.g.reads(/\/open$/)).toBe(4); // las cuentas sí se vuelven a revisar
  });

  test('un clic en el fondo cancela la ventana (menos mientras cierra)', async () => {
    const t = setup();
    mount(card('Cuenta Dos', '2626', true));
    await t.feature.open();
    box()!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(box()).toBeNull();
    expect(t.g.writes()).toHaveLength(0);
  });
});
