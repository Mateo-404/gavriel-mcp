import { afterEach, describe, expect, test } from 'bun:test';
import {
  type ActionCall,
  type ActionReply,
  type SelectedAccount,
  closeAccounts,
  createCloseSelected,
  loadCategory,
  readSelection,
} from '../../src/content/close-selected';

const wait = (ms = 30): Promise<void> => new Promise((r) => setTimeout(r, ms));
const noSleep = (): Promise<void> => Promise.resolve();
/** El reloj de los tests: una intervención «creada ahora» tiene este createdAt. */
const NOW = Date.parse('2026-11-28T10:00:00Z');
const iso = (ms: number): string => new Date(ms).toISOString();

const INDEX: Record<string, { id: string; number: string; name: string }> = {
  '0625': { id: 'id-0625', number: '0625', name: 'TITULAR FICTICIO (VV)' },
  '2626': { id: 'id-2626', number: '2626', name: 'Cuenta Dos' },
  '2627': { id: 'id-2627', number: '2627', name: 'Cuenta Tres' },
};
const byNumber = (n: string) => INDEX[n] ?? null;

/** Una tarjeta como la dibuja Gavriel: el nombre es texto directo del título y el número va en su span. */
const card = (name: string, number: string, selected: boolean): string =>
  `<div class="monitoring-panel-event-card ${selected ? 'monitoring-panel-event-card-selected' : ''}">` +
  `<div class="monitoring-panel-card-header"><span class="monitoring-panel-card-title flex"><span class="inline-flex"><button role="checkbox"></button></span>${name}<span class="font-normal text-muted-foreground">${number}</span></span>` +
  '<div><span class="monitoring-panel-card-priority-tag">ARM</span></div></div></div>';

const mount = (...cards: string[]): void => void (document.body.innerHTML = cards.join(''));
afterEach(() => (document.body.innerHTML = ''));

/** Gavriel de mentira: guarda cada pedido y contesta según el guion. */
function fakeGavriel(over: { transition?: ActionReply; interventions?: (id: string) => ActionReply; patch?: (id: string) => ActionReply; categories?: ActionReply } = {}) {
  const log: { method: string; path: string; body?: unknown }[] = [];
  const open = (id: string): ActionReply => ({ status: 200, body: [{ id: `int-${id}`, closedAt: null, currentStatus: 'in_progress', createdAt: iso(NOW + 2_000) }] });
  const call: ActionCall = async (request) => {
    const { method, path, body } = request as { method: string; path: string; body?: unknown };
    log.push({ method, path, ...(body !== undefined ? { body } : {}) });
    if (path === '/api/intervention-categories/active') return over.categories ?? { status: 200, body: [{ id: 'c10', name: '10 - Falsa' }, { id: 'c90', name: '90 - Sin novedad' }] };
    if (path === '/api/interventions/bulk-transition') return over.transition ?? { status: 200, body: { successCount: 3, errorCount: 0, message: '3 cuentas movidas' } };
    const account = /\/api\/interventions\/account\/(.+)$/.exec(path);
    if (account) return (over.interventions ?? open)(account[1]!);
    const target = /\/api\/interventions\/(.+)$/.exec(path);
    if (target && method === 'PATCH') return (over.patch ?? (() => ({ status: 200, body: {} })))(target[1]!);
    return null;
  };
  return { call, log, writes: () => log.filter((l) => l.method !== 'GET') };
}

const accounts = (...numbers: string[]): SelectedAccount[] => numbers.map((n) => INDEX[n]!);
const category = { id: 'c90', name: '90 - Sin novedad' };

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

