import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { RELEASE_BASE, changedFiles, checkFolder, compareVersions, fetchRelease, installUpdate, isSafePath, parseRelease, sha256Hex, type Release } from '../src/shared/updater';
import { readFromDir, writeToDir } from '../src/shared/fs-dir';

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
const dec = (b: Uint8Array | null): string | null => (b ? new TextDecoder().decode(b) : null);

/** Versión publicada de mentira con estos archivos. */
async function releaseOf(version: string, files: Record<string, string>): Promise<Release> {
  return {
    version,
    notes: '',
    files: await Promise.all(Object.entries(files).map(async ([path, text]) => ({ path, size: enc(text).length, sha256: await sha256Hex(enc(text)) }))),
  };
}

/** «Disco» en memoria que registra el orden de escritura. */
function disk(initial: Record<string, string>) {
  const files = new Map(Object.entries(initial).map(([k, v]) => [k, enc(v)]));
  const writes: string[] = [];
  return {
    files,
    writes,
    readLocal: async (p: string) => files.get(p) ?? null,
    writeLocal: async (p: string, d: Uint8Array) => {
      writes.push(p);
      files.set(p, d);
    },
  };
}

describe('rutas permitidas', () => {
  test('rutas normales sí', () => {
    for (const p of ['manifest.json', 'background.js', 'options/options.html', 'fonts/geist-latin.woff2', 'icons/icon16.png']) expect(isSafePath(p)).toBe(true);
  });
  test('«..», absolutas, barras invertidas, ocultos, _metadata, tipos raros y larguísimas no', () => {
    const bad = ['../x.js', 'a/../b.js', '/etc/x.js', 'a\\b.js', '.hidden.js', '_metadata/x.json', 'run.exe', 'a.sh', 'a/b/c/d/e.js', `${'x'.repeat(130)}.js`, '', 'a//b.js', 'C:/x.js'];
    for (const p of bad) expect(isSafePath(p)).toBe(false);
    expect(isSafePath(5)).toBe(false);
  });
});

describe('release.json', () => {
  const ok = async () => ({ ...(await releaseOf('1.2.3', { 'manifest.json': '{}', 'background.js': 'x', 'content/main.js': 'y' })), notes: 'novedades' });

  test('uno válido se acepta', async () => {
    expect(parseRelease(await ok())).toMatchObject({ version: '1.2.3', notes: 'novedades' });
  });
  test('versión mal escrita, sin archivos, sin manifest o sin fondo, no', async () => {
    const r = await ok();
    expect(parseRelease({ ...r, version: '1.2.x' })).toBeNull();
    expect(parseRelease({ ...r, version: '1.2.3; rm' })).toBeNull();
    expect(parseRelease({ ...r, files: [] })).toBeNull();
    expect(parseRelease({ ...r, files: r.files.filter((f) => f.path !== 'manifest.json') })).toBeNull();
    expect(parseRelease({ ...r, files: r.files.filter((f) => f.path !== 'background.js') })).toBeNull();
    expect(parseRelease(null)).toBeNull();
  });
  test('una ruta peligrosa, un hash raro, un tamaño absurdo o un archivo repetido invalidan todo', async () => {
    const r = await ok();
    const f = r.files[0]!;
    expect(parseRelease({ ...r, files: [...r.files, { ...f, path: '../fuera.js' }] })).toBeNull();
    expect(parseRelease({ ...r, files: [...r.files, { ...f, path: 'otro.js', sha256: 'XYZ' }] })).toBeNull();
    expect(parseRelease({ ...r, files: [...r.files, { ...f, path: 'otro.js', size: 1e9 }] })).toBeNull();
    expect(parseRelease({ ...r, files: [...r.files, f] })).toBeNull();
  });
});

