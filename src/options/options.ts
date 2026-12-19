/**
 * Página de ajustes (se abre en una pestaña propia desde el botón "Ajustes" del popup o desde
 * chrome://extensions). Los sonidos se manejan en el popup; acá van los atajos y las opciones de
 * cuenta. Todo se guarda al instante en chrome.storage.local y las páginas de Gavriel reaccionan solas.
 */
import { DEFAULT_SETTINGS, FRIENDLY_SOUND_NAMES, SWITCH_DEFAULTS, type Settings, type SwitchKey } from '../shared/constants';
import { SCOPE_TITLES, shortcutsFor, type Shortcut, type ShortcutScope } from '../shared/shortcut-catalog';
import { USAGE_KEY, sanitizeUsage } from '../shared/shortcut-usage';
import { usageRows } from '../shared/shortcut-usage-labels';
import { ALERT_LABELS, ALERT_TYPES } from '../shared/event-alerts';
import { readSettings, touches, writeSettings } from '../shared/storage';
import { installSearch } from './search';
import './sound-files-ui'; // reemplazar sonidos por archivos propios
import './auto-round-log-ui'; // registro del avance automático de la ronda
import './index-clear-ui'; // botón «Borrar índice»
import './miguel-ui'; // Miguel: dirección y clave personal de esta PC
import './update-ui'; // buscar e instalar versiones nuevas sin comandos
import './custom-keys-ui'; // atajos propios de cada usuario (teclado y mouse)
import './voice-ui'; // permiso opcional de Meet y Discord
import './hw-video-ui'; // Ajustes › Video por hardware: prueba y pasos para Linux

/**
 * Id del <input> de cada interruptor en options.html. Es exhaustivo: si se agrega un ajuste en SWITCH_DEFAULTS y falta acá,
 * no compila. (`muteEnabled` se maneja en el popup, no en esta página.)
 */
const SWITCH_IDS: Record<Exclude<SwitchKey, 'muteEnabled'>, string> = {
  shortcutsEnabled: 'keys',
  openContactsTab: 'opt-contacts',
  revealSecrets: 'opt-secrets',
  showCallCard: 'opt-callcard',
  hideSoundBanner: 'opt-banner',
  hideToasts: 'opt-toasts',
  plainEvents: 'opt-plain',
  hideGridView: 'opt-grid',
  liteMode: 'opt-lite',
  cacheAssets: 'opt-cache',
  localFonts: 'opt-fonts',
  blockPush: 'opt-nopush',
  dedupeAccount: 'opt-dedupe',
  disableAnimations: 'opt-noanim',
  notifyEnabled: 'opt-notify',
  mediaPlayer: 'opt-media',
  callRound: 'opt-round',
  accountIndex: 'opt-index',
  mascot: 'opt-mascot',
  autoRound: 'opt-autoround',
  comfortUi: 'opt-comfort',
  accountHighlight: 'opt-keys',
  closeSelected: 'opt-closesel',
  closeWheel: 'opt-closewheel',
  autoCameras: 'opt-autocameras',
  interventionNotes: 'opt-ivnotes',
  whatsappPicker: 'opt-whatsapp',
  leaderKey: 'opt-leader',
  observationTip: 'opt-obstip',
  alarmOnlyNew: 'opt-alarmnew',
  fastIce: 'opt-fastice',
  voiceRoundDeafen: 'opt-voiceround',
};
const SWITCHES = (Object.entries(SWITCH_IDS) as [keyof typeof SWITCH_IDS, string][]).map(([key, id]) => ({ key, id }));

const SCOPES: readonly ShortcutScope[] = ['panel', 'cuenta', 'llamadas'];

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Falta #${id} en options.html`);
  return el as T;
};

const element = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] => {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
};

// ---------- Aviso "Guardado" ----------

let savedTimer: number | undefined;
function flashSaved(): void {
  const saved = $('saved');
  saved.textContent = 'Guardado';
  saved.classList.add('on');
  clearTimeout(savedTimer);
  savedTimer = window.setTimeout(() => saved.classList.remove('on'), 1600);
}

// ---------- Catálogo de atajos ----------

function renderKeys(shortcut: Shortcut): HTMLElement {
  const keys = element('span', 'keys');
  shortcut.keys.forEach((key, index) => {
    if (index > 0 && shortcut.chord) keys.append(element('span', 'plus', '+'));
    keys.append(element('kbd', undefined, key));
  });
  return keys;
}

