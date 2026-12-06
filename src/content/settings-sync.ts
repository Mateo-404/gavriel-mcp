/**
 * Ajustes en vivo, en un solo lugar. Un solo `storage.onChanged` para todos los suscriptores.
 *
 * - `watchSettings(keys, fn)`: `fn` recibe la foto completa de los ajustes al arrancar y cada vez que cambia alguna de
 *   sus claves. Para lo que depende de varios ajustes a la vez (la ronda necesita atajos Y ronda): no importa el orden.
 * - `bindSettings({ clave: fn })`: atajo para un manejador por clave.
 */
import { DEFAULT_SETTINGS, type Settings } from '../shared/constants';
import { readSettings, touches } from '../shared/storage';

type Key = keyof Settings;
type Handlers = { [K in Key]?: (value: Settings[K]) => void };
interface Watcher {
  keys: readonly Key[];
  fn: (settings: Readonly<Settings>) => void;
}

const watchers: Watcher[] = [];
let current: Settings = { ...DEFAULT_SETTINGS };
let listening = false;

/** La última foto conocida (los valores por defecto hasta que llega la primera lectura). */
export const settingsNow = (): Readonly<Settings> => current;

function listen(): void {
  if (listening) return;
  listening = true;
  chrome.storage.onChanged.addListener((changes, area) => {
    const hit = watchers.filter((w) => touches(changes, area, ...w.keys));
    if (hit.length === 0) return;
    void readSettings().then((next) => {
      current = next;
      for (const w of hit) w.fn(current);
    });
  });
}

export function watchSettings(keys: readonly Key[], fn: (settings: Readonly<Settings>) => void): void {
  const watcher = { keys, fn };
  watchers.push(watcher);
  // readSettings primero: registra el oyente que invalida su caché antes que el nuestro (si no, leeríamos el valor viejo)
  const first = readSettings();
  listen();
  void first.then((next) => {
    current = next;
    fn(current);
  });
}

export function bindSettings(handlers: Handlers): void {
  for (const key of Object.keys(handlers) as Key[]) {
    const handler = handlers[key] as ((value: Settings[Key]) => void) | undefined;
    if (handler) watchSettings([key], (s) => handler(s[key]));
  }
}
