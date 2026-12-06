import { afterAll, beforeAll, describe, expect, setSystemTime, test } from 'bun:test';
import { installNetTap } from '../../src/content/net-tap';
import { until } from '../until';

/**
 * Caché de listas y precarga del mundo de la página (net-tap.ts) con un XHR falso que cuenta lo que sale «a la red».
 * Lo que importa para el operador: nada de datos viejos después de una escritura, y la precarga solo lee.
 */
const realXhr = (globalThis as unknown as { XMLHttpRequest: unknown }).XMLHttpRequest;
const realFetch = (globalThis as unknown as { fetch: unknown }).fetch;

const network: { method: string; url: string; auth?: string | undefined }[] = [];
let reply = (url: string): string => JSON.stringify({ url, n: network.length });
let nextStatus = 200;

class FakeXhr extends EventTarget {
  status = 0;
  statusText = '';
  readyState = 0;
  responseType = '';
  responseText = '';
  response: unknown = '';
  private method = 'GET';
  private url = '';
  private auth?: string;
  open(method: string, url: string): void {
    this.method = method;
    this.url = url;
    this.readyState = 1;
  }
  setRequestHeader(name: string, value: string): void {
    if (name.toLowerCase() === 'authorization') this.auth = value;
  }
  getAllResponseHeaders(): string {
    return 'content-type: application/json\r\nx-new-token: secreto\r\n';
  }
  abort(): void {
    this.readyState = 0;
  }
  send(): void {
    network.push({ method: this.method, url: this.url, auth: this.auth });
    setTimeout(() => {
      this.status = nextStatus;
      this.statusText = 'OK';
      this.responseText = reply(this.url);
      this.response = this.responseText;
      this.readyState = 4;
      this.dispatchEvent(new Event('load'));
      this.dispatchEvent(new Event('loadend'));
    }, 5);
  }
}

/** El socket de la página, falso: net-tap solo le agrega un oyente cuando la página lo usa. */
class FakeWs extends EventTarget {
  url = 'wss://app.gavriel.com.ar/socket.io/?EIO=4&transport=websocket';
  send(_: string): void {}
  push(data: string): void {
    this.dispatchEvent(new MessageEvent('message', { data }));
  }
}
const realWs = (globalThis as unknown as { WebSocket: unknown }).WebSocket;

const fetchCalls: string[] = [];
/** Demora de la red falsa para fetch (una escritura lenta). */
let fetchDelay = 0;
beforeAll(() => {
  (globalThis as unknown as { WebSocket: unknown }).WebSocket = FakeWs;
  (globalThis as unknown as { XMLHttpRequest: unknown }).XMLHttpRequest = FakeXhr;
  (globalThis as unknown as { fetch: unknown }).fetch = async (input: string) => {
    fetchCalls.push(input);
    if (fetchDelay) await new Promise((r) => setTimeout(r, fetchDelay));
    return { ok: true, clone: () => ({ json: async () => ({}) }) };
  };
  document.documentElement.setAttribute('data-gv-dedupe', '');
  installNetTap();
});
afterAll(() => {
  (globalThis as unknown as { WebSocket: unknown }).WebSocket = realWs;
  (globalThis as unknown as { XMLHttpRequest: unknown }).XMLHttpRequest = realXhr;
  (globalThis as unknown as { fetch: unknown }).fetch = realFetch;
  document.documentElement.removeAttribute('data-gv-dedupe');
});

/** Pedido como lo hace axios en Gavriel; resuelve con el texto que recibió la página. */
function pageGet(url: string, auth = 'Bearer A'): Promise<string> {
  const xhr = new (globalThis.XMLHttpRequest as unknown as new () => FakeXhr)();
  xhr.open('GET', url);
  xhr.setRequestHeader('Authorization', auth);
  return new Promise((resolve) => {
    xhr.addEventListener('load', () => resolve(xhr.responseText));
    xhr.send();
  });
}
const hits = (url: string): number => network.filter((r) => r.url === url).length;

describe('caché de listas', () => {
  test('la segunda visita a una lista pesada sale de memoria aunque el token haya rotado', async () => {
    const url = '/api/cloud-devices-inventory';
    const first = await pageGet(url, 'Bearer A');
    const second = await pageGet(url, 'Bearer B');
    expect(second).toBe(first);
    expect(hits(url)).toBe(1);
  });

  test('una escritura por fetch (cierre rápido) vacía la caché', async () => {
    const url = '/api/users?limit=100';
    await pageGet(url);
    await (globalThis.fetch as unknown as (u: string, i: RequestInit) => Promise<unknown>)('/api/interventions/x', { method: 'PATCH' });
    await pageGet(url);
    expect(hits(url)).toBe(2);
  });

  test('una respuesta que viajaba durante una escritura no se guarda', async () => {
    const url = '/api/accounts?limit=100';
    const pending = pageGet(url);
    await (globalThis.fetch as unknown as (u: string, i: RequestInit) => Promise<unknown>)('/api/interventions/bulk-transition', { method: 'POST' });
    await pending;
    await pageGet(url);
    expect(hits(url)).toBe(2);
  });

  test('un pedido que salió DURANTE una escritura lenta no queda guardado (se vacía también al terminar)', async () => {
    const url = '/api/users?limit=100';
    const before = hits(url);
    fetchDelay = 40;
    const write = (globalThis.fetch as unknown as (u: string, i: RequestInit) => Promise<unknown>)('/api/interventions/y', { method: 'PATCH' });
    await pageGet(url); // sale y vuelve mientras la escritura todavía viaja: puede traer datos de antes
    await write;
    fetchDelay = 0;
    await pageGet(url);
    expect(hits(url) - before).toBe(2);
  });

  test('la lista de Eventos nunca sale de memoria (alarmas en vivo)', async () => {
    const url = '/api/events?page=1&limit=25&sortBy=receivedAt';
    await pageGet(url);
    await pageGet(url);
    expect(hits(url)).toBe(2);
  });
});

