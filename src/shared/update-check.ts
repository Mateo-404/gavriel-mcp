/**
 * Comprobación de «hay una versión nueva» (ver shared/updater.ts): baja release.json de GitHub con un tiempo máximo, guarda el
 * resultado en chrome.storage.local y marca el botón de la extensión con «↑». La usan el fondo (al abrir el navegador),
 * el popup y la página de Ajustes. Sin conexión o ante cualquier error no pasa nada: queda lo último que se supo.
 */
import { UPDATE_INFO_KEY, compareVersions, fetchRelease, type Release, type UpdateInfo } from './updater';
import { isRecord } from './schema';

/** Una vez por hora como mucho: las PCs de monitoreo dejan Chrome abierto días y antes solo se miraba al abrirlo. */
const FRESH_MS = 60 * 60 * 1000;
const TIMEOUT_MS = 10_000;

export const fetchJson = async (url: string): Promise<unknown> => {
  const response = await fetch(url, { cache: 'no-cache', signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
};

export async function savedInfo(): Promise<UpdateInfo | null> {
  const raw = (await chrome.storage.local.get(UPDATE_INFO_KEY))[UPDATE_INFO_KEY];
  if (!isRecord(raw) || typeof raw.latest !== 'string' || typeof raw.checkedAt !== 'number') return null;
  return { checkedAt: raw.checkedAt, latest: raw.latest, available: raw.available === true, notes: typeof raw.notes === 'string' ? raw.notes : '' };
}

/** Marca (o limpia) el botón de la extensión. */
export function paintBadge(info: UpdateInfo | null): void {
  try {
    void chrome.action.setBadgeText({ text: info?.available ? '↑' : '' });
    if (info?.available) void chrome.action.setBadgeBackgroundColor({ color: '#009e73' });
  } catch {
    /* sin acción (otro navegador): no hay nada que marcar */
  }
}

/**
 * Busca la versión publicada. Sin `force`, si se comprobó hace menos de 6 horas devuelve lo guardado sin pedir nada.
 * `release` solo viene si se bajó ahora (lo necesita quien va a instalar).
 */
export async function checkUpdate(force: boolean): Promise<{ info: UpdateInfo | null; release: Release | null; error: string | null }> {
  const current = chrome.runtime.getManifest().version;
  const saved = await savedInfo();
  if (!force && saved && Date.now() - saved.checkedAt < FRESH_MS) {
    // La versión instalada puede haber cambiado desde que se guardó (se actualizó): se vuelve a decidir con la de ahora
    const info = { ...saved, available: compareVersions(saved.latest, current) > 0 };
    paintBadge(info);
    return { info, release: null, error: null };
  }
  try {
    const found = await fetchRelease(fetchJson, current);
    if (!found) return { info: saved, release: null, error: 'La versión publicada no es válida.' };
    await chrome.storage.local.set({ [UPDATE_INFO_KEY]: found.info });
    paintBadge(found.info);
    return { info: found.info, release: found.release, error: null };
  } catch {
    return { info: saved, release: null, error: 'No se pudo consultar GitHub (¿sin conexión?).' };
  }
}