describe('versiones', () => {
  test('compara número a número, no como texto', () => {
    expect(compareVersions('0.78.0', '0.77.0')).toBeGreaterThan(0);
    expect(compareVersions('0.100.0', '0.99.9')).toBeGreaterThan(0);
    expect(compareVersions('1.0', '1.0.0')).toBe(0);
    expect(compareVersions('0.77.0', '0.77.1')).toBeLessThan(0);
  });
  test('fetchRelease dice si hay una nueva respecto de la instalada', async () => {
    const r = await releaseOf('0.78.0', { 'manifest.json': '{}', 'background.js': 'x' });
    const asked: string[] = [];
    const got = await fetchRelease(async (url) => {
      asked.push(url);
      return r;
    }, '0.77.0');
    expect(asked).toEqual([`${RELEASE_BASE}release.json`]);
    expect(got?.info.available).toBe(true);
    expect((await fetchRelease(async () => r, '0.78.0'))?.info.available).toBe(false);
    expect(await fetchRelease(async () => ({ basura: 1 }), '0.77.0')).toBeNull();
  });
});

describe('instalar', () => {
  test('baja solo lo que cambió, escribe el manifest al final y deja lo demás intacto', async () => {
    const files: Record<string, string> = { 'manifest.json': '{"v":2}', 'background.js': 'bg2', 'fonts/a.woff2': 'FONT', 'content/main.js': 'main2' };
    const release = await releaseOf('2.0.0', files);
    const d = disk({ 'manifest.json': '{"v":1}', 'background.js': 'bg1', 'fonts/a.woff2': 'FONT', 'content/main.js': 'main1' });
    const fetched: string[] = [];
    const result = await installUpdate({
      release,
      ...d,
      fetchBytes: async (p) => {
        fetched.push(p);
        return enc(files[p]!);
      },
    });
    expect(fetched.sort()).toEqual(['background.js', 'content/main.js', 'manifest.json']);
    expect(d.writes.at(-1)).toBe('manifest.json');
    expect(d.writes).not.toContain('fonts/a.woff2');
    expect(result).toEqual({ written: 3, unchanged: 1 });
    expect(dec(d.files.get('background.js')!)).toBe('bg2');
  });

  test('un archivo con el hash cambiado aborta ANTES de escribir nada', async () => {
    const files: Record<string, string> = { 'manifest.json': '{"v":2}', 'background.js': 'bg2' };
    const release = await releaseOf('2.0.0', files);
    const d = disk({ 'manifest.json': '{"v":1}', 'background.js': 'bg1' });
    await expect(installUpdate({ release, ...d, fetchBytes: async (p) => enc(p === 'background.js' ? 'hackeado' : files[p]!) })).rejects.toThrow();
    expect(d.writes).toEqual([]);
    expect(dec(d.files.get('background.js')!)).toBe('bg1');
  });

  test('si la red falla a mitad de la bajada tampoco se escribe nada', async () => {
    const files: Record<string, string> = { 'manifest.json': '{"v":2}', 'background.js': 'bg2' };
    const release = await releaseOf('2.0.0', files);
    const d = disk({});
    let n = 0;
    await expect(
      installUpdate({
        release,
        ...d,
        fetchBytes: async (p) => {
          if (++n === 2) throw new Error('sin red');
          return enc(files[p]!);
        },
      }),
    ).rejects.toThrow('sin red');
    expect(d.writes).toEqual([]);
  });

  test('un tamaño distinto al publicado se rechaza', async () => {
    const release = await releaseOf('2.0.0', { 'manifest.json': 'ab', 'background.js': 'cd' });
    await expect(installUpdate({ release, ...disk({}), fetchBytes: async () => enc('abc') })).rejects.toThrow('tamaño');
  });

  test('con todo igual no baja ni escribe nada', async () => {
    const files = { 'manifest.json': 'm', 'background.js': 'b' };
    const release = await releaseOf('2.0.0', files);
    const d = disk(files);
    expect(await changedFiles(release, d.readLocal)).toEqual([]);
    const never = async (): Promise<Uint8Array> => {
      throw new Error('no debía bajar');
    };
    expect(await installUpdate({ release, ...d, fetchBytes: never })).toEqual({ written: 0, unchanged: 2 });
  });
});

