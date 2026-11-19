/**
 * Opciones › Sonidos: reemplazar un sonido de Gavriel por un archivo propio (ver shared/sound-files.ts).
 * Una fila por sonido conocido: estado, «Elegir archivo…», «Probar» y «Quitar».
 */
import { FRIENDLY_SOUND_NAMES } from '../shared/constants';
import { readSetting, touches } from '../shared/storage';
import { SOUND_FILES_INDEX, checkSoundFile, isAudioDataUrl, sanitizeIndex, soundFileKey, type SoundFileIndex } from '../shared/sound-files';

const list = document.getElementById('sound-files');
const msg = document.getElementById('sound-files-msg');

const say = (text: string): void => {
  if (msg) msg.textContent = text;
};
const label = (name: string): string => FRIENDLY_SOUND_NAMES[name] ?? name.charAt(0).toUpperCase() + name.slice(1);
const kb = (bytes: number): string => (bytes >= 1_000_000 ? `${(bytes / 1_000_000).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1000))} KB`);

async function readIndex(): Promise<SoundFileIndex> {
  return sanitizeIndex((await chrome.storage.local.get(SOUND_FILES_INDEX))[SOUND_FILES_INDEX]);
}

const readAsDataUrl = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });

/** Algunos sistemas no le ponen tipo al archivo: se completa por la extensión para que el data URL sea de audio. */
function asAudioDataUrl(dataUrl: string, file: File): string {
  if (dataUrl.startsWith('data:audio/')) return dataUrl;
  const ext = /\.(\w+)$/.exec(file.name)?.[1]?.toLowerCase() ?? 'mpeg';
  const type = { mp3: 'mpeg', m4a: 'mp4', oga: 'ogg' }[ext] ?? ext;
  return dataUrl.replace(/^data:[^;]*;/, `data:audio/${type};`);
}

async function save(name: string, file: File): Promise<void> {
  const problem = checkSoundFile(file);
  if (problem) return say(problem);
  const data = asAudioDataUrl(await readAsDataUrl(file), file);
  if (!isAudioDataUrl(data)) return say('No se pudo leer el archivo como audio.');
  try {
    const index = await readIndex();
    index[name] = { fileName: file.name.slice(0, 120), size: file.size, type: /^data:([^;]+);/.exec(data)?.[1] ?? 'audio/mpeg' };
    // Primero el audio y después el índice: el puente reacciona al índice y ya encuentra el archivo
    await chrome.storage.local.set({ [soundFileKey(name)]: data });
    await chrome.storage.local.set({ [SOUND_FILES_INDEX]: index });
    say(`Listo: «${label(name)}» ahora suena con ${file.name}. Se aplica al instante en las pestañas de Gavriel.`);
  } catch (error) {
    say(`No se pudo guardar (${String(error).slice(0, 120)}). Probá con un archivo más chico.`);
  }
}

async function remove(name: string): Promise<void> {
  const index = await readIndex();
  delete index[name];
  await chrome.storage.local.set({ [SOUND_FILES_INDEX]: index });
  await chrome.storage.local.remove(soundFileKey(name));
  say(`«${label(name)}» vuelve a sonar como el original de Gavriel.`);
}

let playing: HTMLAudioElement | null = null;
async function preview(name: string, replaced: boolean): Promise<void> {
  playing?.pause();
  let src = `https://app.gavriel.com.ar/sounds/${name}.mp3`;
  if (replaced) {
    const data = (await chrome.storage.local.get(soundFileKey(name)))[soundFileKey(name)];
    if (isAudioDataUrl(data)) src = data;
  }
  playing = new Audio(src);
  setTimeout(() => playing?.pause(), 8_000); // una muestra, no la alarma entera
  playing.play().catch(() => say('No se pudo reproducir la muestra.'));
}

const button = (text: string, onClick: () => void, cls = 'btn'): HTMLButtonElement => {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = cls;
  b.textContent = text;
  b.addEventListener('click', onClick);
  return b;
};

async function render(): Promise<void> {
  if (!list) return;
  const [known, index] = await Promise.all([readSetting('knownSounds'), readIndex()]);
  const names = [...new Set([...known, ...Object.keys(index)])].sort();
  list.replaceChildren(
    ...names.map((name) => {
      const info = index[name];
      const row = document.createElement('div');
      row.className = 'row row-static sound-file';
      const text = document.createElement('span');
      text.className = 'row-text';
      const title = document.createElement('strong');
      title.textContent = label(name);
      const sub = document.createElement('small');
      sub.textContent = info ? `Reemplazado por ${info.fileName} (${kb(info.size)})` : `Original de Gavriel (${name}.mp3)`;
      text.append(title, sub);

      const input = document.createElement('input');
      input.type = 'file';
      input.accept = 'audio/*,.mp3,.wav,.ogg,.m4a';
      input.hidden = true;
      input.addEventListener('change', () => {
        const file = input.files?.[0];
        if (file) void save(name, file);
        input.value = '';
      });

      const actions = document.createElement('div');
      actions.className = 'actions';
      actions.append(
        button(info ? 'Cambiar archivo…' : 'Reemplazar…', () => input.click()),
        button('Probar', () => void preview(name, !!info), 'btn btn-quiet'),
      );
      if (info) actions.append(button('Quitar', () => void remove(name), 'btn btn-danger'));
      row.classList.toggle('is-replaced', !!info);
      row.append(text, actions, input);
      return row;
    }),
  );
}

void render();
chrome.storage.onChanged.addListener((changes, area) => {
  if ((area === 'local' && SOUND_FILES_INDEX in changes) || touches(changes, area, 'knownSounds')) void render();
});
