/**
 * Arreglos mínimos a pedidos de la propia página de Gavriel (mundo MAIN, net-tap.ts). Cada uno es una función pura con un alcance
 * cerrado: solo cambia el pedido exacto que se describe, nunca el cuerpo ni las cabeceras, y devuelve la misma URL si no corresponde.
 */

/**
 * «Cuentas» no cargaba: con la tabla sin orden, la página pide `GET /api/accounts?page=1&limit=25&sortBy=&sortDirection=asc…` y el
 * servidor contesta 400 («sortBy must be one of…»). Verificado el 3/12/2026: el mismo pedido sin el `sortBy` vacío da 200. Se quita
 * solo ese parámetro vacío y solo de la lista `/api/accounts`; el resto del pedido queda igual (mismo orden y mismo texto).
 */
export function fixEmptySort(url: string, method = 'GET'): string {
  if (method.toUpperCase() !== 'GET') return url;
  const at = url.indexOf('?');
  if (at < 0) return url;
  let path = url.slice(0, at);
  try {
    path = new URL(path, 'https://app.gavriel.com.ar').pathname;
  } catch {
    return url;
  }
  if (path !== '/api/accounts') return url;
  const kept = url
    .slice(at + 1)
    .split('&')
    .filter((part) => part !== 'sortBy=');
  const rest = kept.join('&');
  return rest.length === url.length - at - 1 ? url : `${url.slice(0, at)}${rest ? `?${rest}` : ''}`;
}
