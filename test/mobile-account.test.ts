import { describe, expect, test } from 'bun:test';
import { isSideSwipe, nextPage, orderedContacts } from '../src/content/mobile-account';

describe('lugares de la cuenta', () => {
  test('dedo a la izquierda = lugar de la derecha, y al revés; en los extremos se queda', () => {
    expect(nextPage('eventos', -100)).toBe('cuenta');
    expect(nextPage('cuenta', -100)).toBe('cuenta');
    expect(nextPage('eventos', 100)).toBe('contactos');
    expect(nextPage('contactos', 100)).toBe('contactos');
  });
  test('Bitácoras y Tickets completos son detalle de Cuenta: deslizar a la derecha vuelve', () => {
    expect(nextPage('tickets', 100)).toBe('cuenta');
    expect(nextPage('bitacoras', -100)).toBe('bitacoras');
  });
  test('deslizar de lado: largo, horizontal y nunca desde el borde (atrás de Android)', () => {
    expect(isSideSwipe(200, -90, 10, 400)).toBe(true);
    expect(isSideSwipe(10, 90, 0, 400)).toBe(false);
    expect(isSideSwipe(390, -90, 0, 400)).toBe(false);
    expect(isSideSwipe(200, -90, 60, 400)).toBe(false);
    expect(isSideSwipe(200, -40, 0, 400)).toBe(false);
  });
});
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
