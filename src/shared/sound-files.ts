/**
 * Sonidos de reemplazo: el usuario carga un archivo de audio para un sonido de Gavriel (alarm, siren, beep…) y, en vez
 * del original, suena ese. Lógica pura (validación y formatos); la carga está en Opciones, el guardado en
 * chrome.storage.local y la reproducción en mute.ts (mundo de la página).
 *
 * Guardado: un índice chico (`soundFileIndex`: nombre → archivo, tamaño, tipo) que se puede leer en todos lados, y el
 * audio de cada sonido aparte (`soundFile:<nombre>`, data URL), que solo lee el puente al cargar Gavriel.
 */
import { SOUND_NAME_PATTERN } from './constants';

export const SOUND_FILES_INDEX = 'soundFileIndex';
export const soundFileKey = (name: string): string => `soundFile:${name}`;
/** Tope por archivo: los sonidos de aviso duran segundos; esto deja lugar de sobra sin llenar el almacenamiento. */
export const MAX_SOUND_BYTES = 1_500_000;
/** El puente (mundo aislado) le pasa a mute.ts (mundo de la página) los reemplazos, como JSON {nombre: dataURL}. */
export const SOUND_REPLACE_EVENT = 'gavriel:sound-replace';
/** mute.ts pide los reemplazos al arrancar (por si el puente arrancó antes). */
export const SOUND_REPLACE_REQUEST = 'gavriel:sound-replace-request';

export interface SoundFileInfo {
  fileName: string;
  size: number;
  type: string;
}
export type SoundFileIndex = Record<string, SoundFileInfo>;

const AUDIO_TYPE = /^audio\/[\w.+-]{1,40}$/;
const AUDIO_EXT = /\.(mp3|wav|ogg|oga|m4a|aac|webm|flac)$/i;

/** Por qué no sirve un archivo elegido, o null si sirve. */
export function checkSoundFile(file: { name: string; type: string; size: number }): string | null {
  if (!AUDIO_TYPE.test(file.type) && !AUDIO_EXT.test(file.name)) return 'Ese archivo no es de audio (mp3, wav, ogg, m4a…).';
  if (file.size <= 0) return 'El archivo está vacío.';
  if (file.size > MAX_SOUND_BYTES) return `Es muy grande (${(file.size / 1_000_000).toFixed(1)} MB): el máximo es 1,5 MB.`;
  return null;
}

/** ¿Es un data URL de audio en base64, de tamaño razonable? (el dato cruza mundos: se valida antes de usarlo). */
export function isAudioDataUrl(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length < MAX_SOUND_BYTES * 1.4 + 100 &&
    /^data:audio\/[\w.+-]{1,40};base64,[A-Za-z0-9+/]+={0,2}$/.test(value)
  );
}

/** Índice guardado, limpio (nombres válidos, campos con tipo). */
export function sanitizeIndex(value: unknown): SoundFileIndex {
  const out: SoundFileIndex = {};
  if (!value || typeof value !== 'object') return out;
  for (const [name, info] of Object.entries(value as Record<string, unknown>).slice(0, 50)) {
    if (!SOUND_NAME_PATTERN.test(name) || !info || typeof info !== 'object') continue;
    const i = info as Partial<SoundFileInfo>;
    out[name.toLowerCase()] = {
      fileName: typeof i.fileName === 'string' ? i.fileName.slice(0, 120) : 'audio',
      size: typeof i.size === 'number' && Number.isFinite(i.size) ? i.size : 0,
      type: typeof i.type === 'string' && AUDIO_TYPE.test(i.type) ? i.type : 'audio/mpeg',
    };
  }
  return out;
}

/** Reemplazos que llegan por el evento (JSON {nombre: dataURL}): solo nombres válidos y audio de verdad. */
export function parseReplacements(json: unknown): Map<string, string> {
  const out = new Map<string, string>();
  if (typeof json !== 'string' || json.length > MAX_SOUND_BYTES * 1.4 * 20) return out;
  try {
    const value: unknown = JSON.parse(json);
    if (!value || typeof value !== 'object') return out;
    for (const [name, data] of Object.entries(value as Record<string, unknown>)) {
      if (SOUND_NAME_PATTERN.test(name) && isAudioDataUrl(data)) out.set(name.toLowerCase(), data);
    }
  } catch {
    /* JSON roto: sin reemplazos */
  }
  return out;
}

/** data URL → Blob (sin fetch: decodifica el base64 a mano). */
export function dataUrlToBlob(dataUrl: string): Blob {
  const comma = dataUrl.indexOf(',');
  const type = /^data:([^;]+);/.exec(dataUrl)?.[1] ?? 'audio/mpeg';
  const bin = atob(dataUrl.slice(comma + 1));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
}
