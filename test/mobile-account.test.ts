import { describe, expect, test } from 'bun:test';
import { orderedContacts } from '../src/content/mobile-account';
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

describe('contactos para llamar', () => {
  test('en el orden de llamada de Gavriel, todos', () => {
    expect(orderedContacts(account([3, 1, 2, 9, 8])).map((c) => c.order)).toEqual([1, 2, 3, 8, 9]);
  });
  test('sin cuenta o sin contactos, ninguno', () => {
    expect(orderedContacts(undefined)).toEqual([]);
    expect(orderedContacts(account([]))).toEqual([]);
  });
});
