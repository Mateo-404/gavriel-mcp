import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import { BURST_MS, BurstTable, burstMode, burstPath } from '../src/shared/burst-cache';
import { classifyUrl } from '../src/shared/gavriel-data';

const resp = { status: 200, statusText: 'OK', text: '{}', headers: '', at: 0 };

describe('ráfagas (lógica pura)', () => {
  test('en vuelo con la misma huella espera; con otra huella sale', () => {
    const t = new BurstTable();
    t.start('k', 's1');
    expect(burstMode(t.get('k'), 's1', 0, false)).toBe('wait');
    expect(burstMode(t.get('k'), 's2', 0, false)).toBe('send');
  });

  test('respondido: solo se reutiliza si está permitido, dentro de BURST_MS y con respuesta útil', () => {
    const t = new BurstTable();
    t.start('k', 's')(resp, 1000);
    expect(burstMode(t.get('k'), 's', 1000 + BURST_MS - 1, true)).toBe('hit');
    expect(burstMode(t.get('k'), 's', 1000 + BURST_MS, true)).toBe('send');
    expect(burstMode(t.get('k'), 's', 1001, false)).toBe('send');
    t.start('e', 's')(null, 1000);
    expect(burstMode(t.get('e'), 's', 1001, true)).toBe('send');
  });

  test('clear libera a los que esperan (salen a la red)', async () => {
    const t = new BurstTable();
    t.start('k', 's');
    const done = t.get('k')!.done;
    t.clear();
    expect(await done).toBeNull();
    expect(t.get('k')).toBeUndefined();
  });

  test('propiedad: con una huella distinta nunca se reutiliza ni se espera', () => {
    fc.assert(
      fc.property(fc.string(), fc.string(), fc.nat(10_000), fc.boolean(), fc.boolean(), (a, b, dt, answered, allow) => {
        fc.pre(a !== b);
        const t = new BurstTable();
        const settle = t.start('k', a);
        if (answered) settle(resp, 0);
        expect(burstMode(t.get('k'), b, dt, allow)).toBe('send');
      }),
    );
  });

  test('burstPath: solo /api/ de la misma página', () => {
    const base = 'https://app.gavriel.com.ar/monitoring-panel';
    expect(burstPath('/api/x?a=1', base)).toEqual({ key: 'https://app.gavriel.com.ar/api/x?a=1', path: '/api/x' });
    expect(burstPath('/sounds/a.mp3', base)).toBeNull();
    expect(burstPath('https://otro.com/api/x', base)).toBeNull();
  });

  test('classifyUrl: las subrutas con nombre no son cuentas', () => {
    for (const p of ['pending-events', 'map-markers', 'technical-companies', 'monitoring-companies']) expect(classifyUrl(`/api/accounts/${p}`)).toBeNull();
    expect(classifyUrl('/api/accounts/3f2a9c1e-0b4d-4e8a-9c2f-1a2b3c4d5e6f')).toBe('account');
  });
});
