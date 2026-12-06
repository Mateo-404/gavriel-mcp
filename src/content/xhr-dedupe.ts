import { fault } from '../shared/fault';
import { type CachedResponse, headerValue } from '../shared/dedupe';

/** Propiedades que se fingen en el objeto al responder desde memoria (open() las borra si la página reutiliza el XHR). */
export const SERVED_PROPS = ['getAllResponseHeaders', 'getResponseHeader', 'status', 'statusText', 'responseURL', 'readyState', 'responseText', 'response'] as const;

/**
 * Responde un XMLHttpRequest desde memoria, con los mismos estados y eventos que uno real
 * (readyState 2, 3 y 4, `readystatechange`, `load`, `loadend`) para que axios lo trate igual.
 * Devuelve false (sin tocar nada) si algo falla antes de empezar; el llamador manda el pedido de verdad.
 */
export function serveFromCache(xhr: XMLHttpRequest, url: string, cached: CachedResponse): boolean {
  // Solo texto o JSON (lo único que se guarda); un blob o arraybuffer va por la red
  if (xhr.responseType !== '' && xhr.responseType !== 'text' && xhr.responseType !== 'json') return false;
  try {
    const define = (name: string, value: unknown): void => {
      Object.defineProperty(xhr, name, { value, configurable: true, writable: true });
    };
    const fire = (type: string): void => {
      const size = cached.text.length;
      xhr.dispatchEvent(new ProgressEvent(type, { lengthComputable: true, loaded: size, total: size }));
    };
    const parsed: unknown = xhr.responseType === 'json' ? JSON.parse(cached.text) : undefined;

    define('getAllResponseHeaders', () => cached.headers);
    define('getResponseHeader', (name: string) => headerValue(cached.headers, name));
    xhr.dispatchEvent(new ProgressEvent('loadstart'));
    setTimeout(() => {
      if ((xhr as XMLHttpRequest & { __gvAborted?: boolean }).__gvAborted) return; // la página lo canceló: no se responde
      define('status', cached.status);
      define('statusText', cached.statusText);
      define('responseURL', new URL(url, location.href).href);
      define('readyState', 2);
      xhr.dispatchEvent(new Event('readystatechange'));
      define('readyState', 3);
      xhr.dispatchEvent(new Event('readystatechange'));
      define('responseText', xhr.responseType === '' || xhr.responseType === 'text' ? cached.text : '');
      define('response', xhr.responseType === 'json' ? parsed : cached.text);
      define('readyState', 4);
      xhr.dispatchEvent(new Event('readystatechange'));
      fire('load');
      fire('loadend');
    }, 0);
    return true;
  } catch (error) {
    fault('net-serve', error);
    return false;
  }
}
