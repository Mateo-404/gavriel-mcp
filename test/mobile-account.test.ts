import { describe, expect, test } from 'bun:test';
import { MAX_CONTACT_CHIPS, orderedContacts, shortName } from '../src/content/mobile-account';
import type { AccountData } from '../src/shared/gavriel-data';

const account = (orders: number[]): AccountData => ({
  id: 'a',
  name: 'Demo',
  accountNumber: '1',
  address: '',
  city: '',
  state: '',
  contacts: orders.map((order) => ({ order, name: `Contacto ${order}`, phone: '', description: '' })),
});

describe('contactos del encabezado', () => {
  test('en el orden de llamada de Gavriel y como mucho los primeros N', () => {
    const list = orderedContacts(account([3, 1, 2, 9, 8, 7, 6, 5, 4]));
    expect(list.map((c) => c.order)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(list.length).toBe(MAX_CONTACT_CHIPS);
  });
  test('sin cuenta o sin contactos, ninguno', () => {
    expect(orderedContacts(undefined)).toEqual([]);
    expect(orderedContacts(account([]))).toEqual([]);
  });
  test('primer nombre, recortado, y algo legible si viene vacío', () => {
    expect(shortName('  Juan Pérez ')).toBe('Juan');
    expect(shortName('Maximilianoandres')).toBe('Maximilianoand');
    expect(shortName('   ')).toBe('Contacto');
  });
});
