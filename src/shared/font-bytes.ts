/**
 * Tipografías de la extensión pedidas al fondo por mensaje (ver font-server.ts y content/fonts.ts). Lógica pura y compartida.
 *
 * Por qué no `fetch` desde el content script: verificado en vivo el 5/12/2026, ese pedido también pasa por el service worker
 * de Gavriel, que intenta guardarlo con Cache.put y deja un error por archivo («Request scheme 'chrome-extension' is
 * unsupported»). El fondo de la extensión lee sus propios archivos sin pasar por la página.
 */
export const FONT_MESSAGE = 'gv-font';
/** Solo archivos .woff2 de la carpeta fonts/ (sin rutas ni nada raro). */
export const isFontFile = (file: unknown): file is string => typeof file === 'string' && /^[\w-]+(?:\.[\w-]+)*\.woff2$/.test(file) && file.length <= 80;

type B64 = Uint8Array & { toBase64?: () => string };
const fromB64 = (Uint8Array as unknown as { fromBase64?: (s: string) => Uint8Array }).fromBase64;

/** Chrome 140+ trae toBase64/fromBase64 nativos (≈200× más rápidos que el bucle con btoa); el bucle queda de respaldo. */
export function bytesToBase64(bytes: Uint8Array): string {
  const fast = (bytes as B64).toBase64;
  if (typeof fast === 'function') return fast.call(bytes);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

export function base64ToBytes(text: string): Uint8Array<ArrayBuffer> {
  if (typeof fromB64 === 'function') return fromB64(text) as Uint8Array<ArrayBuffer>;
  return new Uint8Array(base64ToBuffer(text));
}

export function base64ToBuffer(text: string): ArrayBuffer {
  const binary = atob(text);
  const out = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out.buffer;
}
