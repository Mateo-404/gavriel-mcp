import { describe, expect, test } from 'bun:test';
import { allowZoom } from '../src/shared/viewport';

describe('zoom de la página', () => {
  test('saca solo el bloqueo del zoom de la etiqueta de Gavriel', () => {
    expect(allowZoom('width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no')).toBe('width=device-width, initial-scale=1.0');
    expect(allowZoom('width=device-width, initial-scale=1')).toBe('width=device-width, initial-scale=1');
    expect(allowZoom('width=device-width,user-scalable=0,minimum-scale=1')).toBe('width=device-width');
  });
});
