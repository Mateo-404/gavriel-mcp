/**
 * Atajos personalizados (issue #36): cada usuario puede asignar a una acción una tecla, una combinación o un botón del mouse,
 * o quitarle el atajo. Puro (sin DOM ni chrome.*): lo usan shortcuts.ts y la página de ajustes.
 *
 * - Se guarda en `chrome.storage.sync` (`customShortcuts`): sigue al usuario de Chrome. Lo que no está, usa el de fábrica.
 * - Una acción con atajo propio (o quitado, `null`) deja de responder a los de fábrica: «una tecla = un significado».
 * - Nunca se aceptan el clic principal ni el derecho, ni teclas del navegador o del sistema (`reservedReason`).
 * - Sin Alt ni Ctrl, solo actúa fuera de los campos de texto (lo decide shortcuts.ts, igual que las letras solas).
 */
import { isRecord } from './schema';
import type { KeyCommand, KeyLike } from './key-map';

export const CUSTOM_KEYS_KEY = 'customShortcuts';

/** Tecla (por posición física, `code`) con modificadores, o botón del mouse (1 rueda, 3 atrás, 4 adelante). */
export type Binding = { code: string; alt: boolean; ctrl: boolean; shift: boolean } | { mouse: 1 | 3 | 4; alt: boolean; ctrl: boolean; shift: boolean };

/** Acción → su atajo propio, o `null` si el usuario se lo quitó. La que no está usa los de fábrica. */
export type CustomKeys = Partial<Record<ActionId, Binding | null>>;

export const ACTIONS = {
  mute: { label: 'Silenciar / activar el micrófono', command: { kind: 'mute' }, defaults: 'M · Alt+M' },
  hangup: { label: 'Cortar la llamada', command: { kind: 'hangup' }, defaults: 'Alt+Q' },
  roundNext: { label: 'Llamar al siguiente de la ronda', command: { kind: 'roundNext' }, defaults: 'Enter · Alt+Enter' },
  ctrlEnter: { label: 'Cerrar / confirmar (Ctrl+Enter)', command: { kind: 'ctrlEnter' }, defaults: 'Ctrl+Enter' },
  copyClient: { label: 'Copiar «Estimado/a cliente»', command: { kind: 'copyClient' }, defaults: 'C · Alt+C' },
  copyLastContact: { label: 'Copiar el nombre del último llamado', command: { kind: 'copyLastContact' }, defaults: 'N · Alt+Shift' },
  whatsapp: { label: 'Mensajes de WhatsApp', command: { kind: 'whatsapp' }, defaults: 'W · ,' },
  closeWheel: { label: 'Rueda de cierre', command: { kind: 'closeWheel' }, defaults: 'X · .' },
  media: { label: 'Pausar / seguir la música', command: { kind: 'media' }, defaults: 'Ctrl+Espacio' },
  focusSearch: { label: 'Ir al buscador', command: { kind: 'focusSearch' }, defaults: '/' },
  help: { label: 'Lista de atajos', command: { kind: 'help' }, defaults: '?' },
  softphone: { label: 'Abrir / cerrar el teléfono', command: { kind: 'softphone' }, defaults: 'P' },
  prioHigh: { label: 'Panel: Prioridad alta', command: { kind: 'prioHigh' }, defaults: 'A' },
  prioMedium: { label: 'Panel: Prioridad media', command: { kind: 'prioMedium' }, defaults: 'S' },
  prioLow: { label: 'Panel: Prioridad baja', command: { kind: 'prioLow' }, defaults: 'D' },
  voiceMic: { label: 'Meet/Discord: silenciar el micrófono', command: { kind: 'voiceMic' }, defaults: 'sin atajo' },
  voiceDeafen: { label: 'Discord: ensordecer', command: { kind: 'voiceDeafen' }, defaults: 'sin atajo' },
  voiceCam: { label: 'Meet/Discord: cámara', command: { kind: 'voiceCam' }, defaults: 'sin atajo' },
} as const satisfies Record<string, { label: string; command: KeyCommand; defaults: string }>;

export type ActionId = keyof typeof ACTIONS;
export const ACTION_IDS = Object.keys(ACTIONS) as ActionId[];
const ACTION_OF_KIND = new Map<string, ActionId>(ACTION_IDS.map((id) => [ACTIONS[id].command.kind, id]));

/** Acción configurable a la que pertenece un comando de la tabla de fábrica (o null si no es configurable). */
export const actionOfCommand = (command: KeyCommand): ActionId | null => ACTION_OF_KIND.get(command.kind) ?? null;