function renderCatalog(): void {
  const catalog = $('catalog');
  catalog.replaceChildren();
  for (const scope of SCOPES) {
    const group = element('section', 'scope');
    const head = element('div', 'scope-head');
    head.append(element('h3', undefined, SCOPE_TITLES[scope].title), element('span', 'where', SCOPE_TITLES[scope].where));

    const list = element('ul');
    for (const shortcut of shortcutsFor(scope)) {
      const item = element('li');
      item.append(renderKeys(shortcut), element('span', 'desc', shortcut.description));
      list.append(item);
    }
    group.append(head, list);
    catalog.append(group);
  }
}

/** Uso de cada atajo (solo números; ver shared/shortcut-usage.ts). */
async function renderUsage(): Promise<void> {
  const list = $('usage-list');
  const rows = usageRows(sanitizeUsage((await chrome.storage.local.get(USAGE_KEY))[USAGE_KEY]));
  list.replaceChildren(
    ...(rows.length ? rows.map((r) => element('li', undefined, `${r.label}: ${r.count}`)) : [element('li', undefined, 'Todavía no hay datos (se guardan cada minuto).')]),
  );
}
$('usage').addEventListener('toggle', () => void renderUsage());
$('usage-reset').addEventListener('click', () => void chrome.storage.local.remove(USAGE_KEY).then(renderUsage));

// ---------- Interruptores ----------

function render(settings: Settings): void {
  for (const { key, id } of SWITCHES) $<HTMLInputElement>(id).checked = settings[key];
  $('keys-state').textContent = settings.shortcutsEnabled ? 'Activados' : 'Desactivados';
  $('catalog').classList.toggle('off', !settings.shortcutsEnabled);
  renderSoundSummary(settings);
  for (const type of ALERT_TYPES) {
    const box = $<HTMLInputElement>(`opt-type-${type}`);
    box.checked = settings.notifyTypes.includes(type);
    box.disabled = !settings.notifyEnabled;
  }
  renderAutoMode(settings);
  const font = $<HTMLSelectElement>('opt-comfort-font');
  font.value = settings.comfortFont;
  font.disabled = !settings.comfortUi;
  const size = $<HTMLSelectElement>('opt-comfort-size');
  size.value = settings.comfortSize;
  size.disabled = !settings.comfortUi;
}

const AUTO_HELP: Record<Settings['autoRoundMode'], string> = {
  off: 'La ronda de siempre: avanza con Alt+Enter. También se cambia con el botón «Manual / Automático» sobre los contactos.',
  live: 'La ronda sigue sola: cuando cortás vos, cuando no conecta, no hay timbrado o se cumple la duración elegida, corta y llama al siguiente con la cuenta regresiva de 5 s (Esc la cancela). Si hablaste vos, no toca nada.',
  test: 'No corta ni llama nada: solo anota en el registro qué habría hecho y cómo terminó la llamada, para comprobar que acierta mientras trabajás a mano.',
};
function renderAutoMode(settings: Settings): void {
  const select = $<HTMLSelectElement>('opt-autoround-mode');
  select.value = settings.autoRoundMode;
  select.disabled = !settings.autoRound || !settings.callRound;
  const seconds = $<HTMLSelectElement>('opt-autoround-seconds');
  seconds.value = String(settings.autoRoundSeconds);
  seconds.disabled = select.disabled;
  $('autoround-mode-help').textContent = AUTO_HELP[settings.autoRoundMode];
}
$<HTMLSelectElement>('opt-comfort-font').addEventListener('change', (event) => {
  const picked = (event.target as HTMLSelectElement).value;
  void writeSettings({ comfortFont: picked === 'plex' || picked === 'inter' || picked === 'segoe' ? picked : 'atkinson' }).then(async () => {
    render(await readSettings());
    flashSaved();
  });
});
$<HTMLSelectElement>('opt-comfort-size').addEventListener('change', (event) => {
  const picked = (event.target as HTMLSelectElement).value;
  void writeSettings({ comfortSize: picked === 'm' || picked === 'xl' ? picked : 'l' }).then(async () => {
    render(await readSettings());
    flashSaved();
  });
});
$<HTMLSelectElement>('opt-autoround-seconds').addEventListener('change', (event) => {
  void writeSettings({ autoRoundSeconds: Number((event.target as HTMLSelectElement).value) }).then(async () => {
    render(await readSettings());
    flashSaved();
  });
});
$<HTMLSelectElement>('opt-autoround-mode').addEventListener('change', (event) => {
  const picked = (event.target as HTMLSelectElement).value;
  const value = picked === 'live' ? 'live' : picked === 'test' ? 'test' : 'off';
  void writeSettings({ autoRoundMode: value }).then(async () => {
    render(await readSettings());
    flashSaved();
  });
});