describe('cierre de las cuentas (closeAccounts)', () => {
  test('hace lo mismo que la página, en orden: «En intervención» para todas y por cada cuenta leer su intervención y cerrarla', async () => {
    const g = fakeGavriel();
    const report = await closeAccounts(g.call, accounts('0625', '2626'), category, '.', undefined, noSleep, () => NOW);
    expect(g.log.map((l) => `${l.method} ${l.path}`)).toEqual([
      'POST /api/interventions/bulk-transition',
      'GET /api/interventions/account/id-0625',
      'PATCH /api/interventions/int-id-0625',
      'GET /api/interventions/account/id-2626',
      'PATCH /api/interventions/int-id-2626',
    ]);
    expect(g.log[0]!.body).toEqual({ accountIds: ['id-0625', 'id-2626'], targetStatus: 'in_progress' });
    expect(g.log[2]!.body).toEqual({ currentStatus: 'closed', categoryId: 'c90', resolution: '.' });
    expect(report.results.map((r) => r.outcome)).toEqual(['cerrada', 'cerrada']);
    expect(report.transitioned).toBe(true);
  });

  test('si no se puede pasar a «En intervención», no se cierra nada y se dice', async () => {
    const g = fakeGavriel({ transition: { status: 500 } });
    const report = await closeAccounts(g.call, accounts('0625', '2626'), category, '.', undefined, noSleep, () => NOW);
    expect(g.log).toHaveLength(1);
    expect(report.transitioned).toBe(false);
    expect(report.results.every((r) => r.outcome === 'no-intentada')).toBe(true);
    expect(report.message).toContain('No se cerró nada');
  });

  test('si una cuenta falla al cerrar, se corta ahí: las anteriores quedan cerradas y las siguientes no se tocan', async () => {
    const g = fakeGavriel({ patch: (id) => (id === 'int-id-2626' ? { status: 409, body: { message: 'ya cerrada' } } : { status: 200 }) });
    const report = await closeAccounts(g.call, accounts('0625', '2626', '2627'), category, '.', undefined, noSleep, () => NOW);
    expect(report.results.map((r) => r.outcome)).toEqual(['cerrada', 'fallo', 'no-intentada']);
    expect(report.results[1]!.detail).toContain('409');
    expect(report.results[1]!.detail).toContain('ya cerrada');
    expect(report.results[1]!.detail).toContain('En intervención');
    expect(g.writes().filter((w) => w.method === 'PATCH')).toHaveLength(2); // la tercera ni se intentó
    expect(g.log.some((l) => l.path.endsWith('id-2627'))).toBe(false);
  });

  test('una cuenta sin una única intervención abierta se omite sin tocarla y se sigue con las demás', async () => {
    const g = fakeGavriel({
      interventions: (id) =>
        id === 'id-2626'
          ? { status: 200, body: [{ id: 'a', closedAt: null, currentStatus: 'in_progress', createdAt: iso(NOW) }, { id: 'b', closedAt: null, currentStatus: 'in_progress', createdAt: iso(NOW) }] } // dos abiertas
          : { status: 200, body: [{ id: `int-${id}`, closedAt: null, currentStatus: 'in_progress', createdAt: iso(NOW + 1_000) }] },
    });
    const report = await closeAccounts(g.call, accounts('0625', '2626', '2627'), category, '.', undefined, noSleep, () => NOW);
    expect(report.results.map((r) => r.outcome)).toEqual(['cerrada', 'omitida', 'cerrada']);
    expect(g.writes().filter((w) => w.method === 'PATCH').map((w) => w.path)).toEqual(['/api/interventions/int-id-0625', '/api/interventions/int-id-2627']);
  });

  test('una intervención abierta de antes (tuya o de otro operador) no se cierra: se omite y se avisa', async () => {
    const g = fakeGavriel({
      interventions: (id) =>
        id === 'id-2626'
          ? { status: 200, body: [{ id: 'vieja', closedAt: null, currentStatus: 'in_progress', createdAt: iso(NOW - 3 * 3_600_000) }] } // abierta hace 3 horas
          : { status: 200, body: [{ id: `int-${id}`, closedAt: null, currentStatus: 'in_progress', createdAt: iso(NOW + 1_000) }] },
    });
    const report = await closeAccounts(g.call, accounts('0625', '2626', '2627'), category, '.', undefined, noSleep, () => NOW);
    expect(report.results.map((r) => r.outcome)).toEqual(['cerrada', 'omitida', 'cerrada']);
    expect(report.results[1]!.detail).toContain('desde antes');
    expect(g.writes().some((w) => w.path === '/api/interventions/vieja')).toBe(false); // jamás se la toca
  });

  test('un reloj de esta computadora atrasado hasta 5 minutos no impide cerrar lo recién creado, y uno muy atrasado se frena', async () => {
    const created = iso(NOW - 4 * 60_000);
    const ok = fakeGavriel({ interventions: (id) => ({ status: 200, body: [{ id: `int-${id}`, closedAt: null, currentStatus: 'in_progress', createdAt: created }] }) });
    expect((await closeAccounts(ok.call, accounts('0625'), category, '.', undefined, noSleep, () => NOW)).results[0]!.outcome).toBe('cerrada');
    const tooOld = fakeGavriel({ interventions: (id) => ({ status: 200, body: [{ id: `int-${id}`, closedAt: null, currentStatus: 'in_progress', createdAt: iso(NOW - 6 * 60_000) }] }) });
    expect((await closeAccounts(tooOld.call, accounts('0625'), category, '.', undefined, noSleep, () => NOW)).results[0]!.outcome).toBe('omitida');
    const noDate = fakeGavriel({ interventions: (id) => ({ status: 200, body: [{ id: `int-${id}`, closedAt: null, currentStatus: 'in_progress' }] }) });
    expect((await closeAccounts(noDate.call, accounts('0625'), category, '.', undefined, noSleep, () => NOW)).results[0]!.outcome).toBe('omitida'); // sin fecha no se adivina
  });

  test('si la página no contesta o no hay sesión lo dice claro', async () => {
    const none = await closeAccounts(async () => null, accounts('0625'), category, '.', undefined, noSleep, () => NOW);
    expect(none.message).toContain('no hubo respuesta');
    const noSession = await closeAccounts(async () => ({ status: 0, error: 'sin-sesion' }), accounts('0625'), category, '.', undefined, noSleep, () => NOW);
    expect(noSession.message).toContain('sin sesión');
  });

  test('la categoría se lee antes de escribir: falta, o hay dos «90», y no se avanza', async () => {
    expect(await loadCategory(fakeGavriel().call)).toEqual({ category: { id: 'c90', name: '90 - Sin novedad' } });
    const missing = await loadCategory(fakeGavriel({ categories: { status: 200, body: [{ id: 'c1', name: '10 - Falsa' }] } }).call);
    expect('error' in missing && missing.error).toContain('90');
    const failing = await loadCategory(fakeGavriel({ categories: { status: 401 } }).call);
    expect('error' in failing && failing.error).toContain('401');
  });
});

