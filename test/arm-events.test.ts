import { describe, expect, test } from 'bun:test';
import { armStateOf, lastArmEvent } from '../src/shared/arm-events';

describe('armado por el último evento', () => {
  test('tipo CLO/OPN y Contact ID 4xx', () => {
    expect(armStateOf({ type: 'CLO', code: 'R401' })).toBe('armed');
    expect(armStateOf({ type: 'OPN', code: 'E401' })).toBe('disarmed');
    expect(armStateOf({ type: '', code: 'R407' })).toBe('armed');
    expect(armStateOf({ type: '', code: 'E441' })).toBe('disarmed');
    expect(armStateOf({ type: '', code: 'E408' })).toBe('armed'); // armado rápido
    expect(armStateOf({ type: '', code: 'E406' })).toBeNull(); // cancelación
    expect(armStateOf({ type: 'BYP', code: 'E573' })).toBeNull();
    expect(armStateOf({ type: 'H_NYC', code: 'E966' })).toBeNull(); // «No armó» no es un estado
  });
  test('gana el más nuevo, sin importar el orden', () => {
    const r = lastArmEvent([{ type: 'CLO', code: 'R401', at: 100 }, { type: 'OPN', code: 'E401', at: 300 }, { type: 'BUR', code: 'E130', at: 400 }]);
    expect(r?.state).toBe('disarmed');
    expect(r?.at).toBe(300);
    expect(lastArmEvent([{ type: 'BUR', code: 'E130', at: 1 }])).toBeNull();
  });
});
