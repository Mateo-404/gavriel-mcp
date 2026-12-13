/**
 * Ajustes › Atajos › Personalizar (issue #36): a cada acción se le asigna una tecla, una combinación o un botón del mouse
 * (rueda, atrás, adelante), se le quita el atajo o se vuelve al de fábrica. Se guarda en chrome.storage.sync (sigue al usuario
 * de Chrome) y las pestañas de Gavriel lo toman al instante. La lógica (qué se puede usar, con qué choca) está en
 * shared/custom-keys.ts.
 */
import {
  ACTIONS,
  ACTION_IDS,
  type ActionId,
  type Binding,
  CUSTOM_KEYS_KEY,
  type CustomKeys,
  bindingOfKey,
  bindingOfMouse,
  conflictOf,
  formatBinding,
  reservedReason,
  sanitizeCustomKeys,
} from '../shared/custom-keys';
import { classifyKey } from '../shared/key-map';

const list = document.getElementById('custom-keys');
const status = document.getElementById('custom-keys-status');
const resetAll = document.getElementById('custom-keys-reset') as HTMLButtonElement | null;

let custom: CustomKeys = {};
/** Acción que está esperando la tecla o el botón nuevo. */
let recording: { id: ActionId; button: HTMLButtonElement } | null = null;

const say = (text: string, bad = false): void => {
  if (!status) return;
  status.textContent = text;
  status.classList.toggle('bad', bad);
};

const save = (next: CustomKeys): Promise<void> => chrome.storage.sync.set({ [CUSTOM_KEYS_KEY]: next });

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function render(): void {
  if (!list) return;
  list.replaceChildren(
    ...ACTION_IDS.map((id) => {
      const row = el('li', 'ck-row');
      const own = custom[id];
      const current = own === undefined ? `${ACTIONS[id].defaults} (de fábrica)` : own === null ? 'Sin atajo' : formatBinding(own);
      const change = el('button', 'btn', recording?.id === id ? 'Apretá la tecla o el botón…' : 'Cambiar');
      change.type = 'button';
      change.dataset.action = id;
      change.addEventListener('click', () => startRecording(id, change));
      change.addEventListener('auxclick', (e) => e.preventDefault());
      const remove = el('button', 'btn btn-quiet', 'Quitar');
      remove.type = 'button';
      remove.disabled = own === null;
      remove.addEventListener('click', () => void save({ ...custom, [id]: null }).then(() => say(`${ACTIONS[id].label}: sin atajo.`)));
      const reset = el('button', 'btn btn-quiet', 'De fábrica');
      reset.type = 'button';
      reset.disabled = own === undefined;
      reset.addEventListener('click', () => {
        const next = { ...custom };
        delete next[id];
        void save(next).then(() => say(`${ACTIONS[id].label}: vuelve a ${ACTIONS[id].defaults}.`));
      });
      row.append(el('span', 'ck-label', ACTIONS[id].label), el('kbd', 'ck-key', current), change, remove, reset);
      return row;
    }),
  );
}

function startRecording(id: ActionId, button: HTMLButtonElement): void {
  recording = { id, button };
  button.textContent = 'Apretá la tecla o el botón…';
  say('Esc cancela. Sirven teclas con o sin Alt, Ctrl o Shift y los botones de la rueda, atrás y adelante del mouse.');
}

/** Intenta asignar y explica el resultado. */
async function assign(id: ActionId, b: Binding): Promise<void> {
  recording = null;
  const reserved = reservedReason(b);
  if (reserved) {
    render();
    say(`${formatBinding(b)} no se puede usar: ${reserved}.`, true);
    return;
  }
  const conflict = conflictOf(custom, id, b, classifyKey);
  if (conflict?.kind === 'custom') {
    render();
    say(`${formatBinding(b)} ya es «${ACTIONS[conflict.other].label}». Quitáselo primero.`, true);
    return;
  }
  await save({ ...custom, [id]: b });
  say(
    conflict?.kind === 'default'
      ? `${ACTIONS[id].label}: ${formatBinding(b)}. Ojo: esa tecla ya hacía otra cosa de fábrica; ahora gana la tuya.`
      : `${ACTIONS[id].label}: ${formatBinding(b)}.${!('mouse' in b) && !b.alt && !b.ctrl ? ' Sin Alt ni Ctrl, solo anda fuera de los campos de texto.' : ''}`,
  );
}

function onRecordMouse(event: MouseEvent): void {
  if (!recording) return;
  const b = bindingOfMouse(event);
  if (!b) {
    if (event.button === 2) say('El clic derecho no se puede usar.', true);
    return; // el principal sigue siendo un clic normal (sobre el mismo botón: no hace nada)
  }
  event.preventDefault();
  void assign(recording.id, b);
}

document.addEventListener(
  'keydown',
  (event) => {
    if (!recording) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Escape' && !event.altKey && !event.ctrlKey && !event.shiftKey) {
      recording = null;
      render();
      say('Cancelado.');
      return;
    }
    const b = bindingOfKey(event);
    if (b) void assign(recording.id, b);
  },
  true,
);
// Rueda, atrás o adelante en cualquier lado de la página mientras se graba
window.addEventListener(
  'mousedown',
  (event) => {
    if (recording) onRecordMouse(event);
  },
  true,
);
window.addEventListener('mouseup', (event) => recording && bindingOfMouse(event) && event.preventDefault(), true);

resetAll?.addEventListener('click', () => void chrome.storage.sync.remove(CUSTOM_KEYS_KEY).then(() => say('Todos los atajos volvieron a los de fábrica.')));

const load = async (): Promise<void> => {
  custom = sanitizeCustomKeys((await chrome.storage.sync.get(CUSTOM_KEYS_KEY))[CUSTOM_KEYS_KEY]);
  render();
};
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'sync' && CUSTOM_KEYS_KEY in changes) {
    custom = sanitizeCustomKeys(changes[CUSTOM_KEYS_KEY]?.newValue);
    render();
  }
});
void load();
