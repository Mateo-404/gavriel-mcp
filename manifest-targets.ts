/** Manifest de cada navegador a partir de static/manifest.json (una sola fuente de verdad). */

export type Manifest = Record<string, unknown> & { version: string };

export const FIREFOX_ID = 'gavriel-tools@gavriel-extension.local';
/** Firefox soporta `world: "MAIN"` en content scripts desde la 128. */
export const FIREFOX_MIN_VERSION = '128.0';
const SITE = 'https://app.gavriel.com.ar/*';
/** Pestañas de música que el reproductor de la barra puede controlar. */
const MUSIC_SITES = ['https://open.spotify.com/*', 'https://music.youtube.com/*'];
/** El CSS de Geist de Google Fonts se redirige a uno vacío de la extensión (rules/fonts.json): redirigir exige permiso de host. */
const FONTS_CSS = 'https://fonts.googleapis.com/*';
/** Versiones publicadas para actualizar la extensión sin comandos (shared/updater.ts): solo la rama `extension-release` (la publica GitHub Actions). */
const RELEASES = 'https://raw.githubusercontent.com/Mateo-404/gavriel-mcp/extension-release/*';

/** Versión mínima de Chrome: el código sale en JS moderno (sin transpilar a versiones viejas). */
export const CHROME_MIN_VERSION = '120';

export function forChrome(base: Manifest, version: string): Manifest {
  return {
    ...base,
    version,
    minimum_chrome_version: CHROME_MIN_VERSION,
    // Chrome 148+: los mensajes viajan por structured clone (los cuadros de video van como bytes, sin base64); antes se ignora y sigue JSON
    message_serialization: 'structured_clone',
    background: { service_worker: 'background.js' },
    // Deja el botón en gris fuera de Gavriel y las pestañas de música
    permissions: [...((base.permissions as string[] | undefined) ?? []), 'declarativeContent'],
    // Cambiar cabeceras de respuesta (caché) exige permiso sobre el sitio
    host_permissions: [SITE, ...MUSIC_SITES, FONTS_CSS, RELEASES],
  };
}

export function forFirefox(base: Manifest, version: string): Manifest {
  return {
    ...base,
    version,
    // Firefox MV3 usa páginas de fondo (no service workers)
    background: { scripts: ['background.js'] },
    // Firefox exige un id para guardar datos de forma estable y, desde la 140, declarar si recolecta datos
    browser_specific_settings: {
      gecko: {
        id: FIREFOX_ID,
        strict_min_version: FIREFOX_MIN_VERSION,
        data_collection_permissions: { required: ['none'] },
      },
    },
    // En Firefox los permisos de sitio de un MV3 se piden aparte de los content scripts
    host_permissions: [SITE, ...MUSIC_SITES, FONTS_CSS],
  };
}
