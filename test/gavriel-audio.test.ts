import { expect, test } from 'bun:test';
import { gavrielAudioOff } from '../src/shared/gavriel-audio';

test('audio propio de Gavriel: solo «apagado» si lo dice claramente', () => {
  expect(gavrielAudioOff('{"audioEnabled":false,"viewMode":"kanban"}')).toBe(true);
  expect(gavrielAudioOff('{"audioEnabled":true}')).toBe(false);
  expect(gavrielAudioOff('{"viewMode":"kanban"}')).toBe(false);
  expect(gavrielAudioOff(null)).toBe(false);
  expect(gavrielAudioOff('no es json')).toBe(false);
  expect(gavrielAudioOff('"false"')).toBe(false);
});
