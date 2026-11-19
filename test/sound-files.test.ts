import { describe, expect, test } from 'bun:test';
import { MAX_SOUND_BYTES, checkSoundFile, dataUrlToBlob, isAudioDataUrl, parseReplacements, sanitizeIndex, soundFileKey } from '../src/shared/sound-files';

const tiny = 'data:audio/mpeg;base64,SUQzBAAAAAAA';

describe('sonidos de reemplazo', () => {
  test('acepta audio de tamaño razonable y explica por qué rechaza el resto', () => {
    expect(checkSoundFile({ name: 'sirena.mp3', type: 'audio/mpeg', size: 40_000 })).toBeNull();
    expect(checkSoundFile({ name: 'beep.wav', type: '', size: 9_000 })).toBeNull(); // sin tipo, por la extensión
    expect(checkSoundFile({ name: 'foto.png', type: 'image/png', size: 9_000 })).toMatch(/no es de audio/);
    expect(checkSoundFile({ name: 'largo.mp3', type: 'audio/mpeg', size: MAX_SOUND_BYTES + 1 })).toMatch(/muy grande/);
    expect(checkSoundFile({ name: 'vacio.mp3', type: 'audio/mpeg', size: 0 })).toMatch(/vacío/);
  });

  test('solo deja pasar data URLs de audio en base64 (el dato cruza a la página)', () => {
    expect(isAudioDataUrl(tiny)).toBe(true);
    for (const bad of ['data:text/html;base64,PGI+', 'javascript:alert(1)', 'https://x.com/a.mp3', 'data:audio/mpeg;base64,<script>', 5, null]) {
      expect(isAudioDataUrl(bad)).toBe(false);
    }
  });

  test('parseReplacements descarta nombres raros, audio inválido y JSON roto', () => {
    const map = parseReplacements(JSON.stringify({ alarm: tiny, 'BEEP': tiny, '../x': tiny, siren: 'data:text/html;base64,AA' }));
    expect([...map.keys()].sort()).toEqual(['alarm', 'beep']);
    expect(parseReplacements('{roto').size).toBe(0);
    expect(parseReplacements(42).size).toBe(0);
  });

  test('el índice guardado se limpia y las claves de audio son por sonido', () => {
    expect(sanitizeIndex({ alarm: { fileName: 'mi-alarma.mp3', size: 1234, type: 'audio/mpeg' }, 'mal nombre': {}, beep: 'x' })).toEqual({
      alarm: { fileName: 'mi-alarma.mp3', size: 1234, type: 'audio/mpeg' },
    });
    expect(sanitizeIndex(null)).toEqual({});
    expect(soundFileKey('alarm')).toBe('soundFile:alarm');
  });

  test('dataUrlToBlob decodifica el base64 con su tipo', async () => {
    const blob = dataUrlToBlob('data:audio/wav;base64,AAEC');
    expect(blob.type).toBe('audio/wav');
    expect([...new Uint8Array(await blob.arrayBuffer())]).toEqual([0, 1, 2]);
  });
});
