import { describe, expect, test } from 'bun:test';
import { nextAll, readState } from '../src/content/panel-hide';

describe('modo enfocado del panel', () => {
  test('un clic oculta todo; con todo oculto, muestra todo; con una sola cosa oculta, oculta lo que falta', () => {
    expect(nextAll({ strip: false, rail: false })).toEqual({ strip: true, rail: true });
    expect(nextAll({ strip: true, rail: false })).toEqual({ strip: true, rail: true });
    expect(nextAll({ strip: true, rail: true })).toEqual({ strip: false, rail: false });
  });

  test('lee lo guardado y tolera datos rotos o sin almacenamiento', () => {
    expect(readState({ getItem: () => '{"strip":true,"rail":false}' })).toEqual({ strip: true, rail: false });
    expect(readState({ getItem: () => 'no es json' })).toEqual({ strip: false, rail: false });
    expect(readState({ getItem: () => '{"strip":"si"}' })).toEqual({ strip: false, rail: false });
    expect(readState(null)).toEqual({ strip: false, rail: false });
  });
});
