/**
 * Tecla líder (Espacio, como `<leader>` en Neovim): Espacio y después una letra o número, sin Ctrl ni Alt, con los dedos en la
 * fila base. Si dudás un instante aparece un menú con las opciones (como which-key.nvim); si ya la sabés, no aparece nada.
 * Lógica pura: qué comando de la tabla de atajos (key-map.ts) corresponde a cada secuencia en cada pantalla. Quién decide si
 * aplica (cuenta, panel, llamada) sigue siendo el manejador de shortcuts.ts, igual que con los atajos de siempre.
 *
 * «G» (ir a, como `g` en Gmail/GitHub/Vim) está en todas las pantallas: Espacio G P = panel, etc.
 */
import type { KeyCommand } from './key-map';

export type LeaderScope = 'cuenta' | 'panel' | 'global';

export interface LeaderEntry {
  /** Tecla que se aprieta después del Espacio (minúscula o dígito; «1…9» = cualquier número). */
  key: string;
  /** Lo que se ve en el menú. */
  label: string;
  /** Grupo (otra tecla más), o el comando final. */
  next?: readonly LeaderEntry[];
}

const DIGITS = '1…9';

/** Pantallas de Gavriel (menú lateral, relevado en vivo el 11/12/2026). Letra = inicial, salvo choques. */
export const GOTO: readonly { key: string; label: string; path: string }[] = [
  { key: 'p', label: 'Panel de monitoreo', path: '/monitoring-panel' },
  { key: 'i', label: 'Inicio', path: '/' },
  { key: 'o', label: 'Monitoreo', path: '/monitoring' },
  { key: 'c', label: 'Cuentas', path: '/accounts' },
  { key: 'e', label: 'Monitor de eventos', path: '/events' },
  { key: 'm', label: 'Mapa', path: '/map' },
  { key: 'v', label: 'Video', path: '/video' },
  { key: 't', label: 'Tickets', path: '/tickets' },
  { key: 's', label: 'Servicios técnicos', path: '/service-panel' },
  { key: 'd', label: 'Dashboard de monitoreo', path: '/dashboard' },
];

const GLOBAL: readonly LeaderEntry[] = [
  { key: 'g', label: 'Ir a…', next: GOTO.map(({ key, label }) => ({ key, label })) },
  { key: '/', label: 'Buscar (foco en el buscador)' },
];

export const LEADER_MAP: Readonly<Record<LeaderScope, readonly LeaderEntry[]>> = {
  cuenta: [
    { key: DIGITS, label: 'Llamar al contacto N' },
    { key: 'c', label: 'Copiar «Estimado/a cliente» + dirección' },
    { key: 'n', label: 'Copiar el nombre del último llamado' },
    { key: 'w', label: 'Mensajes de WhatsApp' },
    { key: 'x', label: 'Rueda de cierre' },
    { key: 't', label: 'Pestañas…', next: [{ key: DIGITS, label: 'Ir a la pestaña N' }] },
    ...GLOBAL,
  ],
  panel: [
    { key: DIGITS, label: 'Abrir el evento N' },
    { key: 'f', label: 'Filtros…', next: [{ key: DIGITS, label: 'Activar o quitar el filtro N' }] },
    ...GLOBAL,
  ],
  global: GLOBAL,
};

/** Resultado de apretar una tecla dentro de la secuencia. */
export type LeaderStep = { done: KeyCommand } | { group: readonly LeaderEntry[]; path: string } | { miss: true };

const pressedOf = (code: string, key: string): { pressed: string; digit: boolean } | null => {
  // «/» depende del teclado (Shift+7 en español): se mira el carácter, antes que la posición
  if (key === '/' || code === 'NumpadDivide') return { pressed: '/', digit: false };
  const digit = /^(?:Digit|Numpad)([1-9])$/.exec(code)?.[1];
  if (digit) return { pressed: digit, digit: true };
  const letter = /^Key([A-Z])$/.exec(code)?.[1]?.toLowerCase();
  if (letter) return { pressed: letter, digit: false };
  return null;
};

/** `path`: lo apretado antes en esta secuencia (p. ej. «f»). `code`/`key`: los del KeyboardEvent. */
export function leaderStep(scope: LeaderScope, path: string, code: string, key = ''): LeaderStep {
  const p = pressedOf(code, key);
  if (!p) return { miss: true };
  const level = path === '' ? LEADER_MAP[scope] : LEADER_MAP[scope].find((e) => e.key === path)?.next;
  const entry = level?.find((e) => e.key === p.pressed || (p.digit && e.key === DIGITS));
  if (!entry) return { miss: true };
  if (entry.next) return { group: entry.next, path: path + p.pressed };
  const command = commandFor(scope, path, p.pressed);
  return command ? { done: command } : { miss: true };
}

function commandFor(scope: LeaderScope, path: string, pressed: string): KeyCommand | null {
  const n = Number(pressed);
  const isDigit = n >= 1 && n <= 9;
  if (path === 'g') {
    const target = GOTO.find((g) => g.key === pressed);
    return target ? { kind: 'goto', path: target.path } : null;
  }
  if (path === '' && pressed === '/') return { kind: 'focusSearch' };
  if (scope === 'cuenta') {
    if (path === '' && isDigit) return { kind: 'altDigit', position: n };
    if (path === 't' && isDigit) return { kind: 'accountTab', position: n };
    if (path === '') {
      if (pressed === 'c') return { kind: 'copyClient' };
      if (pressed === 'n') return { kind: 'copyLastContact' };
      if (pressed === 'w') return { kind: 'whatsapp' };
      if (pressed === 'x') return { kind: 'closeWheel' };
    }
  }
  if (scope === 'panel') {
    if (path === '' && isDigit) return { kind: 'altDigit', position: n };
    if (path === 'f' && isDigit) return { kind: 'filter', position: n, letter: false };
  }
  return null;
}
