/**
 * Leer y escribir archivos de la carpeta de la extensión que el usuario eligió con el selector del navegador
 * (File System Access). Solo rutas ya validadas por shared/updater.ts (`isSafePath`).
 */

/** Carpeta intermedia de una ruta como «options/options.js» (crea las que falten si `create`). */
async function parentOf(root: FileSystemDirectoryHandle, path: string, create: boolean): Promise<{ dir: FileSystemDirectoryHandle; name: string }> {
  const parts = path.split('/');
  const name = parts.pop()!;
  let dir = root;
  for (const part of parts) dir = await dir.getDirectoryHandle(part, { create });
  return { dir, name };
}

export async function readFromDir(root: FileSystemDirectoryHandle, path: string): Promise<Uint8Array | null> {
  try {
    const { dir, name } = await parentOf(root, path, false);
    const file = await (await dir.getFileHandle(name)).getFile();
    return new Uint8Array(await file.arrayBuffer());
  } catch {
    return null;
  }
}

export async function writeToDir(root: FileSystemDirectoryHandle, path: string, data: Uint8Array): Promise<void> {
  const { dir, name } = await parentOf(root, path, true);
  const writable = await (await dir.getFileHandle(name, { create: true })).createWritable();
  try {
    await writable.write(data as BufferSource);
  } catch (error) {
    await writable.abort().catch(() => {}); // sin confirmar: el archivo anterior queda como estaba (no vacío ni cortado)
    throw error;
  }
  await writable.close();
}

interface WithPermission {
  queryPermission(options: { mode: 'readwrite' }): Promise<PermissionState>;
  requestPermission(options: { mode: 'readwrite' }): Promise<PermissionState>;
}

/** Permiso de escritura sobre la carpeta guardada. `ask` solo desde un clic del usuario. */
export async function hasWriteAccess(handle: FileSystemDirectoryHandle, ask: boolean): Promise<boolean> {
  const h = handle as unknown as WithPermission;
  if ((await h.queryPermission({ mode: 'readwrite' })) === 'granted') return true;
  return ask && (await h.requestPermission({ mode: 'readwrite' })) === 'granted';
}

const DB = 'gv-updater';
const STORE = 'handles';
const KEY = 'extension-folder';

const open = (): Promise<IDBDatabase> =>
  new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

const run = async <T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
  const db = await open();
  return new Promise<T>((resolve, reject) => {
    const request = fn(db.transaction(STORE, mode).objectStore(STORE));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }).finally(() => db.close());
};

export const loadFolder = async (): Promise<FileSystemDirectoryHandle | null> => ((await run('readonly', (s) => s.get(KEY))) as FileSystemDirectoryHandle | undefined) ?? null;
export const saveFolder = async (handle: FileSystemDirectoryHandle): Promise<void> => void (await run('readwrite', (s) => s.put(handle, KEY)));
