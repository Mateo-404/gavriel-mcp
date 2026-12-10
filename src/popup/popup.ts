/**
 * Popup: solo el sonido (interruptor general y qué sonidos silenciar). Atajos y opciones de
 * cuenta están en la página de ajustes, a la que lleva el botón "Ajustes".
 * Todo se guarda en chrome.storage.local; las páginas de Gavriel reaccionan al instante.
 */
import { FRIENDLY_SOUND_NAMES, type Settings } from '../shared/constants';
import { readSetting, readSettings, touches, writeSettings } from '../shared/storage';
import { SOUND_FILES_INDEX, sanitizeIndex, type SoundFileIndex } from '../shared/sound-files';
import { GAVRIEL_MONITORING_KEY, gavrielAudioOff } from '../shared/gavriel-audio';
import { checkUpdate } from '../shared/update-check';

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Falta #${id} en popup.html`);
  return el as T;
};

$('version').textContent = `v${chrome.runtime.getManifest().version}`;

// ---- Ajustes: abre la página de configuración en una pestaña propia ----
$('open-settings').addEventListener('click', () => {
  // Si Chrome aún no leyó options_ui (extensión sin recargar), se abre la página directamente
  chrome.runtime.openOptionsPage().catch(() => chrome.tabs.create({ url: chrome.runtime.getURL('options/options.html') })).finally(() => window.close());
});

// ---- ¿Hay una versión nueva? (se mira a lo sumo cada 6 horas; ver shared/update-check.ts) ----
void checkUpdate(false).then(({ info }) => {
  if (!info?.available) return;
  $('update-version').textContent = `v${info.latest}`;
  $('update-note').hidden = false;
});
$('update-open').addEventListener('click', () => {
  void chrome.tabs.create({ url: chrome.runtime.getURL('options/options.html#actualizar') }).finally(() => window.close());
});

// ---- Interruptor general ----
const muteBox = $<HTMLInputElement>('mute');
const muteState = $('state-mute');

function renderMaster(on: boolean): void {
  muteBox.checked = on;
  muteState.textContent = on ? 'Se silencian los sonidos elegidos' : 'Todos los sonidos habilitados';
  $('sounds').classList.toggle('off', !on);
}

void readSetting('muteEnabled').then(renderMaster);
muteBox.addEventListener('change', () => {
  void writeSettings({ muteEnabled: muteBox.checked });
  renderMaster(muteBox.checked);
});

// ---- Mascota (Claude en la barra de arriba) ----
const mascotBox = $<HTMLInputElement>('mascot');
const renderMascot = (on: boolean): void => {
  mascotBox.checked = on;
  $('state-mascot').textContent = on ? 'Claude te acompaña en la barra' : 'Oculta';
};
void readSetting('mascot').then(renderMascot);
mascotBox.addEventListener('change', () => {
  void writeSettings({ mascot: mascotBox.checked });
  renderMascot(mascotBox.checked);
});

// ---- Lista de sonidos: uno por archivo de /sounds/ que Gavriel reproduce ----
const list = $<HTMLUListElement>('sound-list');

const label = (name: string): string =>
  FRIENDLY_SOUND_NAMES[name] ?? name.charAt(0).toUpperCase() + name.slice(1);

let replaced: SoundFileIndex = {};

function renderSounds({ knownSounds, mutedSounds, soundVolumes }: Pick<Settings, 'knownSounds' | 'mutedSounds' | 'soundVolumes'>): void {
  const muted = new Set(mutedSounds);
  list.replaceChildren();

  for (const name of [...knownSounds].sort()) {
    const row = document.createElement('label');
    row.className = 'sound';

    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = muted.has(name);
    box.addEventListener('change', () => {
      void readSetting('mutedSounds').then((current) => {
        const chosen = new Set(current);
        if (box.checked) chosen.add(name);
        else chosen.delete(name);
        return writeSettings({ mutedSounds: [...chosen] });
      });
    });

    const tick = document.createElement('span');
    tick.className = 'tick';
    tick.setAttribute('aria-hidden', 'true');

    const text = document.createElement('span');
    text.className = 'sname';
    const file = document.createElement('small');
    file.textContent = replaced[name] ? `suena: ${replaced[name].fileName}` : `${name}.mp3`;
    if (replaced[name]) file.classList.add('replaced');
    text.append(label(name), file);

    row.append(box, tick, text);
    const item = document.createElement('li');
    item.append(row, volumeControl(name, soundVolumes[name] ?? 100));
    list.append(item);
  }
}

/** Volumen de un sonido (0 a 100 %): se guarda al soltar y se aplica al instante en Gavriel (también al reemplazo). */
function volumeControl(name: string, value: number): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'svol';
  const range = document.createElement('input');
  range.type = 'range';
  range.min = '0';
  range.max = '100';
  range.step = '5';
  range.value = String(value);
  range.setAttribute('aria-label', `Volumen de ${label(name)}`);
  const pct = document.createElement('span');
  const paint = (): void => {
    pct.textContent = `${range.value}%`;
    range.style.setProperty('--v', `${range.value}%`);
  };
  paint();
  range.addEventListener('input', paint);
  range.addEventListener('change', () => {
    void readSetting('soundVolumes').then((current) => {
      const next = { ...current };
      if (Number(range.value) === 100) delete next[name]; // al 100 % no hace falta guardarlo
      else next[name] = Number(range.value);
      return writeSettings({ soundVolumes: next });
    });
  });
  wrap.append(range, pct);
  return wrap;
}

function loadSounds(): void {
  void Promise.all([readSettings(), chrome.storage.local.get(SOUND_FILES_INDEX)]).then(([settings, raw]) => {
    replaced = sanitizeIndex(raw[SOUND_FILES_INDEX]);
    renderSounds(settings);
  });
}

loadSounds();
chrome.storage.onChanged.addListener((changes, area) => {
  // apareció un sonido nuevo o cambió un reemplazo
  if (touches(changes, area, 'knownSounds') || (area === 'local' && SOUND_FILES_INDEX in changes)) loadSounds();
});

// Elegir archivos desde el popup no funciona (se cierra al abrir el selector): se hace en Opciones › Sonidos
$('replace-sounds').addEventListener('click', () => {
  void chrome.tabs.create({ url: chrome.runtime.getURL('options/options.html#sonidos') }).finally(() => window.close());
});

// ---- Audio propio de Gavriel (el parlante del panel): si está apagado no suena nada, haga lo que haga el silenciador ----
void chrome.tabs
  .query({ active: true, currentWindow: true })
  .then(async ([tab]) => {
    if (!tab?.id || !tab.url?.startsWith('https://app.gavriel.com.ar/')) return;
    const [result] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: (key: string) => localStorage.getItem(key), // solo lee esa clave
      args: [GAVRIEL_MONITORING_KEY],
    });
    $('gavriel-audio-off').hidden = !gavrielAudioOff(result?.result as string | null | undefined);
  })
  .catch(() => {
    /* sin pestaña de Gavriel o sin permiso: no se avisa nada */
  });
