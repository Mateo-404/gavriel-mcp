/**
 * Puente entre chrome.storage (mundo aislado) y mute.ts (mundo de la página):
 *   muteEnabled -> <html data-gavriel-mute="1|0">
 *   mutedSounds -> <html data-gavriel-muted-sounds='["alarm","siren","beep"]'>
 *   knownSounds <- evento 'gavriel:sound-seen' (los sonidos que Gavriel reproduce)
 *   sonidos de reemplazo -> evento 'gavriel:sound-replace' (JSON {nombre: dataURL}; ver shared/sound-files.ts)
 */
import {
  DEFAULT_SETTINGS,
  MUTE_ATTR,
  MUTED_SOUNDS_ATTR,
  SOUND_VOLUMES_ATTR,
  SOUND_NAME_PATTERN,
  SOUND_SEEN_EVENT,
  type Settings,
} from '../shared/constants';
import { readSettings, readSetting, touches, writeSettings } from '../shared/storage';
import { setComfortFont, setLocalFonts } from './fonts';
import { ATTR } from '../shared/html-attrs';
import { unlockZoom } from '../shared/viewport';
import { SOUND_FILES_INDEX, SOUND_REPLACE_EVENT, SOUND_REPLACE_REQUEST, isAudioDataUrl, sanitizeIndex, soundFileKey } from '../shared/sound-files';

const root = document.documentElement;

/** Interruptores visuales: el CSS (shortcuts.css) actúa según estos atributos de <html>. */
function applyLook(
  settings: Pick<Settings, 'hideSoundBanner' | 'hideToasts' | 'comfortUi' | 'comfortSize' | 'comfortFont' | 'plainEvents' | 'hideGridView' | 'liteMode' | 'localFonts' | 'dedupeAccount' | 'disableAnimations' | 'blockPush' | 'accountHighlight' | 'closeSelected' | 'closeWheel' | 'observationTip' | 'alarmOnlyNew' | 'fastIce'>,
): void {
  setLocalFonts(settings.localFonts);
  // Interruptor → atributo de <html> (el CSS y el mundo de la página leen estos atributos; ver shared/html-attrs.ts)
  const flags: readonly [string, boolean][] = [
    [ATTR.dedupe, settings.dedupeAccount],
    [ATTR.noAnim, settings.disableAnimations],
    [ATTR.noPush, settings.blockPush],
    [ATTR.noBanner, settings.hideSoundBanner],
    [ATTR.noToast, settings.hideToasts],
    [ATTR.keys, settings.accountHighlight],
    // El puente de lectura/escritura de la página solo trabaja con este atributo: lo prende el cierre rápido o el cartelito de observación
    [ATTR.closeSel, settings.closeSelected || settings.closeWheel || settings.observationTip],
    [ATTR.alarmNew, settings.alarmOnlyNew],
    [ATTR.fastIce, settings.fastIce],
    [ATTR.comfort, settings.comfortUi],
    [ATTR.plain, settings.plainEvents],
    [ATTR.noGrid, settings.hideGridView],
    [ATTR.lite, settings.liteMode],
  ];
  for (const [name, on] of flags) root.toggleAttribute(name, on);
  if (settings.comfortUi) root.setAttribute(ATTR.comfortSize, settings.comfortSize);
  else root.removeAttribute(ATTR.comfortSize);
  if (settings.comfortUi) root.setAttribute(ATTR.comfortFont, settings.comfortFont);
  else root.removeAttribute(ATTR.comfortFont);
  setComfortFont(settings.comfortUi, settings.comfortFont);
}

function apply(settings: Pick<Settings, 'muteEnabled' | 'mutedSounds' | 'soundVolumes'>): void {
  root.setAttribute(SOUND_VOLUMES_ATTR, JSON.stringify(settings.soundVolumes));
  root.setAttribute(MUTE_ATTR, settings.muteEnabled ? '1' : '0');
  root.setAttribute(MUTED_SOUNDS_ATTR, JSON.stringify(settings.mutedSounds));
}

/** Estado de las reglas de red que publica el fondo: visible en <html data-gv-net> para diagnosticar. */
async function showNetStatus(): Promise<void> {
  try {
    const { netStatus } = await chrome.storage.local.get('netStatus');
    if (netStatus) root.setAttribute(ATTR.net, JSON.stringify(netStatus));
  } catch {
    /* contexto invalidado */
  }
}

async function load(): Promise<void> {
  void showNetStatus();
  const settings = await readSettings();
  apply(settings);
  applyLook(settings);
}

applyLook(DEFAULT_SETTINGS);
apply(DEFAULT_SETTINGS); // valores por defecto hasta leer lo guardado
void load();
// Gavriel bloquea el zoom (user-scalable=no): se habilita apenas está su etiqueta (en document_start todavía no se leyó el <head>)
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => unlockZoom(document), { once: true });
else unlockZoom(document);

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && 'netStatus' in changes) void showNetStatus();
  if (touches(changes, area, 'muteEnabled', 'mutedSounds', 'soundVolumes', 'hideSoundBanner', 'hideToasts', 'comfortUi', 'comfortSize', 'comfortFont', 'plainEvents', 'hideGridView', 'liteMode', 'localFonts', 'dedupeAccount', 'disableAnimations', 'blockPush', 'accountHighlight', 'closeSelected', 'closeWheel', 'observationTip', 'alarmOnlyNew', 'fastIce')) void load();
});

// Sonidos de reemplazo: se leen del almacenamiento y se le pasan a mute.ts como JSON {nombre: dataURL}
async function sendReplacements(): Promise<void> {
  try {
    const index = sanitizeIndex((await chrome.storage.local.get(SOUND_FILES_INDEX))[SOUND_FILES_INDEX]);
    const keys = Object.keys(index).map(soundFileKey);
    const data = keys.length > 0 ? await chrome.storage.local.get(keys) : {};
    const map: Record<string, string> = {};
    for (const name of Object.keys(index)) {
      const file = data[soundFileKey(name)];
      if (isAudioDataUrl(file)) map[name] = file;
    }
    document.dispatchEvent(new CustomEvent(SOUND_REPLACE_EVENT, { detail: JSON.stringify(map) }));
  } catch {
    /* contexto invalidado: quedan los originales */
  }
}
void sendReplacements();
document.addEventListener(SOUND_REPLACE_REQUEST, () => void sendReplacements());
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && SOUND_FILES_INDEX in changes) void sendReplacements();
});

// Sonido nuevo detectado: se agrega a la lista del popup (sin silenciarlo)
document.addEventListener(SOUND_SEEN_EVENT, (event) => {
  const detail = (event as CustomEvent<unknown>).detail;
  const name = typeof detail === 'string' ? detail.toLowerCase() : '';
  if (!SOUND_NAME_PATTERN.test(name)) return;

  void readSetting('knownSounds').then((known) => {
    if (!known.includes(name)) void writeSettings({ knownSounds: [...known, name].slice(0, 50) });
  });
});
