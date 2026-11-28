import { describe, expect, test } from 'bun:test';
import { type DevSocket, DEV_RELOAD_PORT, installDevReload } from '../src/dev-reload';
import { DEV_PORT, requestReload, routeRequest } from '../scripts/dev-reload';

/** Socket y reloj de mentira para probar el cliente de la extensión sin red ni esperas. */
function fakes() {
  const sockets: Array<DevSocket & { sent: string[]; url: string }> = [];
  const timers: Array<{ fn: () => void; ms: number }> = [];
  const ticks: Array<{ fn: () => void; ms: number; cleared: boolean }> = [];
  let reloads = 0;
  const deps = {
    open: (url: string) => {
      const socket = { url, sent: [] as string[], onopen: null, onmessage: null, onclose: null, onerror: null, send: (d: string) => void socket.sent.push(d), close: () => void socket.onclose?.() } as DevSocket & { sent: string[]; url: string };
      sockets.push(socket);
      return socket;
    },
    reload: () => void reloads++,
    setTimer: (fn: () => void, ms: number) => void timers.push({ fn, ms }),
    setTick: (fn: () => void, ms: number) => {
      const tick = { fn, ms, cleared: false };
      ticks.push(tick);
      return tick;
    },
    clearTick: (id: unknown) => void ((id as { cleared: boolean }).cleared = true),
  };
  return { deps, sockets, timers, ticks, reloads: () => reloads };
}

describe('recarga automática (cliente de la extensión, solo desarrollo)', () => {
  test('se conecta al servidor local, hace ping cada 20 s y recarga solo con «reload»', () => {
    const f = fakes();
    installDevReload(f.deps);
    expect(f.sockets).toHaveLength(1);
    expect(f.sockets[0]!.url).toBe(`ws://127.0.0.1:${DEV_RELOAD_PORT}/ws`); // solo la máquina local
    f.sockets[0]!.onopen!();
    expect(f.ticks[0]!.ms).toBe(20_000);
    f.ticks[0]!.fn();
    expect(f.sockets[0]!.sent).toEqual(['ping']);
    f.sockets[0]!.onmessage!({ data: 'pong' });
    f.sockets[0]!.onmessage!({ data: 'otra cosa' });
    expect(f.reloads()).toBe(0);
    f.sockets[0]!.onmessage!({ data: 'reload' });
    expect(f.reloads()).toBe(1);
  });

  test('si el servidor no está, reintenta con espera creciente (1, 2, 4… hasta 30 s) y la espera vuelve a 1 s al conectar', () => {
    const f = fakes();
    installDevReload(f.deps);
    for (let i = 0; i < 7; i++) {
      f.sockets.at(-1)!.onclose!(); // se cayó o nunca conectó
      f.timers.at(-1)!.fn(); // llega el reintento
    }
    expect(f.timers.map((t) => t.ms)).toEqual([1000, 2000, 4000, 8000, 16_000, 30_000, 30_000]);
    f.sockets.at(-1)!.onopen!();
    f.sockets.at(-1)!.onclose!();
    expect(f.timers.at(-1)!.ms).toBe(1000);
    expect(f.ticks.at(-1)!.cleared).toBe(true); // el ping se detiene con el socket
  });

  test('un error cierra el socket y programa un solo reintento (no se duplican)', () => {
    const f = fakes();
    installDevReload(f.deps);
    f.sockets[0]!.onerror!(); // close() dispara onclose y después el propio error: un solo reintento
    expect(f.timers).toHaveLength(1);
  });

  test('si abrir el socket tira una excepción, reintenta en vez de romper el fondo', () => {
    const f = fakes();
    let first = true;
    installDevReload({ ...f.deps, open: (url) => { if (first) { first = false; throw new Error('sin red'); } return f.deps.open(url); } });
    expect(f.timers).toHaveLength(1);
    f.timers[0]!.fn();
    expect(f.sockets).toHaveLength(1);
  });
});

describe('servidor local de recarga (reglas de acceso)', () => {
  test('usa el mismo puerto que la extensión', () => {
    expect(DEV_PORT).toBe(DEV_RELOAD_PORT);
  });

  test('solo una extensión se conecta y solo el build (sin Origin) pide la recarga', () => {
    expect(routeRequest('GET', '/ws', null)).toEqual({ kind: 'upgrade' });
    expect(routeRequest('GET', '/ws', 'chrome-extension://abc')).toEqual({ kind: 'upgrade' });
    expect(routeRequest('POST', '/reload', null)).toEqual({ kind: 'reload' });
    // una página web, aunque sea de la propia Gavriel, no puede conectarse ni pedir recarga
    for (const origin of ['https://evil.example', 'https://app.gavriel.com.ar', 'http://127.0.0.1:35729', 'null']) {
      expect(routeRequest('GET', '/ws', origin)).toMatchObject({ kind: 'reject', status: 403 });
      expect(routeRequest('POST', '/reload', origin)).toMatchObject({ kind: 'reject', status: 403 });
    }
    // el resto no existe
    expect(routeRequest('GET', '/reload', null)).toMatchObject({ kind: 'reject', status: 404 });
    expect(routeRequest('POST', '/otra', null)).toMatchObject({ kind: 'reject', status: 404 });
  });

  test('sin servidor, pedir la recarga dice -1 y no rompe el build', async () => {
    expect(await requestReload(1)).toBe(-1); // el puerto 1 no tiene a nadie
  });
});

describe('el paquete de producción no lleva la recarga automática', () => {
  const build = async (dev: boolean): Promise<string> => {
    const result = await Bun.build({ entrypoints: ['src/background.ts'], target: 'browser', format: 'iife', minify: true, define: { __GV_DEV__: dev ? 'true' : 'false' } });
    expect(result.success).toBe(true);
    return result.outputs[0]!.text();
  };

  test('con __GV_DEV__ en false no queda ni el puerto, ni la dirección local, ni la llamada a recargar', async () => {
    const prod = await build(false);
    expect(prod).not.toContain(String(DEV_RELOAD_PORT));
    expect(prod).not.toContain('127.0.0.1');
    expect(prod).not.toContain('runtime.reload');
  });

  test('con __GV_DEV__ en true sí está (si no, la recarga no andaría)', async () => {
    const dev = await build(true);
    expect(dev).toContain(String(DEV_RELOAD_PORT));
    expect(dev).toContain('runtime.reload');
  });
});