const MODIFIER_KEYS = new Set(['Alt', 'Control', 'Shift', 'Meta', 'AltGraph', 'CapsLock', 'OS']);

/** La tecla apretada como atajo, o null si es solo un modificador. */
export function bindingOfKey(k: Pick<KeyLike, 'key' | 'code' | 'altKey' | 'ctrlKey' | 'shiftKey'>): Binding | null {
  if (!k.code || MODIFIER_KEYS.has(k.key)) return null;
  return { code: k.code, alt: k.altKey, ctrl: k.ctrlKey, shift: k.shiftKey };
}

/** El botón del mouse como atajo (solo rueda, atrás y adelante), o null. */
export function bindingOfMouse(e: { button: number; altKey: boolean; ctrlKey: boolean; shiftKey: boolean }): Binding | null {
  return e.button === 1 || e.button === 3 || e.button === 4 ? { mouse: e.button, alt: e.altKey, ctrl: e.ctrlKey, shift: e.shiftKey } : null;
}

export const sameBinding = (a: Binding, b: Binding): boolean =>
  a.alt === b.alt && a.ctrl === b.ctrl && a.shift === b.shift && ('mouse' in a ? 'mouse' in b && a.mouse === b.mouse : 'code' in b && a.code === b.code);

/** ¿Hace falta estar fuera de un campo de texto? (sin Alt ni Ctrl, una tecla sola escribe) */
export const needsOutsideField = (b: Binding): boolean => !('mouse' in b) && !b.alt && !b.ctrl;

const KEY_NAMES: Record<string, string> = { Space: 'Espacio', Enter: 'Enter', Escape: 'Esc', Backquote: '`', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: '\\', Semicolon: 'Ñ', Quote: "'", Comma: ',', Period: '.', Slash: '/', IntlBackslash: '<' };
const MOUSE_NAMES = { 1: 'Clic de la rueda', 3: 'Botón atrás del mouse', 4: 'Botón adelante del mouse' } as const;

