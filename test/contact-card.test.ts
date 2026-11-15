import { describe, expect, test } from 'bun:test';
import { digitsOf, parseContactLines, parseContactText, samePhone } from '../src/shared/contact-card';

describe('parseContactLines', () => {
  test('tarjeta de la lista: orden, nombre, SMS, teléfono y descripción', () => {
    expect(parseContactLines(['1. Carlos Ficticio', 'SMS', '3492000101', 'Dueño Alarma General'])).toEqual({
      name: 'Carlos Ficticio',
      description: 'Dueño Alarma General',
      phone: '3492000101',
    });
  });

  test('ítem del menú: nombre, descripción y teléfono', () => {
    expect(parseContactLines(['Fulana', 'Novia Alarma General', '3492000102'])).toEqual({
      name: 'Fulana',
      description: 'Novia Alarma General',
      phone: '3492000102',
    });
  });

  test('sin descripción ni teléfono', () => {
    expect(parseContactLines(['0. Diego Ficticio'])).toEqual({ name: 'Diego Ficticio', description: '', phone: '' });
  });

  test('teléfono con formato', () => {
    expect(parseContactLines(['Ana', '+54 9 (3492) 00-0102'])?.phone).toBe('+5493492000102');
  });

  test('varias líneas de descripción se unen', () => {
    expect(parseContactLines(['Ana', 'Madre', 'Alarma General', '3492000102'])?.description).toBe('Madre · Alarma General');
  });

  test('vacío o sin nombre da null', () => {
    expect(parseContactLines([])).toBeNull();
    expect(parseContactLines(['  ', ''])).toBeNull();
    expect(parseContactLines(['3. SMS'])).toBeNull();
  });

  test('desde texto con saltos de línea', () => {
    expect(parseContactText('Mengana\nMadre\n3492000104')?.name).toBe('Mengana');
  });
});

describe('samePhone', () => {
  test('ignora formato y prefijos', () => {
    expect(digitsOf('+54 9 3492-000101')).toBe('5493492000101');
    expect(samePhone('3492000101', '+54 9 3492 000101')).toBe(true);
    expect(samePhone('3492000101', '3492000109')).toBe(false);
  });

  test('números cortos o vacíos no coinciden', () => {
    expect(samePhone('', '')).toBe(false);
    expect(samePhone('911', '911')).toBe(false);
  });
  test('si la tarjeta arrastra el encabezado, toma el contacto numerado y no el título', () => {
    expect(parseContactLines(['Contactos de emergencia', '0. Ernesto Ficticio', 'SMS', '3492000103', 'Dueño Alarma General'])).toEqual({
      name: 'Ernesto Ficticio',
      description: 'Dueño Alarma General',
      phone: '3492000103',
    });
  });

  test('no mezcla datos del contacto siguiente', () => {
    expect(parseContactLines(['0. Ana', '3491111111', 'Titular', '1. Beto', '3492222222'])).toEqual({ name: 'Ana', description: 'Titular', phone: '3491111111' });
  });
});
