import { RING_TIMEOUT_CHOICES } from './auto-round';
import { isAlertType } from './event-alerts';
import { DEFAULT_SETTINGS, SOUND_NAME_PATTERN, SWITCH_DEFAULTS, SWITCH_KEYS, type Settings, type SwitchKey } from './constants';

const isNames = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((v) => typeof v === 'string' && SOUND_NAME_PATTERN.test(v));

/**
 * Convierte lo que haya en chrome.storage en un Settings válido: cualquier campo
 * ausente o corrupto cae al valor por defecto (nunca rompe la extensión).
 */
export function sanitizeSettings(raw: Record<string, unknown>): Settings {
  const switches = {} as Record<SwitchKey, boolean>;
  for (const key of SWITCH_KEYS) switches[key] = typeof raw[key] === 'boolean' ? (raw[key] as boolean) : SWITCH_DEFAULTS[key];
  return {
    ...switches,
    notifyTypes: Array.isArray(raw.notifyTypes) ? [...new Set(raw.notifyTypes.filter(isAlertType))] : [...DEFAULT_SETTINGS.notifyTypes],
    autoRoundMode: raw.autoRoundMode === 'live' ? 'live' : raw.autoRoundMode === 'test' ? 'test' : 'off',
    comfortFont: raw.comfortFont === 'plex' || raw.comfortFont === 'inter' || raw.comfortFont === 'segoe' ? raw.comfortFont : 'atkinson',
    comfortSize: raw.comfortSize === 'm' || raw.comfortSize === 'xl' ? raw.comfortSize : 'l',
    autoRoundSeconds: (RING_TIMEOUT_CHOICES as readonly unknown[]).includes(raw.autoRoundSeconds) ? (raw.autoRoundSeconds as number) : 50,
    mutedSounds: isNames(raw.mutedSounds) ? raw.mutedSounds : [...DEFAULT_SETTINGS.mutedSounds],
    knownSounds: isNames(raw.knownSounds) ? raw.knownSounds : [...DEFAULT_SETTINGS.knownSounds],
    soundVolumes: sanitizeVolumes(raw.soundVolumes),
  };
}

/** Volúmenes por sonido: nombres válidos y números enteros de 0 a 100 (lo demás se descarta). */
export function sanitizeVolumes(value: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
  for (const [name, v] of Object.entries(value as Record<string, unknown>).slice(0, 50)) {
    if (SOUND_NAME_PATTERN.test(name) && typeof v === 'number' && Number.isFinite(v)) out[name.toLowerCase()] = Math.round(Math.min(100, Math.max(0, v)));
  }
  return out;
}

let cached: Promise<Settings> | null = null;
let watching = false;

/**
 * Lee los ajustes. Dentro de una misma página se comparte una sola lectura: los content scripts
 * piden los ajustes varias veces al arrancar y cada cambio en chrome.storage invalida el cache.
 */
export function readSettings(): Promise<Settings> {
  if (!watching) {
    watching = true;
    try {
      // se registra antes que cualquier otro oyente, así los demás ya ven el cache invalidado
      chrome.storage.onChanged.addListener((_changes, area) => {
        if (area === 'local') cached = null;
      });
    } catch {
      watching = false; // sin chrome.storage (contexto invalidado): se vuelve a intentar la próxima vez
    }
  }
  cached ??= (async () => {
    try {
      return sanitizeSettings(await chrome.storage.local.get(DEFAULT_SETTINGS));
    } catch {
      return sanitizeSettings({}); // contexto invalidado o almacenamiento caído: valores por defecto
    }
  })();
  return cached;
}

export async function readSetting<K extends keyof Settings>(key: K): Promise<Settings[K]> {
  return (await readSettings())[key];
}

export async function writeSettings(patch: Partial<Settings>): Promise<void> {
  try {
    await chrome.storage.local.set(patch);
  } catch {
    /* contexto invalidado: no hay nada que guardar */
  }
}

/** ¿Este cambio de chrome.storage toca alguna de estas claves? */
export function touches(changes: Record<string, unknown>, area: string, ...keys: (keyof Settings)[]): boolean {
  return area === 'local' && keys.some((key) => key in changes);
}
