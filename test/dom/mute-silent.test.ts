import { describe, expect, test } from 'bun:test';
import { silentWav } from '../../src/shared/silent-wav';
import { installAudioSource } from '../../src/content/audio-source';

describe('sonidos silenciados sin pedido ni error', () => {
  test('el WAV de silencio es un RIFF/WAVE válido de 844 bytes', () => {
    const wav = silentWav();
    expect(wav.length).toBe(844);
    expect(String.fromCharCode(...wav.slice(0, 4))).toBe('RIFF');
    expect(String.fromCharCode(...wav.slice(8, 12))).toBe('WAVE');
    expect(wav[100]).toBe(128);
  });

  test('new Audio: silenciado nace con silencio, reemplazado con el archivo del usuario, el resto intacto', () => {
    const NativeAudio = window.Audio;
    try {
      installAudioSource({ silenced: (n) => n === 'alarm', replacement: (n) => (n === 'siren' ? 'blob:propio' : undefined) });
      const alarm = new Audio('/sounds/alarm.mp3');
      expect(alarm.src.startsWith('blob:')).toBe(true);
      expect(alarm instanceof HTMLAudioElement).toBe(true);
      expect(alarm.__gvSound).toBe('alarm');
      expect(new Audio('/sounds/siren.mp3').src).toBe('blob:propio');
      expect(new Audio('/sounds/otro.mp3').src).toContain('/sounds/otro.mp3');
      expect(new Audio().src).toBe('');
      expect(new Audio('/sounds/alarm.mp3').src).toBe(alarm.src); // un solo blob para todos
    } finally {
      window.Audio = NativeAudio;
    }
  });
});