const keyName = (code: string): string =>
  KEY_NAMES[code] ??
  (/^Key[A-Z]$/.test(code) ? code.slice(3) : /^Digit\d$/.test(code) ? code.slice(5) : /^Numpad\d$/.test(code) ? `${code.slice(6)} (numérico)` : code.startsWith('Arrow') ? { ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→' }[code] ?? code : code);

/** Cómo se muestra: «Ctrl+Alt+M», «Botón atrás del mouse». */
export function formatBinding(b: Binding): string {
  const mods = [b.ctrl && 'Ctrl', b.alt && 'Alt', b.shift && 'Shift'].filter(Boolean) as string[];
  return [...mods, 'mouse' in b ? MOUSE_NAMES[b.mouse] : keyName(b.code)].join('+');
}

/** Teclas del navegador o del sistema que Ctrl solo usa (copiar, pegar, pestañas, buscar, imprimir…). */
const CTRL_RESERVED = new Set(['KeyA', 'KeyC', 'KeyV', 'KeyX', 'KeyZ', 'KeyY', 'KeyW', 'KeyT', 'KeyN', 'KeyL', 'KeyR', 'KeyP', 'KeyS', 'KeyF', 'KeyG', 'KeyH', 'KeyJ', 'KeyD', 'KeyO', 'KeyU', 'KeyE', 'KeyK', 'KeyQ', 'Tab', 'PageUp', 'PageDown', 'Minus', 'Equal', 'Digit0', 'Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7', 'Digit8', 'Digit9']);
/** Sin modificadores: escribir, moverse y las del navegador. */
const BARE_RESERVED = new Set(['Tab', 'Enter', 'NumpadEnter', 'Escape', 'Space', 'Backspace', 'Delete', 'F1', 'F3', 'F5', 'F6', 'F7', 'F11', 'F12', 'Home', 'End', 'PageUp', 'PageDown', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);

/** Por qué no se puede usar este atajo (o null si se puede). */
export function reservedReason(b: Binding): string | null {
  if ('mouse' in b) return null; // rueda, atrás y adelante: el clic principal y el derecho ni se pueden grabar
  const { code, alt, ctrl, shift } = b;
  if (code === 'F4' && alt) return 'Alt+F4 cierra la ventana';
  if (code === 'Tab' && (alt || ctrl)) return 'cambia de ventana o de pestaña';
  if (ctrl && !alt && CTRL_RESERVED.has(code)) return 'es un atajo del navegador (copiar, pegar, pestañas…)';
  if (ctrl && shift && ['KeyI', 'KeyJ', 'KeyC', 'KeyT', 'KeyN', 'KeyW', 'Delete', 'KeyB', 'KeyO'].includes(code)) return 'es un atajo del navegador';
  if (ctrl && alt && code === 'Delete') return 'es un atajo del sistema';
  if (!alt && !ctrl && !shift && BARE_RESERVED.has(code)) return 'esa tecla sola la usan la página y el navegador';
  if (!alt && !ctrl && (code === 'F5' || code === 'F12' || code === 'F11')) return 'es una tecla del navegador';
  if (!alt && !ctrl && shift && code === 'Tab') return 'mueve el foco hacia atrás';
  return null;
}

const MAX_CODE = 24;
function parseBinding(value: unknown): Binding | null | undefined {
  if (value === null) return null;
  if (!isRecord(value)) return undefined;
  const mods = { alt: value.alt === true, ctrl: value.ctrl === true, shift: value.shift === true };
  if (value.mouse === 1 || value.mouse === 3 || value.mouse === 4) return { mouse: value.mouse, ...mods };
  if (typeof value.code === 'string' && /^[A-Za-z0-9]{1,24}$/.test(value.code) && value.code.length <= MAX_CODE) {
    const b: Binding = { code: value.code, ...mods };
    return reservedReason(b) ? undefined : b;
  }
  return undefined;
}

/** Lo guardado, validado: solo acciones conocidas, atajos válidos y no reservados, sin repetidos (gana el primero). */
export function sanitizeCustomKeys(value: unknown): CustomKeys {
  if (!isRecord(value)) return {};
  const out: CustomKeys = {};
  const used: Binding[] = [];
  for (const id of ACTION_IDS) {
    if (!(id in value)) continue;
    const b = parseBinding(value[id]);
    if (b === undefined) continue;
    if (b && used.some((u) => sameBinding(u, b))) continue;
    if (b) used.push(b);
    out[id] = b;
  }
  return out;
}

/** Qué acción propia tiene este atajo (o null). */
export function customActionFor(custom: CustomKeys, b: Binding): ActionId | null {
  for (const id of ACTION_IDS) {
    const own = custom[id];
    if (own && sameBinding(own, b)) return id;
  }
  return null;
}

/**
 * El comando para una tecla, mirando primero los atajos propios: si la tecla es de una acción propia, esa; si el comando de
 * fábrica pertenece a una acción que el usuario cambió o quitó, nada (no responde a dos teclas).
 */
export function resolveKey(custom: CustomKeys, k: KeyLike, classify: (k: KeyLike) => KeyCommand | null): { command: KeyCommand; custom: Binding | null } | null {
  const b = bindingOfKey(k);
  const own = b && !k.metaKey && !k.isComposing && !k.altGraph ? customActionFor(custom, b) : null;
  if (own && b) return { command: ACTIONS[own].command, custom: b };
  const command = classify(k);
  if (!command) return null;
  const action = actionOfCommand(command);
  if (action && action in custom) return null;
  return { command, custom: null };
}

/** `key` aproximado de un `code` (teclado latinoamericano/español), solo para preguntarle a la tabla de fábrica. */
function keyOfCode(code: string): string {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3).toLowerCase();
  if (/^(Digit|Numpad)\d$/.test(code)) return code.slice(-1);
  return ({ Enter: 'Enter', NumpadEnter: 'Enter', Escape: 'Escape', Space: ' ', Period: '.', Comma: ',', Slash: '/', NumpadDecimal: '.' } as Record<string, string>)[code] ?? code;
}

/**
 * Para la página de ajustes: con qué choca este atajo. Otra acción propia (no se permite) o un atajo de fábrica de otra cosa
 * (se permite: el propio tiene prioridad, pero se avisa).
 */
export function conflictOf(
  custom: CustomKeys,
  id: ActionId,
  b: Binding,
  classify: (k: KeyLike) => KeyCommand | null,
): { kind: 'custom'; other: ActionId } | { kind: 'default'; command: KeyCommand } | null {
  for (const other of ACTION_IDS) {
    const own = custom[other];
    if (other !== id && own && sameBinding(own, b)) return { kind: 'custom', other };
  }
  if ('mouse' in b) return null;
  const k: KeyLike = { key: keyOfCode(b.code), code: b.code, altKey: b.alt, ctrlKey: b.ctrl, shiftKey: b.shift, metaKey: false, isComposing: false, altGraph: false };
  const command = classify(k);
  if (!command || command.kind === ACTIONS[id].command.kind) return null;
  const owner = actionOfCommand(command);
  if (owner && owner in custom) return null; // esa acción ya no usa sus teclas de fábrica
  return { kind: 'default', command };
}
