/**
 * Actualización de la extensión instalada «sin empaquetar» en otras PCs, sin comandos. Lógica pura (sin chrome.* ni DOM):
 * las páginas de Ajustes y el fondo le pasan la red y el disco ya resueltos.
 *
 * Cómo funciona: en cada push a gavriel-extension, GitHub Actions (.github/workflows/publicar-extension.yml) verifica todo y, si pasa,
 * publica en la rama `extension-release` lo que arma `bun run release`: los archivos de la versión y un
 * `release.json` con la versión y el SHA-256 de cada archivo. La extensión baja `release.json`, compara con su versión y, si hay
 * una nueva y el usuario aprieta «Actualizar», baja SOLO los archivos que cambiaron, comprueba tamaño y hash de TODOS antes de tocar
 * el disco y recién entonces los escribe en la carpeta de la extensión (el `manifest.json` al final). Un archivo que no coincide con
 * su hash o con una ruta permitida aborta todo sin escribir nada.
 */
import { isRecord } from './schema';

/** Origen de las versiones publicadas: solo este, nunca otro. */
export const RELEASE_BASE = 'https://raw.githubusercontent.com/Mateo-404/gavriel-mcp/extension-release/';
export const RELEASE_INDEX = 'release.json';
export const MAX_FILES = 80;
export const MAX_FILE_BYTES = 2 * 1024 * 1024;

export interface ReleaseFile {
  path: string;
  size: number;
  sha256: string;
}
export interface Release {
  version: string;
  notes: string;
  files: ReleaseFile[];
}

const VERSION = /^\d{1,4}(?:\.\d{1,4}){1,3}$/;
const SEGMENT = /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/;
const EXTENSIONS = new Set(['js', 'css', 'html', 'json', 'png', 'svg', 'woff2', 'txt']);

/** Ruta relativa segura dentro de la carpeta de la extensión: sin «..», sin barras raras, sin `_metadata` (lo arma Chrome) y de un tipo conocido. */
export function isSafePath(path: unknown): path is string {
  if (typeof path !== 'string' || path.length === 0 || path.length > 120) return false;
  const parts = path.split('/');
  if (parts.length > 4 || parts[0] === '_metadata') return false;
  if (!parts.every((p) => SEGMENT.test(p) && p !== '..')) return false;
  const ext = parts[parts.length - 1]!.split('.').pop() ?? '';
  return EXTENSIONS.has(ext.toLowerCase());
}

/** `release.json` ya validado, o null si algo no cuadra (versión, rutas, hashes, tamaños, falta el manifest…). */
export function parseRelease(raw: unknown): Release | null {
  if (!isRecord(raw) || typeof raw.version !== 'string' || !VERSION.test(raw.version) || !Array.isArray(raw.files)) return null;
  if (raw.files.length === 0 || raw.files.length > MAX_FILES) return null;
  const files: ReleaseFile[] = [];
  const seen = new Set<string>();
  for (const f of raw.files) {
    if (!isRecord(f) || !isSafePath(f.path) || seen.has(f.path)) return null;
    if (typeof f.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(f.sha256)) return null;
    if (!Number.isInteger(f.size) || (f.size as number) < 0 || (f.size as number) > MAX_FILE_BYTES) return null;
    seen.add(f.path);
    files.push({ path: f.path, size: f.size as number, sha256: f.sha256 });
  }
  if (!seen.has('manifest.json') || !seen.has('background.js')) return null;
  const notes = typeof raw.notes === 'string' ? raw.notes.slice(0, 280) : '';
  return { version: raw.version, notes, files };
}

/** Compara versiones numéricas con puntos: >0 si a es más nueva que b. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

export async function sha256Hex(data: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', data as BufferSource);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Lo que queda de «hay una versión nueva» guardado en chrome.storage.local (lo escribe el fondo y lo leen el popup y Ajustes). */
export interface UpdateInfo {
  checkedAt: number;
  latest: string;
  available: boolean;
  notes: string;
}

