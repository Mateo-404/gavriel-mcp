import { describe, expect, test } from 'bun:test';
import { alive, guard, hasForeignChange, isOwnNode, watchDom } from '../../src/content/runtime';
import { until } from '../until';

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

describe('runtime (DOM)', () => {
  test('reconoce lo que dibuja la extensión', () => {
    document.body.innerHTML = '<kbd data-gv-hint="">x</kbd><div class="gv-callcard"><b>a</b></div><p id="p">hola</p>';
    expect(isOwnNode(document.querySelector('kbd')!)).toBe(true);
    expect(isOwnNode(document.querySelector('.gv-callcard b')!)).toBe(true);
    expect(isOwnNode(document.getElementById('p')!)).toBe(false);
  });

  test('hasForeignChange ignora cambios propios y detecta los de la página', () => {
    document.body.innerHTML = '<kbd id="k" data-gv-hint=""></kbd><p id="p"></p>';
    const own = document.getElementById('k')!;
    const page = document.getElementById('p')!;
    const rec = (target: Node, added: Node[]): MutationRecord =>
      ({ type: 'childList', target, addedNodes: added, removedNodes: [] }) as unknown as MutationRecord;
    expect(hasForeignChange([rec(own, [document.createTextNode('x')])])).toBe(false);
    expect(hasForeignChange([rec(document.body, [own])])).toBe(false);
    expect(hasForeignChange([rec(page, [document.createElement('i')])])).toBe(true);
  });

  test('la mascota, el reproductor, el buscador y la ronda son propios: redibujarlos no despierta al observador', () => {
    document.body.innerHTML =
      '<div class="layout-topbar"><div class="gv-mascot"><div class="gv-claude"><svg id="frame"></svg></div></div><div class="gv-media"><span id="eq"></span></div></div>' +
      '<div class="gv-asearch"><button id="row"></button></div><div class="gv-incoming"></div>' +
      '<div class="card"><input class="gv-round-check" id="chk"><div class="gv-round-bar"><span id="txt"></span></div></div><p id="p"></p>';
    const rec = (target: Node, added: Node[] = [], removed: Node[] = []): MutationRecord =>
      ({ type: 'childList', target, addedNodes: added, removedNodes: removed }) as unknown as MutationRecord;
    const el = (id: string): Node => document.getElementById(id)!;
    // cada cuadro de la mascota (innerHTML del svg) y cada tic del reproductor
    expect(hasForeignChange([rec(el('frame'), [document.createElementNS('http://www.w3.org/2000/svg', 'g')], [document.createElementNS('http://www.w3.org/2000/svg', 'g')])])).toBe(false);
    expect(hasForeignChange([rec(el('eq'), [document.createTextNode('1:23')])])).toBe(false);
    expect(hasForeignChange([rec(el('row'), [document.createTextNode('Cuenta')])])).toBe(false);
    expect(hasForeignChange([rec(el('txt'), [document.createTextNode('Ronda 1 de 2')])])).toBe(false);
    // la tilde que agrega la ronda dentro de una tarjeta de Gavriel
    expect(hasForeignChange([rec(document.querySelector('.card')!, [el('chk')])])).toBe(false);
    // lo de la página sigue contando
    expect(hasForeignChange([rec(el('p'), [document.createElement('i')])])).toBe(true);
    expect(hasForeignChange([rec(document.querySelector('.layout-topbar')!, [document.createElement('div')])])).toBe(true);
  });

  test('guard aísla los errores y alive() sigue en pie', () => {
    expect(alive()).toBe(true);
    const run = guard('prueba', () => {
      throw new Error('boom');
    });
    expect(() => run()).not.toThrow();
  });

  test('watchDom: cambios de la página disparan una sola pasada agrupada', async () => {
    document.body.innerHTML = '<div id="root"></div>';
    let runs = 0;
    const stop = watchDom(() => runs++, { delayMs: 20, fallbackMs: 60_000 });
    await sleep(60);
    const base = runs;
    const root = document.getElementById('root')!;
    for (let i = 0; i < 50; i++) root.append(document.createElement('i'));
    await sleep(80);
    expect(runs - base).toBe(1);
    stop();
  });

  test('watchDom: varios suscriptores comparten el observador y cada uno recibe sus avisos', async () => {
    document.body.innerHTML = '<div id="root"></div>';
    let a = 0;
    let b = 0;
    const stopA = watchDom(() => a++, { delayMs: 10, fallbackMs: 60_000 });
    const stopB = watchDom(() => b++, { delayMs: 30, fallbackMs: 60_000 });
    await sleep(80);
    const [a0, b0] = [a, b];
    document.getElementById('root')!.append(document.createElement('i'));
    await sleep(100);
    expect([a - a0, b - b0]).toEqual([1, 1]);
    stopA();
    stopB();
  });

  test('watchDom con `routes`: no corre en otras pantallas, y sí cuando la ruta coincide', async () => {
    document.body.innerHTML = '<div id="root"></div>';
    let panel = 0;
    let account = 0;
    // la ruta de los tests es /monitoring-panel
    const stopPanel = watchDom(() => panel++, { delayMs: 10, fallbackMs: 60_000, routes: /^\/monitoring-panel$/, name: 'panel' });
    const stopAccount = watchDom(() => account++, { delayMs: 10, fallbackMs: 60_000, routes: /^\/monitoring-panel\/account-analysis/, name: 'cuenta' });
    await sleep(60);
    const [p0, a0] = [panel, account];
    document.getElementById('root')!.append(document.createElement('i'));
    await sleep(80);
    expect(panel - p0).toBe(1);
    expect(account - a0).toBe(0); // en el panel el suscriptor de la cuenta no despierta
    expect(account).toBe(0);
    stopPanel();
    stopAccount();
  });

  test('cada suscriptor tiene su propio respaldo (el primero ya no se lo impone a los demás)', async () => {
    document.body.innerHTML = '<div id="root"></div>';
    const nav = (window as { navigation?: unknown }).navigation;
    (window as { navigation?: unknown }).navigation = undefined; // como Firefox: sondeo propio
    try {
      let fast = 0;
      let slow = 0;
      const stopFast = watchDom(() => fast++, { delayMs: 1, fallbackMs: 25, name: 'rapido' });
      const stopSlow = watchDom(() => slow++, { delayMs: 1, fallbackMs: 60_000, name: 'lento' });
      await sleep(150);
      expect(fast).toBeGreaterThanOrEqual(3); // su sondeo corre
      expect(slow).toBe(1); // solo la pasada inicial: el sondeo rápido del otro no lo despierta
      stopFast();
      stopSlow();
    } finally {
      (window as { navigation?: unknown }).navigation = nav;
    }
  });

  test('la medición (data-gv-perfon) separa las pasadas por suscriptor', async () => {
    document.body.innerHTML = '<div id="root"></div>';
    document.documentElement.setAttribute('data-gv-perfon', '');
    const stop = watchDom(() => {}, { delayMs: 1, fallbackMs: 60_000, name: 'medido' });
    await until(() => (document.documentElement.getAttribute('data-gv-perf') ?? '').includes('medido')); // con la máquina cargada 40 ms no alcanzaban
    stop();
    document.documentElement.removeAttribute('data-gv-perfon');
    expect(document.documentElement.getAttribute('data-gv-perf')).toMatch(/^\d+ pasadas · [\d.]+ ms · máx [\d.]+ ms · .*medido \d+\/[\d.]+ ms/);
    document.documentElement.removeAttribute('data-gv-perf');
  });
});
