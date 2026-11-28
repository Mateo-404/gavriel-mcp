/**
 * Servidor local de recarga para desarrollo (ver src/dev-reload.ts). Solo escucha en 127.0.0.1.
 *
 *   bun run dev:reload            levanta el servidor (déjalo corriendo)
 *   bun run reload                le pide que recargue la extensión (lo hace solo `GV_DEV=1 bun run build`)
 *
 * Las conexiones de la página web (con cabecera Origin que no sea de una extensión) se rechazan: ningún sitio puede
 * recargar la extensión.
 */
import { DEV_RELOAD_PORT } from '../src/dev-reload';

export const DEV_PORT = DEV_RELOAD_PORT; // el mismo número que usa la extensión
const HOST = '127.0.0.1';

/** Qué hacer con un pedido (pura, para probarla sin servidor). */
export type Route = { kind: 'upgrade' } | { kind: 'reload' } | { kind: 'reject'; status: number; body: string };

export function routeRequest(method: string, pathname: string, origin: string | null): Route {
  if (pathname === '/ws') {
    // Solo una extensión puede conectarse; un sitio web (Origin https://…) no
    return origin && !origin.startsWith('chrome-extension://') ? { kind: 'reject', status: 403, body: 'prohibido' } : { kind: 'upgrade' };
  }
  if (pathname === '/reload' && method === 'POST') {
    // Un navegador manda siempre Origin: solo el build (sin Origin) puede pedir la recarga
    return origin ? { kind: 'reject', status: 403, body: 'prohibido' } : { kind: 'reload' };
  }
  return { kind: 'reject', status: 404, body: 'no encontrado' };
}

/** Pide al servidor que mande «reload»; devuelve cuántas extensiones lo recibieron, o -1 si el servidor no está. */
export async function requestReload(port = DEV_PORT): Promise<number> {
  try {
    const response = await fetch(`http://${HOST}:${port}/reload`, { method: 'POST' });
    return Number((await response.text()).trim()) || 0;
  } catch {
    return -1;
  }
}

export function startDevReloadServer(port = DEV_PORT): Bun.Server<undefined> {
  const server: Bun.Server<undefined> = Bun.serve<undefined>({
    hostname: HOST,
    port,
    fetch(request, srv): Response | undefined {
      const route = routeRequest(request.method, new URL(request.url).pathname, request.headers.get('origin'));
      if (route.kind === 'reject') return new Response(route.body, { status: route.status });
      if (route.kind === 'upgrade') return srv.upgrade(request) ? undefined : new Response('se esperaba un WebSocket', { status: 400 });
      server.publish('reload', 'reload');
      return new Response(String(server.subscriberCount('reload')));
    },
    websocket: {
      open(ws): void {
        ws.subscribe('reload');
      },
      message(ws, message): void {
        if (String(message) === 'ping') ws.send('pong');
      },
    },
  });
  return server;
}

if (import.meta.main) {
  if (process.argv.includes('--ping')) {
    const n = await requestReload();
    console.log(n < 0 ? 'No hay servidor de recarga (bun run dev:reload).' : `Recarga pedida: ${n} extensión(es) conectada(s).`);
    process.exit(0);
  }
  const server = startDevReloadServer();
  console.log(`Servidor de recarga en ws://${HOST}:${server.port}/ws (Ctrl+C para salir)`);
}
