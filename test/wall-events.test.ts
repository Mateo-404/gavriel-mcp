import { describe, expect, test } from 'bun:test';
import type { AccountEvent } from '../src/shared/account-events';
import { eventLine, eventTone, freshEvents, pendingText } from '../src/shared/wall-events';

const ev = (id: string, at: number, status = 'pending', extra: Partial<AccountEvent> = {}): AccountEvent => ({ id, interventionId: '', type: 'BUR', code: 'E130', status, zone: null, ref: '', user: '', device: '', at, ...extra });

describe('eventos nuevos en la pared de cámaras', () => {
  test('solo los abiertos que no se vieron, del más viejo al más nuevo; cada uno una sola vez', () => {
    const seen = new Set<string>();
    expect(freshEvents([ev('a', 1)], seen).map((e) => e.id)).toEqual(['a']);
    expect(freshEvents([ev('c', 3), ev('b', 2), ev('a', 1), ev('x', 4, 'processed')], seen).map((e) => e.id)).toEqual(['b', 'c']);
    expect(freshEvents([ev('c', 3), ev('b', 2)], seen)).toEqual([]);
  });

  test('tono: alarmas en rojo, armado/desarmado neutro, fallas en ámbar', () => {
    expect(eventTone('BUR')).toBe('alarm');
    expect(eventTone('opn')).toBe('info');
    expect(eventTone('LOW')).toBe('trouble');
  });

  test('línea corta con hora, nombre y zona; contador en singular y plural', () => {
    const at = new Date(2026, 11, 16, 2, 9).getTime();
    expect(eventLine(ev('a', at, 'pending', { label: 'Alarma de robo', zone: { code: '3', name: 'Living' } }))).toBe('02:09 · Alarma de robo · Zona 3 Living');
    expect(eventLine(ev('a', 0, 'pending', { ref: '5' }))).toBe('BUR · N.º 5');
    expect(pendingText(1)).toBe('1 evento pendiente');
    expect(pendingText(3)).toBe('3 eventos pendientes');
  });
});