describe('pantalla de la cuenta: caché por evento', () => {
  const ws = new FakeWs();
  beforeAll(() => {
    ws.send('2'); // primer «ping»: net-tap se engancha a este socket
  });
  const ev = '/api/events?page=1&limit=25&accountId=A1&excludeOperationalEvents=true';
  const open = '/api/interventions/account/A1/open';

  test('avisos de otras cuentas: se reutiliza; aviso de esta cuenta o sin cuenta: se pide', async () => {
    ws.push('3');
    await pageGet(ev);
    await pageGet(open);
    ws.push('42["events-update",{"accountId":"OTRA","event":{"accountId":"OTRA"}}]');
    await pageGet(ev);
    await pageGet(open);
    expect(hits(ev)).toBe(1);
    expect(hits(open)).toBe(1);
    ws.push('42["events-update",{"accountId":"A1"}]');
    await pageGet(ev);
    expect(hits(ev)).toBe(2);
    ws.push('42["pending-events-update",{"type":"x"}]');
    await pageGet(open);
    expect(hits(open)).toBe(2);
  });

  test('un aviso que llega mientras el pedido viaja hace que la respuesta no se reutilice', async () => {
    const url = '/api/events?page=2&limit=25&accountId=A1';
    ws.push('3');
    const p = pageGet(url);
    ws.push('42["new-event",{"event":{"accountId":"A1"}}]');
    await p;
    await pageGet(url);
    expect(hits(url)).toBe(2);
  });

  test('la lista general de Eventos (sin cuenta) nunca se reutiliza', async () => {
    ws.push('3');
    const url = '/api/events?page=1&limit=25&sortBy=receivedAt';
    const before = hits(url);
    await pageGet(url);
    await pageGet(url);
    expect(hits(url)).toBe(before + 2);
  });
});

describe('precarga al pasar el mouse por el menú', () => {
  test('pide una vez, solo GET, solo las listas de esa pantalla, y el clic la reutiliza', async () => {
    document.body.innerHTML = '<nav><a href="/tickets">Tickets</a><a href="/dashboard">Dashboard</a></nav>';
    const before = network.length;
    // la caché quedó con datos de los tests anteriores: se vacía con una escritura
    await (globalThis.fetch as unknown as (u: string, i: RequestInit) => Promise<unknown>)('/api/x', { method: 'POST' });
    document.querySelector('a[href="/dashboard"]')!.dispatchEvent(new Event('pointerover', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 300));
    expect(network.length).toBe(before); // el Dashboard no se precarga
    document.querySelector('a[href="/tickets"]')!.dispatchEvent(new Event('pointerover', { bubbles: true }));
    await until(() => network.length === before + 2);
    const pre = network.slice(before);
    expect(pre.map((r) => r.url).sort()).toEqual(['/api/accounts?limit=100', '/api/users?limit=100']);
    expect(pre.every((r) => r.method === 'GET' && r.auth === 'Bearer A')).toBe(true);
    // el clic de la página llega mientras la precarga viaja o después: no sale nada nuevo
    await Promise.all([pageGet('/api/accounts?limit=100'), pageGet('/api/users?limit=100')]);
    expect(network.length).toBe(before + 2);
    reply = (url) => JSON.stringify({ url, n: network.length });
  });

  test('un pedido que espera una precarga y se cancela no se manda ni se responde', async () => {
    document.body.innerHTML = '<nav><a href="/devices-inventory">Dispositivos</a></nav>';
    await (globalThis.fetch as unknown as (u: string, i: RequestInit) => Promise<unknown>)('/api/x', { method: 'POST' });
    const before = network.length;
    document.querySelector('a')!.dispatchEvent(new Event('pointerover', { bubbles: true }));
    await until(() => network.length === before + 1);
    const xhr = new (globalThis.XMLHttpRequest as unknown as new () => FakeXhr)();
    let loaded = false;
    xhr.addEventListener('load', () => (loaded = true));
    xhr.open('GET', '/api/cloud-devices-inventory');
    xhr.send();
    xhr.abort();
    await new Promise((r) => setTimeout(r, 60));
    expect(loaded).toBe(false);
    expect(network.length).toBe(before + 1);
  });

  // Último: deja la precarga apagada para el resto del archivo
  test('cuenta cómo le fue y, si el servidor la rechaza (401), se apaga sola', async () => {
    document.body.innerHTML = '<nav><a href="/events">Eventos</a><a href="/tickets">Tickets</a></nav>';
    await (globalThis.fetch as unknown as (u: string, i: RequestInit) => Promise<unknown>)('/api/x', { method: 'POST' });
    expect(document.documentElement.getAttribute('data-gv-warm')).toMatch(/^ok:\d+ 401:0 otros:0$/);
    nextStatus = 401;
    const before = network.length;
    document.querySelector('a[href="/events"]')!.dispatchEvent(new Event('pointerover', { bubbles: true }));
    await until(() => network.length === before + 1);
    await until(() => (document.documentElement.getAttribute('data-gv-warm') ?? '').includes('apagada'));
    expect(document.documentElement.getAttribute('data-gv-warm')).toContain('401:1');
    nextStatus = 200;
    document.querySelector('a[href="/tickets"]')!.dispatchEvent(new Event('pointerover', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 400));
    expect(network.length).toBe(before + 1); // ya no precarga
  });
});