describe('la ventana de confirmación', () => {
  const key = (init: KeyboardEventInit): KeyboardEvent => new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
  const setup = (over: Parameters<typeof fakeGavriel>[0] = {}) => {
    const g = fakeGavriel(over);
    const toasts: string[] = [];
    let cleared = 0;
    const feature = createCloseSelected({ call: g.call, byNumber, toast: (m) => toasts.push(m), clearSelection: () => void cleared++, sleep: noSleep, now: () => NOW });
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
    expect(t.feature.onKey(key({ key: 'Tab' }))).toBe(true);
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
    expect(Number(area.rows)).toBe(4);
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
    expect(shown()).toContain('23.Otra');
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

  test('si algo falla a medias lo muestra por cuenta y no suelta la selección', async () => {
    const t = setup({ patch: (id) => (id === 'int-id-2626' ? { status: 500 } : { status: 200 }) });
    mount(card('TITULAR FICTICIO (VV)', '0625', true), card('Cuenta Dos', '2626', true), card('Cuenta Tres', '2627', true));
    await t.feature.open();
    t.feature.onKey(key({ key: 'Enter', ctrlKey: true }));
    await wait(60);
    expect(status()).toContain('1 de 3 cerradas');
    expect(status()).toContain('✔ #0625');
    expect(status()).toContain('✘ #2626');
    expect(status()).toContain('· #2627');
    expect(t.cleared()).toBe(0);
    expect(t.toasts.at(-1)).toContain('revisá la ventana');
  });
});
