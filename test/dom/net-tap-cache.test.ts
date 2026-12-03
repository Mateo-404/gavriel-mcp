import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { installNetTap } from '../../src/content/net-tap';
import { until } from '../until';

/**
 * Caché de listas y precarga del mundo de la página (net-tap.ts) con un XHR falso que cuenta lo que sale «a la red».
 * Lo que importa para el operador: nada de datos viejos después de una escritura, y la precarga solo lee.
 */
const realXhr = (globalThis as unknown as { XMLHttpRequest: unknown }).XMLHttpRequest;
const realFetch = (globalThis as unknown as { fetch: unknown }).fetch;

const network: { method: string; url: string; auth?: string }[] = [];
let reply = (url: string): string => JSON.stringify({ url, n: network.length });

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
      this.status = 200;
      this.statusText = 'OK';
      this.responseText = reply(this.url);
      this.response = this.responseText;
      this.readyState = 4;
      this.dispatchEvent(new Event('load'));
      this.dispatchEvent(new Event('loadend'));
    }, 5);
  }
}

const fetchCalls: string[] = [];
beforeAll(() => {
  (globalThis as unknown as { XMLHttpRequest: unknown }).XMLHttpRequest = FakeXhr;
  (globalThis as unknown as { fetch: unknown }).fetch = async (input: string) => {
    fetchCalls.push(input);
    return { ok: true, clone: () => ({ json: async () => ({}) }) };
  };
  document.documentElement.setAttribute('data-gv-dedupe', '');
  installNetTap();
});
afterAll(() => {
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

  test('la lista de Eventos nunca sale de memoria (alarmas en vivo)', async () => {
    const url = '/api/events?page=1&limit=25&sortBy=receivedAt';
    await pageGet(url);
    await pageGet(url);
    expect(hits(url)).toBe(2);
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
});
