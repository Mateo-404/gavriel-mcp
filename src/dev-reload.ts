/**
 * Recarga automática de la extensión, SOLO EN DESARROLLO (build con `GV_DEV=1`; en producción este módulo no entra al paquete:
 * `__GV_DEV__` vale false y el compilador lo quita, hay un test que lo comprueba).
 *
 * El fondo se conecta por WebSocket al servidor local de `scripts/dev-reload.ts` (solo 127.0.0.1). Cuando un build termina, el
 * servidor manda «reload» y la extensión llama a `chrome.runtime.reload()`: no hace falta ir a chrome://extensions. El socket
 * abierto, con un ping cada 20 s, evita que el service worker se duerma. Si el servidor no está, reintenta con espera creciente.
 *
 * Las pestañas de Gavriel que ya estaban abiertas quedan con el script viejo hasta recargarlas (F5): acá no se recargan solas
 * para no cortar a quien esté en una llamada o escribiendo una resolución.
 */
export const DEV_RELOAD_PORT = 35729;

export interface DevSocket {
  onopen: (() => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: (() => void) | null;
  onerror: (() => void) | null;
  send: (data: string) => void;
  close: () => void;
}

export interface DevReloadDeps {
  open?: (url: string) => DevSocket;
  reload?: () => void;
  setTimer?: (fn: () => void, ms: number) => unknown;
  setTick?: (fn: () => void, ms: number) => unknown;
  clearTick?: (id: unknown) => void;
}

const MIN_DELAY_MS = 1000;
const MAX_DELAY_MS = 30_000;
const PING_MS = 20_000;

export function installDevReload(deps: DevReloadDeps = {}): void {
  const open = deps.open ?? ((url: string) => new WebSocket(url) as unknown as DevSocket);
  const reload = deps.reload ?? ((): void => chrome.runtime.reload());
  const setTimer = deps.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const setTick = deps.setTick ?? ((fn: () => void, ms: number) => setInterval(fn, ms));
  const clearTick = deps.clearTick ?? ((id: unknown) => clearInterval(id as ReturnType<typeof setInterval>));
  let delay = MIN_DELAY_MS;

  const retry = (): void => {
    setTimer(connect, delay);
    delay = Math.min(delay * 2, MAX_DELAY_MS);
  };

  function connect(): void {
    let socket: DevSocket;
    try {
      socket = open(`ws://127.0.0.1:${DEV_RELOAD_PORT}/ws`);
    } catch {
      return retry();
    }
    let ping: unknown;
    let closed = false;
    const finish = (): void => {
      if (closed) return;
      closed = true;
      if (ping !== undefined) clearTick(ping);
      retry();
    };
    socket.onopen = () => {
      delay = MIN_DELAY_MS;
      ping = setTick(() => socket.send('ping'), PING_MS);
    };
    socket.onmessage = (event) => {
      if (String(event.data) === 'reload') reload();
    };
    socket.onclose = finish;
    socket.onerror = () => {
      socket.close();
      finish();
    };
  }

  connect();
}
