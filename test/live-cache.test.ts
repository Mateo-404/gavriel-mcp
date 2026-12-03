import { describe, expect, test } from 'bun:test';
import { LIVE_MAX_AGE_MS, LiveVersions, SOCKET_ALIVE_MS, canReuse, liveAccountOf, parseFrame } from '../src/shared/live-cache';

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
