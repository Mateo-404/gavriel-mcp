/**
 * Tabla de atajos: qué comando es cada combinación de teclas. Pura (solo mira la tecla y los modificadores), así se prueba
 * sin DOM. Si el comando aplica o no (estar en una cuenta, en el panel, en llamada…) lo decide el manejador de
 * shortcuts.ts. El orden de las reglas es el de prioridad: la primera que coincide gana.
 */
import { type ArrowKey, isArrowKey } from './grid';
import { digitFromKeyCode, filterFromLetterCode, shiftedDigit } from './labels';

export interface KeyLike {
  key: string;
  code: string;
  altKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
  isComposing: boolean;
  altGraph: boolean;
}

export type KeyCommand =
  | { kind: 'media' }
  | { kind: 'dialDigit'; digit: string }
  | { kind: 'copyLastContact'; bare?: boolean }
  | { kind: 'arrow'; key: ArrowKey; letter?: boolean }
  | { kind: 'filter'; position: number | null; letter: boolean }
  | { kind: 'altHold' }
  | { kind: 'copyClient'; bare?: boolean }
  | { kind: 'mute'; bare?: boolean }
  | { kind: 'roundNext' }
  | { kind: 'altDigit'; position: number }
  | { kind: 'enter' }
  | { kind: 'escape' }
  | { kind: 'ctrlEnter' }
  | { kind: 'closeWheel' }
  | { kind: 'whatsapp' }
  | { kind: 'hangup' }
  | { kind: 'help' }
  | { kind: 'focusSearch' }
  | { kind: 'goto'; path: string }
  | { kind: 'accountTab'; position: number }
  /** «T»: la pestaña siguiente de la cuenta (Shift+T, la anterior). */
  | { kind: 'nextTab'; back: boolean }
  /** Meet/Discord (issue #37): solo con atajo propio, no tienen tecla de fábrica. */
  | { kind: 'voiceMic' }
  | { kind: 'voiceDeafen' }
  | { kind: 'voiceCam' }
  /** Teclas fijas que aprietan un botón de Gavriel (shared/press-targets.ts): P teléfono; A, S, D prioridades. */
  | { kind: 'softphone' }
  | { kind: 'prioHigh' }
  | { kind: 'prioMedium' }
  | { kind: 'prioLow' };

/** Convierte un KeyboardEvent en lo único que la tabla mira. */
export const keyOf = (e: KeyboardEvent): KeyLike => ({
  key: e.key,
  code: e.code,
  altKey: e.altKey,
  ctrlKey: e.ctrlKey,
  shiftKey: e.shiftKey,
  metaKey: e.metaKey,
  isComposing: e.isComposing,
  altGraph: e.getModifierState('AltGraph'),
});

/** Letras solas (fila de arriba e izquierda, lejos de H J K L). G (ir a…) la maneja leader.ts. */
const SINGLE: Readonly<Record<string, KeyCommand>> = {
  KeyC: { kind: 'copyClient', bare: true },
  KeyN: { kind: 'copyLastContact', bare: true },
  KeyW: { kind: 'whatsapp' },
  KeyX: { kind: 'closeWheel' },
  KeyP: { kind: 'softphone' },
  KeyM: { kind: 'mute', bare: true },
  // A S D: las tres tarjetas de prioridad, en su orden en pantalla (alta, media, baja), sobre la fila base
  KeyA: { kind: 'prioHigh' },
  KeyS: { kind: 'prioMedium' },
  KeyD: { kind: 'prioLow' },
};

/** Fila base de Vim: H izquierda, J abajo, K arriba, L derecha. */
const VIM_ARROWS: Readonly<Record<string, ArrowKey>> = { KeyH: 'ArrowLeft', KeyJ: 'ArrowDown', KeyK: 'ArrowUp', KeyL: 'ArrowRight' };

export function classifyKey(k: KeyLike): KeyCommand | null {
  if (k.metaKey || k.isComposing) return null;
  const { key, code, altKey: alt, ctrlKey: ctrl, shiftKey: shift } = k;
  const altOnly = alt && !ctrl && !k.altGraph; // en Windows AltGr se reporta como Ctrl+Alt

  if (ctrl && !alt && !shift && (code === 'Space' || key === ' ')) return { kind: 'media' };
  if (!ctrl && !alt && !shift && /^[0-9]$/.test(key)) return { kind: 'dialDigit', digit: key };
  if (!ctrl && ((key === 'Shift' && alt) || (key === 'Alt' && shift))) return { kind: 'copyLastContact' };
  if (!alt && !ctrl && isArrowKey(key)) return { kind: 'arrow', key };
  // H J K L como en Vim (fila base, sin mover la mano a las flechas): solo letras solas, por posición física
  if (!alt && !ctrl && !shift && VIM_ARROWS[code]) return { kind: 'arrow', key: VIM_ARROWS[code]!, letter: true };
  // Una sola letra, sin modificadores (como en Gmail): solo actúan fuera de los campos (lo decide shortcuts.ts)
  if (!alt && !ctrl && !shift) {
    const single = SINGLE[code];
    if (single) return single;
  }
  if (!alt && !ctrl && code === 'KeyT') return { kind: 'nextTab', back: shift };
  if (altOnly && shift) return { kind: 'filter', position: shiftedDigit(code, key), letter: false };
  if (shift && key === '?' && !alt && !ctrl) return { kind: 'help' };
  if (shift && key === '/' && !alt && !ctrl) return { kind: 'focusSearch' };
  if (shift) return null;
  // Alt+Q: cortar la llamada (la única tecla que corta; antes de los filtros: en el panel Alt+Q era el filtro 1)
  if (altOnly && code === 'KeyQ') return { kind: 'hangup' };
  if (altOnly) {
    const letter = filterFromLetterCode(code);
    if (letter) return { kind: 'filter', position: letter, letter: true };
  }
  if (key === 'Alt') return ctrl ? null : { kind: 'altHold' };
  if (altOnly && code === 'KeyC') return { kind: 'copyClient' };
  if (altOnly && code === 'KeyM') return { kind: 'mute' };
  if (altOnly && key === 'Enter') return { kind: 'roundNext' };
  if (altOnly) {
    const position = digitFromKeyCode(code);
    return position ? { kind: 'altDigit', position } : null;
  }
  if (!alt && !ctrl && key === 'Enter') return { kind: 'enter' };
  if (!alt && !ctrl && key === 'Escape') return { kind: 'escape' };
  if (ctrl && !alt && key === 'Enter') return { kind: 'ctrlEnter' };
  // «.» solo (también el del teclado numérico): la rueda de cierre con plantillas
  if (!alt && !ctrl && (key === '.' || code === 'Period' || (code === 'NumpadDecimal' && key === ','))) return { kind: 'closeWheel' };
  // «?» (Shift+la tecla que sea, según el teclado): la hoja de atajos
  if (!alt && !ctrl && key === '?') return { kind: 'help' };
  // «/» (como en Gmail, GitHub, YouTube): foco en el buscador de la pantalla
  if (!alt && !ctrl && key === '/') return { kind: 'focusSearch' };
  // «,» solo (la tecla de la coma, no la del teclado numérico, que es la rueda): mensajes de WhatsApp para el cliente
  if (!alt && !ctrl && key === ',' && code === 'Comma') return { kind: 'whatsapp' };
  return null;
}
