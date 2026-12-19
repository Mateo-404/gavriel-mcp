import { describe, expect, test } from 'bun:test';
import { ACCOUNT_MAX_AGE_MS, LIVE_MAX_AGE_MS, LiveVersions, SOCKET_ALIVE_MS, STORM_MAX_AGE_MS, STORM_NOTICES, STORM_REQUESTS, STORM_WINDOW_MS, accountDetailOf, canReuse, canReuseAccount, liveAccountOf, parseFrame } from '../src/shared/live-cache';

describe('avisos del socket', () => {
  test('lee el nombre y la cuenta de los formatos reales', () => {
    expect(parseFrame('42["events-update",{"type":"x","event":{"id":"e1","accountId":"A1","currentStatus":"p"},"accountId":"A1"}]')).toEqual({ name: 'events-update', accountId: 'A1' });
    expect(parseFrame('42["pending-events-update",{"type":"refresh"}]')).toEqual({ name: 'pending-events-update', accountId: null });
    expect(parseFrame('42/monitoring,["new-event",{"event":{"accountId":"B2"}}]')).toEqual({ name: 'new-event', accountId: 'B2' });
    expect(parseFrame('4217["intervention-update",{"intervention":{"accountId":"C3"}}]')).toEqual({ name: 'intervention-update', accountId: 'C3' });
  });

  test('ante cualquier duda, sin cuenta (= puede tocar a todas)', () => {
    expect(parseFrame('42["events-update",{"accountId":"A1","event":{"accountId":"Z9"}}]')?.accountId).toBeNull(); // dos cuentas distintas
    expect(parseFrame('42["x",{"accountId":123}]')?.accountId).toBeNull();
    expect(parseFrame('42["x"]')?.accountId).toBeNull();
    expect(parseFrame('2')).toBeNull(); // ping
    expect(parseFrame('42{roto')).toBeNull();
    expect(parseFrame(new ArrayBuffer(4))).toBeNull();
  });
});

describe('qué pedidos entran', () => {
  test('solo eventos de una cuenta y su intervención abierta', () => {
    expect(liveAccountOf('/api/events?page=1&limit=25&accountId=A1&excludeOperationalEvents=true')).toBe('A1');
    expect(liveAccountOf('https://app.gavriel.com.ar/api/interventions/account/A1/open')).toBe('A1');
    expect(liveAccountOf('/api/events?page=1&limit=25')).toBeNull(); // pantalla Eventos: nunca
    expect(liveAccountOf('/api/interventions/account/A1')).toBeNull();
    expect(liveAccountOf('/api/accounts/A1')).toBeNull();
    expect(liveAccountOf('https://otro.com/api/events?accountId=A1')).toBeNull();
  });
});

describe('reutilizar solo si nada pudo cambiar', () => {
  const entry = (stamp: string, at = 0) => ({ stamp, at, status: 200, statusText: 'OK', text: '[]', headers: '' });

  test('un aviso de OTRA cuenta no invalida; uno de ESTA o uno sin cuenta, sí', () => {
    const v = new LiveVersions();
    v.alive(0);
    const s = v.stamp('A1');
    v.bump('B2');
    expect(canReuse(entry(s), v.stamp('A1'), v.isAlive(1), 1)).toBe(true);
    v.bump('A1');
    expect(canReuse(entry(s), v.stamp('A1'), v.isAlive(1), 1)).toBe(false);
    const s2 = v.stamp('A1');
    v.bump(null);
    expect(canReuse(entry(s2), v.stamp('A1'), v.isAlive(1), 1)).toBe(false);
  });

  test('sin socket vivo o con más de 60 s, siempre se pide de verdad', () => {
    const v = new LiveVersions();
    expect(canReuse(entry(v.stamp('A1')), v.stamp('A1'), v.isAlive(0), 0)).toBe(false); // nunca habló
    v.alive(1000);
    expect(canReuse(entry(v.stamp('A1'), 1000), v.stamp('A1'), v.isAlive(1000 + SOCKET_ALIVE_MS), 1000 + SOCKET_ALIVE_MS)).toBe(false);
    expect(canReuse(entry(v.stamp('A1'), 0), v.stamp('A1'), true, LIVE_MAX_AGE_MS)).toBe(false);
    expect(canReuse(undefined, v.stamp('A1'), true, 1)).toBe(false);
  });
});

