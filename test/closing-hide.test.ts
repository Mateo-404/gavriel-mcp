import { describe, expect, test } from 'bun:test';
import { type Hidden, filterClosed, isCloseWrite, newestByAccount } from '../src/shared/closing-hide';

const item = (id: string, at: string) => ({ account: { id, name: id }, events_by_code: { E130: { code: { code: 'E130' }, count: 1, last_event: { receivedAt: at } } } });
const T = '2026-12-19T10:00:00.000Z';
const base = Date.parse(T);

describe('cuenta recién cerrada', () => {
  test('se saca mientras no traiga eventos nuevos', () => {
    const hidden = new Map<string, Hidden>([['A', { base, until: 1e15 }]]);
    const out = filterClosed({ data: [item('A', T), item('B', T)] }, hidden, 0) as { data: unknown[] };
    expect(out.data).toHaveLength(1);
    expect(hidden.has('A')).toBe(true);
  });
  test('un evento nuevo la vuelve a mostrar y deja de ocultarse', () => {
    const hidden = new Map<string, Hidden>([['A', { base, until: 1e15 }]]);
    expect(filterClosed([item('A', '2026-12-19T10:00:01.000Z')], hidden, 0)).toBeNull();
    expect(hidden.size).toBe(0);
  });
  test('se olvida cuando el servidor ya no la trae o vence', () => {
    const hidden = new Map<string, Hidden>([['A', { base, until: 1e15 }]]);
    expect(filterClosed([item('B', T)], hidden, 0)).toBeNull();
    expect(hidden.size).toBe(0);
    const old = new Map<string, Hidden>([['A', { base, until: 10 }]]);
    expect(filterClosed([item('A', T)], old, 11)).toBeNull();
  });
  test('detecta el cierre y lee la hora más nueva', () => {
    expect(isCloseWrite('PATCH', '/api/interventions/x1', '{"currentStatus":"closed","resolution":"ok"}')).toBe(true);
    expect(isCloseWrite('PATCH', '/api/interventions/x1', '{"currentStatus":"observation"}')).toBe(false);
    expect(isCloseWrite('POST', '/api/interventions/bulk-transition', '{"currentStatus":"closed"}')).toBe(false);
    expect(newestByAccount([item('A', T)]).get('A')).toBe(base);
  });
});
