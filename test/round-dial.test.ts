import { describe, expect, test } from 'bun:test';
import { contactAuditRequest, dialErrorMessage, parseDialContacts, pickDialContact, validateDialRequest } from '../src/shared/round-dial';

const list = [
  { name: 'Ana Pérez', phone: '342-111-2222', order: 2 },
  { name: 'Jurisdicción', phone: '911', order: 0 },
  { name: 'Beto', phone: '(0342) 455-6677', order: 1 },
  { name: 'Sin Tel', phone: '', order: 3 },
];

describe('round-dial: elección del contacto', () => {
  test('ordena por order y exige que el nombre coincida (sin tildes ni mayúsculas)', () => {
    expect(pickDialContact(list, 1, 'beto')).toEqual({ name: 'Beto', digits: '03424556677' });
    expect(pickDialContact(list, 2, 'ANA PEREZ')).toEqual({ name: 'Ana Pérez', digits: '3421112222' });
  });
  test('si la posición cambió, vale el único contacto con ese nombre', () => {
    expect(pickDialContact(list, 0, 'Beto')).toEqual({ name: 'Beto', digits: '03424556677' });
  });
  test('nombre inexistente o repetido: no llama', () => {
    expect(pickDialContact(list, 1, 'Carla')).toEqual({ error: 'mismatch' });
    const twice = [...list, { name: 'Beto', phone: '3420000000', order: 9 }];
    expect(pickDialContact(twice, 5, 'Beto')).toEqual({ error: 'mismatch' });
  });
  test('nunca Jurisdicción ni 911; sin teléfono no llama; lista vacía', () => {
    expect(pickDialContact(list, 0, 'Jurisdicción')).toEqual({ error: 'forbidden' });
    expect(pickDialContact(list, 3, 'Sin Tel')).toEqual({ error: 'no-phone' });
    expect(pickDialContact([], 0, 'Ana')).toEqual({ error: 'no-contact' });
  });
});

describe('round-dial: puente y pedido', () => {
  test('valida el pedido del mundo aislado', () => {
    expect(validateDialRequest({ accountId: 'abc-1', index: 0, name: 'Ana' })).toEqual({ accountId: 'abc-1', index: 0, name: 'Ana' });
    expect(validateDialRequest({ accountId: '../x', index: 0, name: 'Ana' })).toBeNull();
    expect(validateDialRequest({ accountId: 'a', index: -1, name: 'Ana' })).toBeNull();
    expect(validateDialRequest({ accountId: 'a', index: 1.5, name: 'Ana' })).toBeNull();
    expect(validateDialRequest({ accountId: 'a', index: 0, name: ' ' })).toBeNull();
  });
  test('lee contactos de la cuenta del caché o de la respuesta de la API', () => {
    expect(parseDialContacts({ accountContacts: [{ name: 'Ana', phone: '1', order: 1 }] })).toEqual([{ name: 'Ana', phone: '1', order: 1 }]);
    expect(parseDialContacts({ data: { data: [{ name: 'Beto', phone: 2 }] } })).toEqual([{ name: 'Beto', phone: '2', order: null }]);
    expect(parseDialContacts('basura')).toEqual([]);
  });
  test('el único pedido de escritura: ruta fija y contactType phone', () => {
    expect(contactAuditRequest('abc', '3425370985', 'Ana')).toEqual({
      path: '/api/accounts/abc/contact',
      body: { contactType: 'phone', phoneNumber: '3425370985', contactName: 'Ana' },
    });
    expect(contactAuditRequest('a/b', '3425370985', 'Ana')).toBeNull();
    expect(contactAuditRequest('abc', '12', 'Ana')).toBeNull();
  });
  test('los errores tienen texto', () => {
    for (const e of ['mismatch', 'no-phone', 'forbidden', 'busy', 'no-sip', 'off', 'timeout', 'x']) expect(dialErrorMessage(e).length).toBeGreaterThan(5);
  });
});

test('jurisdicción, sus contactos útiles y el 911 nunca son contactos de la ronda', async () => {
  const { isForbiddenContact } = await import('../src/shared/round-dial');
  expect(isForbiddenContact('Jurisdicción Rafaela')).toBe(true);
  expect(isForbiddenContact('Bomberos (Jurisdicción Santa Fe)')).toBe(true);
  expect(isForbiddenContact('Policía 911')).toBe(true);
  expect(isForbiddenContact('Ana Pérez')).toBe(false);
});
