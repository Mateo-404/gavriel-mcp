import { expect, test } from 'bun:test';
import { ALARM_WINDOW_MS, AlarmGate } from '../src/shared/alarm-gate';

const acc = (id: string, ...groups: [string, number][]) => ({ accountId: id, accountName: '', accountNumber: '', groups: groups.map(([code, count]) => ({ code, name: '', count, zone: '' })) });

test('sin datos suena siempre; con datos, solo en la ventana posterior a un evento nuevo', () => {
  const g = new AlarmGate();
  expect(g.allow(0)).toBe(true); // ante la duda, suena
  g.observe([acc('a', ['E130', 1])], 1000); // primera respuesta: lo que había suena una vez
  expect(g.allow(1000 + ALARM_WINDOW_MS - 1)).toBe(true);
  expect(g.allow(1000 + ALARM_WINDOW_MS)).toBe(false);
  g.observe([acc('a', ['E130', 1])], 60_000); // lo mismo de nuevo: no abre la ventana
  expect(g.allow(60_001)).toBe(false);
  g.observe([acc('a', ['E130', 2])], 70_000); // otro evento del mismo tipo
  expect(g.allow(70_001)).toBe(true);
  g.observe([acc('a', ['E130', 2]), acc('b', ['E301', 1])], 200_000); // cuenta nueva
  expect(g.allow(200_001)).toBe(true);
  g.observe([acc('b', ['E301', 1])], 300_000); // se atendió una: no es nuevo
  expect(g.allow(300_001)).toBe(false);
});
