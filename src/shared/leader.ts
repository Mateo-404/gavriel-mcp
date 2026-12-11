/**
 * Tecla líder (Espacio, como `<leader>` en Neovim): Espacio y después una letra o número, sin Ctrl ni Alt, con los dedos en la
 * fila base. Si dudás un instante aparece un menú con las opciones (como which-key.nvim); si ya la sabés, no aparece nada.
 * Lógica pura: qué comando de la tabla de atajos (key-map.ts) corresponde a cada secuencia en cada pantalla. Quién decide si
 * aplica (cuenta, panel, llamada) sigue siendo el manejador de shortcuts.ts, igual que con los atajos de siempre.
 */
import type { KeyCommand } from './key-map';

export type LeaderScope = 'cuenta' | 'panel';

export interface LeaderEntry {
  /** Tecla que se aprieta después del Espacio (minúscula o dígito; «1…9» = cualquier número). */
  key: string;
  /** Lo que se ve en el menú. */
  label: string;
  /** Grupo (otra tecla más), o el comando final. */
  next?: readonly LeaderEntry[];
}

const DIGITS = '1…9';

export const LEADER_MAP: Readonly<Record<LeaderScope, readonly LeaderEntry[]>> = {
  cuenta: [
    { key: DIGITS, label: 'Llamar al contacto N' },
    { key: 'c', label: 'Copiar «Estimado/a cliente» + dirección' },
    { key: 'n', label: 'Copiar el nombre del último llamado' },
    { key: 'w', label: 'Mensajes de WhatsApp' },
    { key: 'x', label: 'Rueda de cierre' },
  ],
  panel: [
    { key: DIGITS, label: 'Abrir el evento N' },
    { key: 'f', label: 'Filtros…', next: [{ key: DIGITS, label: 'Activar o quitar el filtro N' }] },
  ],
};

/** Resultado de apretar una tecla dentro de la secuencia. */
export type LeaderStep = { done: KeyCommand } | { group: readonly LeaderEntry[]; path: string } | { miss: true };

/** `path`: lo apretado antes en esta secuencia (p. ej. «f»). `code`: KeyboardEvent.code (posición física). */
export function leaderStep(scope: LeaderScope, path: string, code: string): LeaderStep {
  const digit = /^(?:Digit|Numpad)([1-9])$/.exec(code)?.[1];
  const letter = /^Key([A-Z])$/.exec(code)?.[1]?.toLowerCase();
  const pressed = digit ?? letter;
  if (!pressed) return { miss: true };
  const level = path === '' ? LEADER_MAP[scope] : LEADER_MAP[scope].find((e) => e.key === path)?.next;
  const entry = level?.find((e) => e.key === pressed || (digit && e.key === DIGITS));
  if (!entry) return { miss: true };
  if (entry.next) return { group: entry.next, path: path + pressed };
  const command = commandFor(scope, path, pressed);
  return command ? { done: command } : { miss: true };
}

function commandFor(scope: LeaderScope, path: string, pressed: string): KeyCommand | null {
  const n = Number(pressed);
  if (scope === 'cuenta' && path === '') {
    if (n >= 1 && n <= 9) return { kind: 'altDigit', position: n };
    if (pressed === 'c') return { kind: 'copyClient' };
    if (pressed === 'n') return { kind: 'copyLastContact' };
    if (pressed === 'w') return { kind: 'whatsapp' };
    if (pressed === 'x') return { kind: 'closeWheel' };
  }
  if (scope === 'panel') {
    if (path === '' && n >= 1 && n <= 9) return { kind: 'altDigit', position: n };
    if (path === 'f' && n >= 1 && n <= 9) return { kind: 'filter', position: n, letter: false };
  }
  return null;
}
