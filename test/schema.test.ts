import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import { validateDialRequest } from '../src/shared/round-dial';
import { finite, int, match, object, oneOf, optional, str } from '../src/shared/schema';

describe('esquemas de los puentes', () => {
  const req = object({ action: oneOf(['a', 'b']), n: int(0, 9), since: optional(finite), s: str(5), id: match(/^\d+$/) });

  test('devuelve solo lo declarado, ya tipado', () => {
    expect(req({ action: 'a', n: 3, s: 'hola', id: '12', extra: 'x' })).toEqual({ action: 'a', n: 3, s: 'hola', id: '12' });
    expect(req({ action: 'b', n: 0, s: '', id: '1', since: 5 })).toEqual({ action: 'b', n: 0, s: '', id: '1', since: 5 });
  });

  test('cualquier campo fuera de regla invalida todo', () => {
    for (const bad of [
      { action: 'c', n: 3, s: '', id: '1' },
      { action: 'a', n: 10, s: '', id: '1' },
      { action: 'a', n: 1.5, s: '', id: '1' },
      { action: 'a', n: 1, s: 'largoo', id: '1' },
      { action: 'a', n: 1, s: '', id: 'x' },
      { action: 'a', n: 1, s: '', id: '1', since: Number.NaN },
      null,
      [],
      'a',
    ])
      expect(req(bad)).toBeUndefined();
  });

  test('nunca tira, con cualquier entrada', () => {
    fc.assert(fc.property(fc.anything(), (v) => void req(v) === undefined || true));
    fc.assert(fc.property(fc.anything(), (v) => validateDialRequest(v) === null || typeof validateDialRequest(v) === 'object'));
  });

  test('ronda: nombre vacío no vale', () => {
    expect(validateDialRequest({ accountId: 'ab1', index: 0, name: '  ' })).toBeNull();
    expect(validateDialRequest({ accountId: 'ab1', index: 0, name: 'Ana' })).toEqual({ accountId: 'ab1', index: 0, name: 'Ana' });
  });
});