describe('carpeta elegida', () => {
  const folder = (files: Record<string, string>) => async (p: string) => (p in files ? enc(files[p]!) : null);
  test('la de la extensión sirve y dice su versión', async () => {
    const files = { 'manifest.json': '{"name":"Gavriel Tools","version":"0.77.0"}', 'background.js': 'x' };
    expect(await checkFolder(folder(files), 'Gavriel Tools')).toEqual({ ok: true, version: '0.77.0' });
  });
  test('otra carpeta, sin manifest, sin fondo o con manifest roto, no', async () => {
    expect((await checkFolder(folder({}), 'Gavriel Tools')).ok).toBe(false);
    expect((await checkFolder(folder({ 'manifest.json': '{"name":"Otra","version":"1"}', 'background.js': 'x' }), 'Gavriel Tools')).ok).toBe(false);
    expect((await checkFolder(folder({ 'manifest.json': '{"name":"Gavriel Tools","version":"1"}' }), 'Gavriel Tools')).ok).toBe(false);
    expect((await checkFolder(folder({ 'manifest.json': '{no es json' }), 'Gavriel Tools')).ok).toBe(false);
  });
});

describe('carpeta del navegador (fs-dir)', () => {
  /** Carpeta de mentira con la forma de FileSystemDirectoryHandle. */
  function fakeDir(): FileSystemDirectoryHandle {
    const dirs = new Map<string, FileSystemDirectoryHandle>();
    const files = new Map<string, Uint8Array>();
    return {
      async getDirectoryHandle(name: string, o?: { create?: boolean }) {
        if (!dirs.has(name)) {
          if (!o?.create) throw new Error('NotFound');
          dirs.set(name, fakeDir());
        }
        return dirs.get(name)!;
      },
      async getFileHandle(name: string, o?: { create?: boolean }) {
        if (!files.has(name) && !o?.create) throw new Error('NotFound');
        return {
          async getFile() {
            const data = files.get(name)!;
            return { arrayBuffer: async () => data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) };
          },
          async createWritable() {
            return { write: async (d: Uint8Array) => void files.set(name, new Uint8Array(d)), close: async () => {} };
          },
        };
      },
    } as unknown as FileSystemDirectoryHandle;
  }

  test('escribe y lee rutas con subcarpetas, creándolas; lo que no existe da null', async () => {
    const root = fakeDir();
    expect(await readFromDir(root, 'options/options.js')).toBeNull();
    await writeToDir(root, 'options/options.js', enc('hola'));
    expect(dec(await readFromDir(root, 'options/options.js'))).toBe('hola');
    expect(await readFromDir(root, 'options/otro.js')).toBeNull();
  });
});

describe('escritura que falla', () => {
  test('descarta el archivo a medio escribir (abort) en lugar de confirmarlo vacío o cortado (close)', async () => {
    const calls: string[] = [];
    const root = {
      async getFileHandle() {
        return {
          async createWritable() {
            return {
              write: async () => {
                throw new Error('disco lleno');
              },
              abort: async () => void calls.push('abort'),
              close: async () => void calls.push('close'),
            };
          },
        };
      },
    } as unknown as FileSystemDirectoryHandle;
    await expect(writeToDir(root, 'background.js', enc('x'))).rejects.toThrow('disco lleno');
    expect(calls).toEqual(['abort']);
  });
});

describe('release/ publicada en el repositorio', () => {
  test.skipIf(!existsSync('release/release.json'))('cada archivo coincide con su tamaño y su hash, y no hay _metadata', async () => {
    const release = parseRelease(JSON.parse(readFileSync('release/release.json', 'utf8')));
    expect(release).not.toBeNull();
    for (const f of release!.files) {
      const data = new Uint8Array(readFileSync(`release/${f.path}`));
      expect(data.length).toBe(f.size);
      expect(await sha256Hex(data)).toBe(f.sha256);
    }
    expect(release!.files.some((f) => f.path.includes('_metadata'))).toBe(false);
  });
});
