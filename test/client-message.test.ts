import { describe, expect, test } from 'bun:test';
import { formatClientMessage } from '../src/shared/client-message';

describe('formatClientMessage', () => {
  test('el ejemplo del pedido', () => {
    expect(formatClientMessage('CLIENTE FICTICIO', 'CALLE FICTICIA 100, RAFAELA · Santa Fe')).toBe(
      'Estimado/a cliente: *CLIENTE FICTICIO*\nAlarma de: *CALLE FICTICIA 100, RAFAELA · Santa Fe*',
    );
  });

  test('limpia espacios y saltos de línea', () => {
    expect(formatClientMessage('  FICTICIO \n CARLOS ', ' Inventada  444 ')).toBe(
      'Estimado/a cliente: *FICTICIO CARLOS*\nAlarma de: *Inventada 444*',
    );
  });

  test('sin nombre o sin dirección no arma nada', () => {
    expect(formatClientMessage('', 'calle 1')).toBeNull();
    expect(formatClientMessage('X', '   ')).toBeNull();
  });
});
