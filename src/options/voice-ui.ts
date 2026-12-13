/**
 * Ajustes › Ronda › Meet y Discord (issue #37): pide o quita el permiso opcional de esos dos sitios. Chrome solo deja pedirlo
 * con un clic del usuario; el fondo registra el script al recibirlo (voice-router.ts).
 */
import { VOICE_ORIGINS } from '../shared/voice-apps';

const state = document.getElementById('voice-state');
const grant = document.getElementById('voice-grant') as HTMLButtonElement | null;
const revoke = document.getElementById('voice-revoke') as HTMLButtonElement | null;
const origins = { origins: [...VOICE_ORIGINS] };

async function refresh(): Promise<void> {
  const has = await chrome.permissions.contains(origins).catch(() => false);
  if (state) state.textContent = has ? 'Permiso dado: abrí o recargá la pestaña de Meet o Discord.' : 'Sin permiso: la extensión no toca Meet ni Discord.';
  if (grant) grant.hidden = has;
  if (revoke) revoke.hidden = !has;
}

grant?.addEventListener('click', () => {
  void chrome.permissions
    .request(origins)
    .then(() => chrome.runtime.sendMessage({ type: 'voice-permission' }))
    .catch(() => {})
    .finally(() => void refresh());
});
revoke?.addEventListener('click', () => {
  void chrome.permissions
    .remove(origins)
    .then(() => chrome.runtime.sendMessage({ type: 'voice-permission' }))
    .catch(() => {})
    .finally(() => void refresh());
});
void refresh();