describe('ficha de la cuenta', () => {
  test('solo /api/accounts/<id con dígitos>, sin consulta ni subrutas', () => {
    expect(accountDetailOf('/api/accounts/cl08cs7prs6mduexna7')).toBe('cl08cs7prs6mduexna7');
    expect(accountDetailOf('https://app.gavriel.com.ar/api/accounts/abc123')).toBe('abc123');
    expect(accountDetailOf('/api/accounts/map-markers')).toBeNull();
    expect(accountDetailOf('/api/accounts/technical-companies')).toBeNull();
    expect(accountDetailOf('/api/accounts/abc123?x=1')).toBeNull();
    expect(accountDetailOf('/api/accounts/abc123/contact')).toBeNull();
    expect(accountDetailOf('/api/accounts?limit=100')).toBeNull();
    expect(accountDetailOf('https://otro.com/api/accounts/abc123')).toBeNull();
  });

  test('avisos sin cuenta o de otra cuenta no la invalidan; uno de esa cuenta, un corte o el tiempo sí', () => {
    const v = new LiveVersions();
    v.alive(0);
    const entry = { stamp: v.stampAccount('a1'), at: 0, status: 200, statusText: 'OK', text: '{}', headers: '' };
    v.bump(null);
    v.bump('b2');
    expect(canReuseAccount(entry, v.stampAccount('a1'), true, 1000)).toBe(true);
    expect(canReuseAccount(entry, v.stampAccount('a1'), false, 1000)).toBe(false); // socket caído
    expect(canReuseAccount(entry, v.stampAccount('a1'), true, ACCOUNT_MAX_AGE_MS)).toBe(false);
    v.bump('a1');
    expect(canReuseAccount(entry, v.stampAccount('a1'), true, 1000)).toBe(false);
    const again = { ...entry, stamp: v.stampAccount('a1') };
    v.drop();
    expect(canReuseAccount(again, v.stampAccount('a1'), true, 1000)).toBe(false);
  });
});

describe("tormenta de eventos de una cuenta", () => {
  const entry = (stamp: string, at = 0) => ({ stamp, at, status: 200, statusText: "OK", text: "[]", headers: "" });

  test('tormenta de una cuenta: la copia de menos de 4 s se reutiliza aunque lleguen avisos propios', () => {
    const v = new LiveVersions();
    v.alive(0);
    const s = v.stamp('A1');
    for (let i = 0; i < STORM_NOTICES; i++) v.bump('A1', 100 * i);
    const now = 1000;
    expect(v.isStorm('A1', now)).toBe(true);
    expect(canReuse(entry(s, 0), v.stamp('A1'), true, now, false)).toBe(false); // sin tormenta, un aviso propio invalida
    expect(canReuse(entry(s, 0), v.stamp('A1'), true, now, true)).toBe(true);
    expect(canReuse(entry(s, 0), v.stamp('A1'), true, STORM_MAX_AGE_MS, true)).toBe(false); // a los 4 s se pide de verdad
    expect(v.isStorm('B2', now)).toBe(false); // otra cuenta: no
  });

  test('en tormenta, los avisos SIN cuenta (pending-events-update) no invalidan; un corte del socket sí', () => {
    const v = new LiveVersions();
    v.alive(0);
    const s = v.stamp('A1');
    for (let i = 0; i < STORM_NOTICES; i++) v.bump('A1', 100 * i), v.bump(null, 100 * i);
    expect(canReuse(entry(s, 0), v.stamp('A1'), true, 700, true)).toBe(true);
    expect(canReuse(entry(s, 0), v.stamp('A1'), true, 700, false)).toBe(false); // sin tormenta, sí invalidan
    v.drop();
    expect(canReuse(entry(s, 0), v.stamp('A1'), true, 700, true)).toBe(false);
  });

  test('la tormenta se apaga sola cuando pasa la ventana', () => {
    const v = new LiveVersions();
    for (let i = 0; i < STORM_NOTICES; i++) v.bump('A1', 100 * i);
    expect(v.isStorm('A1', 1000)).toBe(true);
    expect(v.isStorm('A1', 100 * STORM_NOTICES + STORM_WINDOW_MS)).toBe(false);
    v.bump('A1', 20_000); // un aviso suelto después de la calma no la reactiva
    expect(v.isStorm('A1', 20_000)).toBe(false);
  });

  test('también es tormenta si la página repite los pedidos de la cuenta (sin avisos propios)', () => {
    const v = new LiveVersions();
    for (let i = 0; i < STORM_REQUESTS - 1; i++) v.request('A1', 500 * i);
    expect(v.isStorm('A1', 3000)).toBe(false);
    v.request('A1', 3000);
    expect(v.isStorm('A1', 3000)).toBe(true);
    expect(v.isStorm('B2', 3000)).toBe(false);
    expect(v.isStorm('A1', 3000 + STORM_WINDOW_MS + 1)).toBe(false);
  });
});
