import { describe, expect, test } from 'bun:test';
import { DEFAULT_EVENTS_TEMPLATE, PREFETCH_EVERY_MS, PrefetchPlan, eventsTemplateOf, nextEventsPage, prefetchPaths, rankPending } from '../src/shared/account-prefetch';

const item = (id: string, at: string, status: string | null = null) => ({
  account: { id, name: 'X' },
  events_by_code: { c1: { last_event: { receivedAt: at }, count: 1 } },
  intervention: status ? { currentStatus: status } : null,
});

describe('precarga de las cuentas más urgentes', () => {
  test('primero las que no están en observación, y dentro la del evento más reciente', () => {
    const body = { data: [item('cobs1', '2026-12-19T15:00:00Z', 'observation'), item('cold1', '2026-12-19T10:00:00Z'), item('cnew1', '2026-12-19T14:00:00Z', 'in_progress')] };
    expect(rankPending(body)).toEqual(['cnew1', 'cold1', 'cobs1']);
    expect(rankPending(body, 2)).toEqual(['cnew1', 'cold1']);
  });

  test('respuesta rara o ids sospechosos: no se precarga nada de eso', () => {
    expect(rankPending(null)).toEqual([]);
    expect(rankPending({ data: [{ account: { id: '../x' } }, { account: {} }, 5] })).toEqual([]);
  });

  test('pide la ficha, la intervención abierta y los eventos, con el mismo molde que la página', () => {
    expect(prefetchPaths('cabc1')).toEqual(['/api/accounts/cabc1', '/api/interventions/account/cabc1/open', DEFAULT_EVENTS_TEMPLATE.replace('{id}', 'cabc1')]);
    const tpl = eventsTemplateOf('https://app.gavriel.com.ar/api/events?page=1&limit=20&accountId=cxyz9&excludeOperationalEvents=true')!;
    expect(tpl).toBe('/api/events?page=1&limit=20&accountId={id}&excludeOperationalEvents=true');
    expect(prefetchPaths('cabc1', tpl)[2]).toBe('/api/events?page=1&limit=20&accountId=cabc1&excludeOperationalEvents=true');
    expect(eventsTemplateOf('/api/events?page=2&accountId=cxyz9')).toBeNull(); // «cargar más» no es el molde
    expect(eventsTemplateOf('https://otro.com/api/events?page=1&accountId=cxyz9')).toBeNull();
    expect(prefetchPaths('a/b')).toEqual([]);
  });

  test('cada cuenta como mucho una vez cada 2 minutos', () => {
    const plan = new PrefetchPlan();
    expect(plan.due(['ca1', 'cb2'], 0)).toEqual(['ca1', 'cb2']);
    expect(plan.due(['ca1', 'cc3'], 1000)).toEqual(['cc3']);
    expect(plan.due(['ca1'], PREFETCH_EVERY_MS)).toEqual(['ca1']);
  });

  test('página siguiente solo cuando ya se está cargando más, con tope', () => {
    expect(nextEventsPage('/api/events?page=2&limit=50&accountId=cabc1')).toBe('/api/events?page=3&limit=50&accountId=cabc1');
    expect(nextEventsPage('/api/events?limit=50&page=12&accountId=cabc1&x=1')).toBe('/api/events?limit=50&page=13&accountId=cabc1&x=1');
    expect(nextEventsPage('/api/events?page=1&accountId=cabc1')).toBeNull();
    expect(nextEventsPage('/api/events?page=40&accountId=cabc1')).toBeNull();
    expect(nextEventsPage('/api/events?page=3')).toBeNull();
  });
});
