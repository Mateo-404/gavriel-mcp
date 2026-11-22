/**
 * Opciones › Búsqueda a fondo › Borrar el índice guardado. El índice (ver content/account-index.ts) guarda nombres y teléfonos
 * de cuentas y contactos en chrome.storage.local; este botón lo borra para que no queden datos de clientes en un perfil que
 * cambió de usuario. Las pestañas de Gavriel lo vuelven a armar solas.
 */
const KEYS = ['accountIndexMeta', 'accountIndexData', 'accountIndex', 'accountIndexLock'];
const META_KEY = 'accountIndexMeta';
const DEFAULT_TEXT = 'El índice guarda nombres y teléfonos de cuentas y contactos en este Chrome. Borralo si cambia el usuario de la computadora; se vuelve a armar solo.';

const button = document.getElementById('index-clear') as HTMLButtonElement | null;
const status = document.getElementById('index-clear-status');

/** Cuántas cuentas hay guardadas ahora (0 si no hay índice). */
export async function savedCount(): Promise<number> {
  const meta = (await chrome.storage.local.get(META_KEY))[META_KEY] as { count?: unknown } | undefined;
  return Number.isFinite(Number(meta?.count)) ? Number(meta?.count) : 0;
}

async function refresh(): Promise<void> {
  if (!status || !button) return;
  const count = await savedCount();
  button.disabled = count === 0;
  status.textContent = count > 0 ? `Hay ${count.toLocaleString('es-AR')} cuentas guardadas en este Chrome. ${DEFAULT_TEXT}` : 'No hay índice guardado.';
}

button?.addEventListener('click', () => {
  void chrome.storage.local.remove(KEYS).then(refresh);
});
void refresh();
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && META_KEY in changes) void refresh();
});
