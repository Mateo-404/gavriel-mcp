/** DOM de happy-dom y un chrome.* mínimo para probar los módulos que tocan la página. */
import { GlobalRegistrator } from '@happy-dom/global-registrator';

GlobalRegistrator.register({ url: 'https://app.gavriel.com.ar/monitoring-panel' });

type Listener = (changes: Record<string, unknown>, area: string) => void;
const listeners: Listener[] = [];
const data: Record<string, unknown> = {};
const syncData: Record<string, unknown> = {};

export const chromeStub = {
  gets: 0,
  data,
  emit(changes: Record<string, unknown>): void {
    for (const fn of listeners) fn(changes, 'local');
  },
};

Object.assign(globalThis, {
  chrome: {
    runtime: {
      id: 'test-extension',
      getURL: (path: string) => `chrome-extension://test-extension/${path}`,
      // Como el fondo (font-server.ts): las tipografías se piden por mensaje y vuelven en base64
      sendMessage: async (message: { type?: string; file?: string }) => {
        if (message?.type !== 'gv-font' || !message.file) return undefined;
        const file = Bun.file(`static/fonts/${message.file}`);
        return (await file.exists()) ? Buffer.from(await file.arrayBuffer()).toString('base64') : null;
      },
    },
    storage: {
      local: {
        get: async (defaults: Record<string, unknown>) => {
          chromeStub.gets++;
          return { ...defaults, ...data };
        },
        set: async (patch: Record<string, unknown>) => {
          Object.assign(data, patch);
        },
        remove: async (keys: string | string[]) => {
          for (const key of Array.isArray(keys) ? keys : [keys]) delete data[key];
        },
      },
      // Atajos propios (shared/custom-keys.ts): sync aparte, vacío salvo que el test lo llene
      sync: {
        get: async (key: string) => (key in syncData ? { [key]: syncData[key] } : {}),
        set: async (patch: Record<string, unknown>) => void Object.assign(syncData, patch),
        remove: async (key: string) => void delete syncData[key],
      },
      onChanged: { addListener: (fn: Listener) => listeners.push(fn) },
    },
  },
  __chromeStub: chromeStub,
});

// happy-dom no trae FontFace ni document.fonts: versión mínima (las caras quedan en un Set para mirarlas en los tests)
class FakeFontFace {
  readonly status = 'loaded';
  readonly family: string;
  readonly source: ArrayBuffer | string;
  readonly descriptors: FontFaceDescriptors;
  constructor(family: string, source: ArrayBuffer | string, descriptors: FontFaceDescriptors = {}) {
    this.family = family;
    this.source = source;
    this.descriptors = descriptors;
  }
}
if (typeof (globalThis as { FontFace?: unknown }).FontFace === 'undefined') {
  Object.assign(globalThis, { FontFace: FakeFontFace });
  Object.defineProperty(document, 'fonts', { value: new Set<FakeFontFace>(), configurable: true });
}

// Los archivos de la extensión (chrome-extension://test-extension/<ruta>) salen de static/
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const prefix = 'chrome-extension://test-extension/';
  if (url.startsWith(prefix)) {
    const file = Bun.file(`static/${url.slice(prefix.length)}`);
    return (await file.exists()) ? new Response(file) : new Response(null, { status: 404 });
  }
  return realFetch(input, init);
}) as typeof fetch;