describe('ráfagas: pedidos idénticos', () => {
  const ws = new FakeWs();
  const pending = '/api/events/accounts-with-pending-events';
  // pending-events se reenvía al mundo aislado y queda para la repetición (compartida con otros archivos de test):
  // una respuesta que no es JSON no se reenvía y no ensucia la base de avisos de test/dom/net-tap.test.ts
  const plain = reply;
  beforeAll(() => {
    ws.send('2');
    reply = (url) => (url.includes('pending') ? `sin-json-${network.length}` : plain(url));
  });
  afterAll(() => {
    reply = plain;
  });

  test('dos GET idénticos a la vez: uno solo sale a la red y los dos reciben la misma respuesta', async () => {
    const url = '/api/citizen-reports?page=1&limit=1';
    const [a, b] = await Promise.all([pageGet(url), pageGet(url)]);
    expect(b).toBe(a);
    expect(hits(url)).toBe(1);
  });

  test('pending-events: se reutiliza (hasta 15 s) sin avisos; con un aviso del socket se pide de nuevo', async () => {
    ws.push('3');
    await pageGet(pending);
    await pageGet(pending);
    expect(hits(pending)).toBe(1);
    ws.push('42["pending-events-update",{"type":"x"}]');
    await pageGet(pending);
    expect(hits(pending)).toBe(2);
    ws.push('42["new-event",{"accountId":"Z9"}]'); // de una cuenta cualquiera también cuenta
    await pageGet(pending);
    expect(hits(pending)).toBe(3);
  });

  test('otras rutas ya respondidas no se reutilizan (solo en vuelo)', async () => {
    const url = '/api/events?page=1&limit=50';
    await pageGet(url);
    await pageGet(url);
    expect(hits(url)).toBe(2);
  });

  test('un aviso mientras viaja: el segundo no espera, sale de verdad', async () => {
    const url = '/api/sip/me';
    const first = pageGet(url);
    ws.push('42["events-update",{"accountId":"A1"}]');
    const second = pageGet(url);
    await Promise.all([first, second]);
    expect(hits(url)).toBe(2);
  });

  test('las subrutas con nombre de /api/accounts ya no se guardan como si fueran una cuenta', async () => {
    const url = '/api/accounts/map-markers';
    await pageGet(url);
    await pageGet(url);
    expect(hits(url)).toBe(2);
  });
});

describe('reconexión y tiempo real caído', () => {
  const pending = '/api/events/accounts-with-pending-events';
  const plain = reply;
  beforeAll(() => {
    reply = (url) => (url.includes('pending') ? `sin-json-${network.length}` : plain(url));
  });
  afterAll(() => {
    reply = plain;
    setSystemTime();
  });

  test('un socket nuevo (reconexión) descarta lo guardado: el pedido siguiente sale a la red', async () => {
    const first = new FakeWs();
    first.send('2');
    first.push('3');
    const before = hits(pending);
    await pageGet(pending);
    await pageGet(pending);
    expect(hits(pending)).toBe(before + 1); // socket vivo y callado: se reutiliza
    const again = new FakeWs();
    again.send('2'); // Gavriel abrió otro socket: se reconectó
    again.push('3');
    await pageGet(pending);
    expect(hits(pending)).toBe(before + 2);
  });

  test('si el socket deja de responder se marca <html data-gv-socket-down> y se quita al volver', async () => {
    const ws = new FakeWs();
    ws.send('2');
    ws.push('3');
    setSystemTime(new Date(Date.now() + 40_000)); // 40 s sin ningún mensaje
    expect(await until(() => document.documentElement.hasAttribute('data-gv-socket-down'), 6000)).toBe(true);
    setSystemTime();
    ws.push('3');
    expect(await until(() => !document.documentElement.hasAttribute('data-gv-socket-down'), 6000)).toBe(true);
  }, 15_000);
});
