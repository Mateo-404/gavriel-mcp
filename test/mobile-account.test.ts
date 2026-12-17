import { describe, expect, test } from 'bun:test';
import { isSideSwipe, mapsUrl, nextPage, orderedContacts, splitContact, splitKey } from '../src/content/mobile-account';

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

describe('Datos: clave y mapa', () => {
  test('separa la etiqueta del valor de lo que dibuja Gavriel', () => {
    expect(splitKey('Clave: 12 34')).toEqual({ label: 'Clave', value: '12 34' });
    expect(splitKey('Contraclave: -')).toEqual({ label: 'Contraclave', value: '-' });
    expect(splitKey('Clave: a:b')).toEqual({ label: 'Clave', value: 'a:b' });
  });
  test('con coordenadas, el pin exacto; sin ellas, la dirección', () => {
    expect(mapsUrl(-31.6333, -60.7, 'X')).toBe('https://www.google.com/maps/search/?api=1&query=-31.633300,-60.700000');
    expect(mapsUrl(null, null, 'San Martín 1, Santa Fe')).toBe('https://www.google.com/maps/search/?api=1&query=San%20Mart%C3%ADn%201%2C%20Santa%20Fe');
    expect(mapsUrl(null, -60, '')).toBeNull();
  });
});

describe('Contactos: rol en etiquetas', () => {
  test('separa el nombre del rol entre paréntesis', () => {
    expect(splitContact('FABIÁN FICTICIO (Dueño - Tiene llaves)')).toEqual({ name: 'FABIÁN FICTICIO', tags: ['Dueño', 'Tiene llaves'] });
    expect(splitContact('1. VERIFICACIÓN')).toEqual({ name: '1. VERIFICACIÓN', tags: [] });
    expect(splitContact('(sin nombre)')).toEqual({ name: '(sin nombre)', tags: [] });
  });
});
