/**
 * Aviso de versión nueva dentro de Gavriel: una pastilla chica abajo a la izquierda («Gavriel Tools vX disponible · Actualizar»).
 * Lo decide el fondo (shared/update-check.ts guarda `updateInfo`); acá solo se muestra. «Actualizar» le pide al fondo que abra
 * Ajustes › Actualizaciones, que instala sola si la carpeta y el permiso ya están (el content script no puede escribir archivos).
 * La «×» lo oculta hasta que salga otra versión.
 */
import { compareVersions, UPDATE_INFO_KEY } from '../shared/updater';
import { asRecord } from '../shared/schema';

const DISMISSED_KEY = 'updateDismissed';
export const OPEN_UPDATE_MESSAGE = 'gv-open-update';

let pill: HTMLElement | null = null;

function hide(): void {
  // También el de una copia anterior del script (la extensión se recargó y esa pestaña sigue con el código viejo)
  for (const old of document.querySelectorAll('.gv-upd')) old.remove();
  pill = null;
}

function show(version: string): void {
  if (pill?.isConnected && pill.dataset.version === version) return;
  hide();
  const box = document.createElement('div');
  box.className = 'gv-upd';
  box.dataset.version = version;
  box.setAttribute('role', 'status');
  const text = document.createElement('span');
  text.textContent = `Gavriel Tools v${version} disponible`;
  const go = document.createElement('button');
  go.type = 'button';
  go.className = 'gv-upd-go';
  go.textContent = 'Actualizar';
  go.addEventListener('click', () => {
    go.disabled = true;
    go.textContent = 'Abriendo…';
    void chrome.runtime.sendMessage({ type: OPEN_UPDATE_MESSAGE }).catch(() => {});
    setTimeout(hide, 1500);
  });
  const x = document.createElement('button');
  x.type = 'button';
  x.className = 'gv-upd-x';
  x.setAttribute('aria-label', 'Ocultar hasta la próxima versión');
  x.textContent = '×';
  x.addEventListener('click', () => {
    hide();
    void chrome.storage.local.set({ [DISMISSED_KEY]: version });
  });
  box.append(text, go, x);
  document.body.append(box);
  pill = box;
}

async function refresh(): Promise<void> {
  try {
    const got = await chrome.storage.local.get([UPDATE_INFO_KEY, DISMISSED_KEY]);
    const info = asRecord(got[UPDATE_INFO_KEY]);
    const latest = typeof info?.latest === 'string' ? info.latest : null;
    const current = chrome.runtime.getManifest().version;
    if (latest && compareVersions(latest, current) > 0 && got[DISMISSED_KEY] !== latest) show(latest);
    else hide();
  } catch {
    hide(); // extensión recargada: esta copia ya no puede leer el almacenamiento
  }
}

// En el celular (la app) la versión la maneja la propia app: sin pastilla ni lecturas
if (!matchMedia('(max-width: 640px)').matches) void refresh();
chrome.runtime.sendMessage({ type: 'gv-check-update' }).catch(() => {});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && (UPDATE_INFO_KEY in changes || DISMISSED_KEY in changes)) void refresh();
});