export const UPDATE_INFO_KEY = 'updateInfo';
export const UPDATE_DONE_KEY = 'updateDone';

/** Baja release.json. `fetchJson` lo pone quien llama (con fetch y su tiempo máximo). */
export async function fetchRelease(fetchJson: (url: string) => Promise<unknown>, current: string): Promise<{ release: Release; info: UpdateInfo } | null> {
  const release = parseRelease(await fetchJson(RELEASE_BASE + RELEASE_INDEX));
  if (!release) return null;
  const info: UpdateInfo = { checkedAt: Date.now(), latest: release.version, available: compareVersions(release.version, current) > 0, notes: release.notes };
  return { release, info };
}

/** ¿La carpeta elegida es la de esta extensión? Lee su manifest.json y pide que se llame igual y tenga el fondo. */
export async function checkFolder(read: (path: string) => Promise<Uint8Array | null>, expectedName: string): Promise<{ ok: true; version: string } | { ok: false; reason: string }> {
  const bytes = await read('manifest.json');
  if (!bytes) return { ok: false, reason: 'No encontré manifest.json en esa carpeta: elegí la carpeta de la extensión (la que cargaste en chrome://extensions).' };
  let manifest: unknown;
  try {
    manifest = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return { ok: false, reason: 'El manifest.json de esa carpeta no se puede leer.' };
  }
  if (!isRecord(manifest) || manifest.name !== expectedName || typeof manifest.version !== 'string') {
    return { ok: false, reason: `Esa carpeta no es la de ${expectedName}.` };
  }
  if (!(await read('background.js'))) return { ok: false, reason: 'A esa carpeta le falta background.js: no parece la de la extensión.' };
  return { ok: true, version: manifest.version };
}

export interface InstallDeps {
  release: Release;
  /** Archivo actual de la carpeta (null si no existe). */
  readLocal: (path: string) => Promise<Uint8Array | null>;
  /** Archivo de la versión publicada. */
  fetchBytes: (path: string) => Promise<Uint8Array>;
  writeLocal: (path: string, data: Uint8Array) => Promise<void>;
  onProgress?: (done: number, total: number, phase: 'bajando' | 'escribiendo') => void;
}

/** Qué archivos hay que bajar (los que cambiaron o faltan), con el manifest al final. */
export async function changedFiles(release: Release, readLocal: InstallDeps['readLocal']): Promise<ReleaseFile[]> {
  const changed: ReleaseFile[] = [];
  for (const f of release.files) {
    const local = await readLocal(f.path);
    if (!local || local.length !== f.size || (await sha256Hex(local)) !== f.sha256) changed.push(f);
  }
  return changed.sort((a, b) => Number(a.path === 'manifest.json') - Number(b.path === 'manifest.json'));
}

/**
 * Instala la versión: baja y verifica todo en memoria y recién después escribe. Si algo falla antes de escribir, la carpeta queda
 * intacta. Devuelve cuántos archivos escribió y cuántos ya estaban iguales.
 */
export async function installUpdate(deps: InstallDeps): Promise<{ written: number; unchanged: number }> {
  const todo = await changedFiles(deps.release, deps.readLocal);
  const ready: { path: string; data: Uint8Array }[] = [];
  for (const [i, f] of todo.entries()) {
    deps.onProgress?.(i, todo.length, 'bajando');
    const data = await deps.fetchBytes(f.path);
    if (data.length !== f.size) throw new Error(`${f.path}: el tamaño no coincide`);
    if ((await sha256Hex(data)) !== f.sha256) throw new Error(`${f.path}: el contenido no coincide con su hash`);
    ready.push({ path: f.path, data });
  }
  for (const [i, f] of ready.entries()) {
    deps.onProgress?.(i, ready.length, 'escribiendo');
    await deps.writeLocal(f.path, f.data);
  }
  return { written: ready.length, unchanged: deps.release.files.length - ready.length };
}
