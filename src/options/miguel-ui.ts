/**
 * Ajustes › Miguel: dirección y clave personal de esta PC (ver shared/miguel.ts). Guardar pide el permiso del sitio (lo da
 * el usuario en el cartel de Chrome) y prueba la clave con `GET /api/me` a través del fondo: así se ve a nombre de quién
 * quedará lo que se escriba y si la clave es de solo lectura. El campo de la clave nunca se vuelve a llenar con la guardada.
 */
import { DEFAULT_MIGUEL_URL, MIGUEL_KEY, MIGUEL_MESSAGE, MIGUEL_URL, isMiguelKey, normalizeBase } from '../shared/miguel';
import { asRecord } from '../shared/schema';

const form = document.getElementById('miguel-form') as HTMLFormElement | null;
const urlInput = document.getElementById('miguel-url') as HTMLInputElement | null;
const keyInput = document.getElementById('miguel-key') as HTMLInputElement | null;
const state = document.getElementById('miguel-state');
const clear = document.getElementById('miguel-clear') as HTMLButtonElement | null;

const say = (text: string): void => {
  if (state) state.textContent = text;
};

async function test(): Promise<void> {
  say('Probando…');
  const reply = asRecord(await chrome.runtime.sendMessage({ type: MIGUEL_MESSAGE, method: 'GET', path: '/api/me' }).catch(() => null));
  if (!reply?.ok) return say(String(reply?.error ?? 'No se pudo probar.'));
  const me = asRecord(reply.data);
  const who = String(me?.nombre || me?.username || '¿?');
  say(`Conectado a Miguel como ${who}${me?.soloLectura ? ' (solo lectura: no vas a poder escribir mensajes ni la bitácora)' : ''}. Lo que escribas desde Gavriel queda a nombre de ${who}.`);
}

async function load(): Promise<void> {
  const got = await chrome.storage.local.get([MIGUEL_KEY, MIGUEL_URL]);
  if (urlInput) urlInput.value = typeof got[MIGUEL_URL] === 'string' ? got[MIGUEL_URL] : DEFAULT_MIGUEL_URL;
  if (isMiguelKey(got[MIGUEL_KEY])) {
    if (keyInput) keyInput.placeholder = 'Clave guardada (escribí otra para cambiarla)';
    void test();
  } else say('Sin clave: Gavriel no muestra nada de Miguel.');
}

form?.addEventListener('submit', (event) => {
  event.preventDefault();
  void (async () => {
    const base = normalizeBase(urlInput?.value);
    if (!base) return say('La dirección tiene que ser https y de tumonitoreo.com.ar.');
    const key = keyInput?.value.trim() ?? '';
    if (key && !isMiguelKey(key)) return say('Esa no parece una clave de Miguel (empiezan con mgl_).');
    // El permiso se pide en el mismo clic (Chrome lo exige así)
    const granted = await chrome.permissions.request({ origins: [`${base}/*`] }).catch(() => false);
    if (!granted) return say('Sin permiso para el sitio de Miguel: no se guardó nada.');
    await chrome.storage.local.set({ [MIGUEL_URL]: base, ...(key ? { [MIGUEL_KEY]: key } : {}) });
    if (keyInput) {
      keyInput.value = '';
      keyInput.placeholder = 'Clave guardada (escribí otra para cambiarla)';
    }
    const saved = await chrome.storage.local.get(MIGUEL_KEY);
    if (!isMiguelKey(saved[MIGUEL_KEY])) return say('Falta la clave.');
    await test();
  })();
});

clear?.addEventListener('click', () => {
  void chrome.storage.local.remove(MIGUEL_KEY).then(() => {
    if (keyInput) keyInput.placeholder = 'mgl_…';
    say('Clave borrada de esta PC.');
  });
});

void load();