function renderSoundSummary(settings: Settings): void {
  const summary = $('sounds-summary');
  summary.replaceChildren();
  if (!settings.muteEnabled) {
    summary.append('El silenciador está ', element('strong', undefined, 'apagado'), ': todos los sonidos se escuchan.');
    return;
  }
  const label = (name: string): string => FRIENDLY_SOUND_NAMES[name] ?? name;
  const muted = settings.mutedSounds.map(label);
  if (muted.length === 0) {
    summary.append('No hay ningún sonido elegido para silenciar.');
    return;
  }
  summary.append('Se silencian en el panel: ', element('strong', undefined, muted.join(', ')), '.');
}

for (const { key, id } of SWITCHES) {
  $<HTMLInputElement>(id).addEventListener('change', (event) => {
    const checked = (event.target as HTMLInputElement).checked;
    void writeSettings({ [key]: checked }).then(async () => {
      render(await readSettings());
      flashSaved();
    });
  });
}

// ---------- Avisos por tipo de evento ----------

for (const type of ALERT_TYPES) {
  $<HTMLInputElement>(`opt-type-${type}`).addEventListener('change', () => {
    const chosen = ALERT_TYPES.filter((t) => $<HTMLInputElement>(`opt-type-${t}`).checked);
    void writeSettings({ notifyTypes: chosen }).then(async () => {
      render(await readSettings());
      flashSaved();
    });
  });
}

$('notify-test').addEventListener('click', () => {
  void chrome.runtime.sendMessage({ type: 'gv-test-alert' });
  const label = $('notify-test-state');
  label.textContent = 'Aviso de prueba enviado: si no lo ves, revisá los permisos de notificaciones de Chrome y de Windows.';
});

for (const type of ALERT_TYPES) $(`opt-type-${type}-label`).textContent = `${type} · ${ALERT_LABELS[type]}`;

// ---------- Restablecer (con confirmación dentro de la página) ----------

const resetAsk = $('reset-ask');
const resetConfirm = $('reset-confirm');
const showResetConfirm = (confirming: boolean): void => {
  resetAsk.hidden = confirming;
  resetConfirm.hidden = !confirming;
  if (confirming) $('reset-no').focus();
  else $('reset').focus();
};

$('reset').addEventListener('click', () => showResetConfirm(true));
$('reset-no').addEventListener('click', () => showResetConfirm(false));
$('reset-yes').addEventListener('click', () => {
  // Los interruptores de esta página y los tipos de aviso vuelven a su valor; el silenciador y sus sonidos son del popup
  const { muteEnabled: _mute, ...pageSwitches } = SWITCH_DEFAULTS;
  void writeSettings({ ...pageSwitches, notifyTypes: [...DEFAULT_SETTINGS.notifyTypes] }).then(async () => {
    render(await readSettings());
    showResetConfirm(false);
    flashSaved();
  });
});

// ---------- Estado de las reglas de red (diagnóstico) ----------

async function showNetStatus(): Promise<void> {
  const el = $('net-status');
  try {
    const [rulesets, dynamic] = await Promise.all([
      chrome.declarativeNetRequest.getEnabledRulesets(),
      chrome.declarativeNetRequest.getDynamicRules(),
    ]);
    const sounds = dynamic.map((rule) => /sounds\/([\w.-]+?)\./.exec(rule.condition.urlFilter ?? '')?.[1]).filter(Boolean);
    el.textContent = `Reglas de red activas: caché ${rulesets.includes('cache') ? 'sí' : 'no'} · tipografías ${rulesets.includes('fonts') ? 'sí' : 'no'} · sonidos bloqueados: ${sounds.length > 0 ? sounds.join(', ') : 'ninguno'}.`;
  } catch {
    el.textContent = 'No se pudo leer el estado de las reglas de red.';
  }
}

// ---------- Inicio ----------

$('version').textContent = `Gavriel Tools v${chrome.runtime.getManifest().version}`;
renderCatalog();
installSearch(); // buscador de ajustes (arriba)
void readSettings().then(render);
void showNetStatus();

// Si algo cambia desde otro lado (el popup, otra pestaña), esta página se actualiza sola
chrome.storage.onChanged.addListener((changes, area) => {
  if (touches(changes, area, ...(Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[]))) {
    void readSettings().then(render);
    setTimeout(() => void showNetStatus(), 500); // el fondo actualiza las reglas un instante después
  }
});
