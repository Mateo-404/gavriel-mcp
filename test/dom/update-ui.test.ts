import { describe, expect, test } from 'bun:test';
import { RELEASE_BASE, UPDATE_DONE_KEY, UPDATE_INFO_KEY, sha256Hex } from '../../src/shared/updater';
import { readFromDir, writeToDir } from '../../src/shared/fs-dir';
import { until } from '../until';

/** Carpeta de mentira con la forma de FileSystemDirectoryHandle (y sus permisos). */
function fakeDir(name = 'gavriel-tools'): FileSystemDirectoryHandle {
  const dirs = new Map<string, FileSystemDirectoryHandle>();
  const files = new Map<string, Uint8Array>();
  return {
    name,
    async queryPermission() {
      return 'granted';
    },
    async requestPermission() {
      return 'granted';
    },
    async getDirectoryHandle(n: string, o?: { create?: boolean }) {
      if (!dirs.has(n)) {
        if (!o?.create) throw new Error('NotFound');
        dirs.set(n, fakeDir(n));
      }
      return dirs.get(n)!;
    },
    async getFileHandle(n: string, o?: { create?: boolean }) {
      if (!files.has(n) && !o?.create) throw new Error('NotFound');
      return {
        async getFile() {
          const d = files.get(n)!;
          return { arrayBuffer: async () => d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength) };
        },
        async createWritable() {
          return { write: async (d: Uint8Array) => void files.set(n, new Uint8Array(d)), close: async () => {} };
        },
      };
    },
  } as unknown as FileSystemDirectoryHandle;
}

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
const dec = (b: Uint8Array | null): string => new TextDecoder().decode(b ?? new Uint8Array());

describe('Opciones › Actualizaciones (de punta a punta, con carpeta y red de mentira)', () => {
  test('detecta la versión nueva, pide la carpeta, baja solo lo que cambió, escribe y recarga', async () => {
    const published: Record<string, string> = {
      'manifest.json': JSON.stringify({ name: 'Gavriel Tools', version: '0.78.0' }),
      'background.js': 'fondo nuevo',
      'options/options.js': 'ajustes nuevos',
      'fonts/a.woff2': 'FUENTE',
    };
    const release = {
      version: '0.78.0',
      notes: 'rueda con letras',
      files: await Promise.all(Object.entries(published).map(async ([path, t]) => ({ path, size: enc(t).length, sha256: await sha256Hex(enc(t)) }))),
    };
    const requested: string[] = [];
    globalThis.fetch = (async (url: string) => {
      requested.push(url);
      const path = url.slice(RELEASE_BASE.length);
      if (path === 'release.json') return new Response(JSON.stringify(release));
      return published[path] === undefined ? new Response('no', { status: 404 }) : new Response(published[path]!);
    }) as typeof fetch;

    // La carpeta de la extensión instalada: versión vieja, con la fuente ya igual
    const folder = fakeDir();
    await writeToDir(folder, 'manifest.json', enc(JSON.stringify({ name: 'Gavriel Tools', version: '0.77.0' })));
    await writeToDir(folder, 'background.js', enc('fondo viejo'));
    await writeToDir(folder, 'options/options.js', enc('ajustes viejos'));
    await writeToDir(folder, 'fonts/a.woff2', enc('FUENTE'));

    let reloaded = 0;
    const badges: string[] = [];
    Object.assign((globalThis as unknown as { chrome: { runtime: object } }).chrome.runtime, { getManifest: () => ({ version: '0.77.0' }), reload: () => reloaded++ });
    Object.assign((globalThis as unknown as { chrome: object }).chrome, { action: { setBadgeText: async ({ text }: { text: string }) => void badges.push(text), setBadgeBackgroundColor: async () => {} } });
    window.showDirectoryPicker = async () => folder;

    document.body.innerHTML = (await Bun.file('static/options/options.html').text()).replace(/<script[\s\S]*?<\/script>|<link[^>]*>/g, '');
    await import('../../src/options/update-ui');

    const status = (): string => document.getElementById('update-status')!.textContent ?? '';
    const apply = document.getElementById('update-apply') as HTMLButtonElement;
    await until(() => status().includes('Disponible: v0.78.0'));
    expect(status()).toContain('rueda con letras'); // las novedades
    expect(badges).toContain('↑'); // el botón de la extensión avisa
    expect(apply.disabled).toBe(true); // sin carpeta todavía

    document.getElementById('update-pick')!.click();
    await until(() => !apply.disabled);
    expect(document.getElementById('update-folder')!.textContent).toContain('gavriel-tools');

    apply.click();
    await until(() => reloaded === 1);
    expect(dec(await readFromDir(folder, 'background.js'))).toBe('fondo nuevo');
    expect(dec(await readFromDir(folder, 'options/options.js'))).toBe('ajustes nuevos');
    expect(JSON.parse(dec(await readFromDir(folder, 'manifest.json'))).version).toBe('0.78.0');
    expect(requested.filter((u) => u.endsWith('a.woff2'))).toEqual([]); // la fuente no cambió: no se bajó
    const stored = (globalThis as unknown as { __chromeStub: { data: Record<string, unknown> } }).__chromeStub.data;
    expect(stored[UPDATE_DONE_KEY]).toMatchObject({ version: '0.78.0' });
    expect(stored[UPDATE_INFO_KEY]).toMatchObject({ latest: '0.78.0', available: true });
  });
});
