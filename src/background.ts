/**
 * Fondo de la extensión: mantiene al día el bloqueo de red de los sonidos elegidos.
 * Corre como service worker en Chrome y como script de fondo en Firefox; se despierta al instalar,
 * al abrir el navegador y cada vez que cambian los ajustes de sonido.
 */
import { readSettings, touches } from './shared/storage';
import { installMediaRouter } from './media-router';
import { installVoiceRouter } from './voice-router';
import { installNotifications } from './notifications';
import { installDevReload } from './dev-reload';
import { installActionGate } from './action-gate';
import { installUpdateCheck } from './updates';
import { installFontServer } from './font-server';
import { installMiguelServer } from './miguel-server';
import { CACHE_RULESET, FONTS_RULESET, PUSH_RULESET, syncSoundRules } from './shared/sound-rules';
import { SOUND_FILES_INDEX, sanitizeIndex } from './shared/sound-files';

/** Deja a la vista (Ajustes y atributo de <html>) qué reglas quedaron activas, o por qué fallaron. */
async function publishStatus(error: unknown = null): Promise<void> {
  try {
    const [rulesets, dynamic] = await Promise.all([
      chrome.declarativeNetRequest.getEnabledRulesets(),
      chrome.declarativeNetRequest.getDynamicRules(),
    ]);
    await chrome.storage.local.set({
      netStatus: {
        version: chrome.runtime.getManifest().version,
        rulesets,
        dynamic: dynamic.length,
        error: error ? String(error) : null,
      },
    });
  } catch {
    /* sin estado que publicar */
  }
}

async function sync(): Promise<void> {
  try {
    const { mutedSounds, muteEnabled, cacheAssets, localFonts, blockPush } = await readSettings();
    // Los reemplazados tampoco se descargan: suena el archivo del usuario (ver shared/sound-files.ts)
    const replaced = Object.keys(sanitizeIndex((await chrome.storage.local.get(SOUND_FILES_INDEX))[SOUND_FILES_INDEX]));
    await syncSoundRules(chrome.declarativeNetRequest, mutedSounds, muteEnabled, replaced);
    // Caché de los archivos con hash: un conjunto de reglas estáticas que se enciende o apaga
    await chrome.declarativeNetRequest.updateEnabledRulesets({
      enableRulesetIds: [cacheAssets && CACHE_RULESET, localFonts && FONTS_RULESET, blockPush && PUSH_RULESET].filter((id): id is string => !!id),
      disableRulesetIds: [!cacheAssets && CACHE_RULESET, !localFonts && FONTS_RULESET, !blockPush && PUSH_RULESET].filter((id): id is string => !!id),
    });
    await publishStatus();
  } catch (error) {
    console.warn('[Gavriel Tools] no se pudo actualizar el bloqueo de sonidos:', error);
    await publishStatus(error);
  }
}

installNotifications();
if (__GV_DEV__) installDevReload(); // solo en builds de desarrollo (GV_DEV=1); en producción se elimina
installActionGate();
installUpdateCheck(); // ¿hay una versión nueva en GitHub? (al abrir el navegador)
installFontServer(); // bytes de las tipografías para las pestañas de Gavriel (sin pasar por su service worker)
installMediaRouter();
installVoiceRouter(); // Meet y Discord (permiso opcional)
installMiguelServer(); // Miguel: datos, mensajes y video, con la clave de esta PC (permiso opcional)

chrome.runtime.onInstalled.addListener(() => void sync());
chrome.runtime.onStartup.addListener(() => void sync());
chrome.storage.onChanged.addListener((changes, area) => {
  if (touches(changes, area, 'mutedSounds', 'muteEnabled', 'cacheAssets', 'localFonts', 'blockPush') || (area === 'local' && SOUND_FILES_INDEX in changes)) void sync();
});
// No se sincroniza en cada despertar: las reglas dinámicas y los conjuntos activos persisten entre sesiones (Chrome solo
// reinicia los conjuntos al actualizar, y eso dispara onInstalled). Antes cada mensaje de una pestaña de música o de
// tipografías despertaba el fondo y repetía lecturas del almacenamiento y escrituras de reglas.
