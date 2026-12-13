/**
 * Opciones › Actualizaciones. En una PC donde la extensión está instalada «sin empaquetar» no hay comandos que correr: acá se busca la
 * versión publicada en GitHub y, con un botón, se reemplazan los archivos de la carpeta de la extensión y se recarga (lógica y
 * verificaciones en shared/updater.ts). La primera vez hay que elegir esa carpeta; el navegador la recuerda.
 */
import { checkFolder, compareVersions, installUpdate, RELEASE_BASE, UPDATE_DONE_KEY, type Release, type UpdateInfo } from '../shared/updater';
import { checkUpdate } from '../shared/update-check';
import { hasWriteAccess, loadFolder, readFromDir, saveFolder, writeToDir } from '../shared/fs-dir';

const NAME = 'Gavriel Tools';
const byId = <T extends HTMLElement>(id: string): T | null => document.getElementById(id) as T | null;
const status = byId('update-status');
const folderText = byId('update-folder');
const checkBtn = byId<HTMLButtonElement>('update-check');
const pickBtn = byId<HTMLButtonElement>('update-pick');
const applyBtn = byId<HTMLButtonElement>('update-apply');
const section = byId('actualizar');

const current = (): string => chrome.runtime.getManifest().version;
let info: UpdateInfo | null = null;
let release: Release | null = null;
let folder: FileSystemDirectoryHandle | null = null;
let busy = false;

const say = (text: string): void => {
  if (status) status.textContent = text;
};

function render(): void {
  if (!applyBtn || !pickBtn || !checkBtn) return;
  const newer = !!info && compareVersions(info.latest, current()) > 0;
  const notes = newer && info?.notes ? ` Novedades: ${info.notes}` : '';
  if (!busy) {
    if (!info) say(`Instalada: v${current()}.`);
    else if (newer) say(`Instalada: v${current()}. Disponible: v${info.latest}.${notes}`);
    else say(`Instalada: v${current()}. Estás al día.`);
  }
  if (folderText) folderText.textContent = folder ? `Carpeta elegida: «${folder.name}».` : 'Todavía no elegiste la carpeta de la extensión (la que cargaste en chrome://extensions con «Cargar descomprimida»).';
  pickBtn.textContent = folder ? 'Cambiar carpeta…' : 'Elegir carpeta…';
  pickBtn.disabled = busy;
  checkBtn.disabled = busy;
  applyBtn.disabled = busy || !newer;
  applyBtn.textContent = newer ? `Actualizar a v${info?.latest}` : 'Actualizar';
}

async function search(force: boolean): Promise<void> {
  busy = true;
  render();
  say('Buscando…');
  const found = await checkUpdate(force);
  info = found.info;
  release = found.release;
  busy = false;
  render();
  if (found.error) say(`${found.error} Instalada: v${current()}.`);
}

async function pick(): Promise<void> {
  if (!window.showDirectoryPicker) return;
  try {
    const handle = await window.showDirectoryPicker({ id: 'gavriel-ext', mode: 'readwrite' });
    const verdict = await checkFolder((path) => readFromDir(handle, path), NAME);
    if (!verdict.ok) {
      say(verdict.reason);
      return;
    }
    await saveFolder(handle).catch(() => {}); // recordarla es un favor: si falla, se vuelve a elegir la próxima vez
    folder = handle;
    render();
  } catch {
    /* canceló el selector */
  }
}

/** El clic de «Actualizar»: si falta la carpeta la pide, si se perdió el permiso lo pide, e instala. Todo con el mismo clic. */
async function applyClick(): Promise<void> {
  if (busy) return;
  if (!folder) {
    say('Elegí la carpeta de la extensión (la que figura en chrome://extensions como «Cargada desde») y apretá «Seleccionar».');
    await pick();
    if (!folder) return;
  }
  await apply();
}

async function apply(): Promise<void> {
  if (busy || !folder) return;
  busy = true;
  render();
  try {
    if (!(await hasWriteAccess(folder, true))) throw new Error('el navegador no dio permiso para escribir en la carpeta: apretá «Actualizar» de nuevo y elegí «Permitir»');
    if (!release) release = (await checkUpdate(true)).release;
    if (!release || compareVersions(release.version, current()) <= 0) throw new Error('No hay una versión nueva para instalar.');
    const dir = folder;
    const verdict = await checkFolder((path) => readFromDir(dir, path), NAME);
    if (!verdict.ok) throw new Error(verdict.reason);
    const target = release.version;
    const result = await installUpdate({
      release,
      readLocal: (path) => readFromDir(dir, path),
      fetchBytes: async (path) => {
        const response = await fetch(RELEASE_BASE + path, { cache: 'no-cache' });
        if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
        return new Uint8Array(await response.arrayBuffer());
      },
      writeLocal: (path, data) => writeToDir(dir, path, data),
      onProgress: (done, total, phase) => say(phase === 'bajando' ? `Bajando… ${done + 1} de ${total}` : `Guardando… ${done + 1} de ${total}`),
    });
    say(`Listo (${result.written} archivos). Recargando la extensión…`);
    await chrome.storage.local.set({ [UPDATE_DONE_KEY]: { version: target, at: Date.now() } });
    chrome.runtime.reload();
  } catch (error) {
    busy = false;
    render();
    say(`No se actualizó (${error instanceof Error ? error.message : 'error'}). Si falló al bajar o al verificar, no se tocó ningún archivo. Si falló al guardar, la carpeta puede haber quedado a medias: volvé a apretar «Actualizar» antes de cerrar Chrome.`);
  }
}

async function init(): Promise<void> {
  if (!section) return;
  if (!window.showDirectoryPicker) {
    // Firefox y otros: sin selector de carpetas no hay actualización desde acá
    pickBtn?.closest('.row')?.setAttribute('hidden', '');
    applyBtn?.closest('.row')?.setAttribute('hidden', '');
  }
  checkBtn?.addEventListener('click', () => void search(true));
  pickBtn?.addEventListener('click', () => void pick());
  applyBtn?.addEventListener('click', () => void applyClick());
  const done = (await chrome.storage.local.get(UPDATE_DONE_KEY))[UPDATE_DONE_KEY] as { version?: unknown } | undefined;
  if (done && typeof done.version === 'string') {
    await chrome.storage.local.remove(UPDATE_DONE_KEY);
    say(`Se actualizó a v${done.version}. Recargá las pestañas de Gavriel cuando no estés en una llamada (F5): hasta entonces siguen con la versión anterior.`);
  }
  folder = await loadFolder().catch(() => null);
  const auto = location.hash === '#actualizar-auto'; // vino del aviso de Gavriel: instalar sin más pasos si se puede
  await search(auto);
  if (auto) {
    section.scrollIntoView({ block: 'center' });
    if (folder && info && compareVersions(info.latest, current()) > 0 && (await hasWriteAccess(folder, false))) void apply();
    else applyBtn?.focus(); // un clic: pide lo que falte (carpeta o permiso) e instala
  }
  if (done) say(`Se actualizó a v${current()}. Recargá las pestañas de Gavriel cuando no estés en una llamada (F5): hasta entonces siguen con la versión anterior.`);
}

void init();
