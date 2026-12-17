import { expect, test } from 'bun:test';
import * as fc from 'fast-check';
import { base64ToBuffer, bytesToBase64, isFontFile } from '../src/shared/font-bytes';

test('base64 de ida y vuelta conserva los bytes (también archivos grandes)', () => {
  fc.assert(
    fc.property(fc.uint8Array({ maxLength: 70_000 }), (bytes) => {
      expect(new Uint8Array(base64ToBuffer(bytesToBase64(bytes)))).toEqual(bytes);
    }),
    { numRuns: 30 },
  );
});

test('el fondo solo entrega .woff2 de fonts/ (nada de rutas)', () => {
  expect(isFontFile('geist-latin.woff2')).toBe(true);
  expect(isFontFile('geist-mono-latin-ext.woff2')).toBe(true);
  for (const bad of ['../manifest.json', 'a/b.woff2', 'x.woff2/..', 'x.js', '', 3, null, '.woff2']) expect(isFontFile(bad)).toBe(false);
});
