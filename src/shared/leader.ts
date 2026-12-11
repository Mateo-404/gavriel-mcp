/**
 * «G» y una letra: ir a otra pantalla (como `g` en Gmail, GitHub y Vim). Es la única secuencia de dos teclas: todo lo demás es
 * una tecla sola (ver key-map.ts). Si dudás un instante después de G aparece el menú con las pantallas (como which-key).
 * Lógica pura: qué comando corresponde a la segunda tecla.
 */
import type { KeyCommand } from './key-map';

export interface LeaderEntry {
  key: string;
  label: string;
}

/** Pantallas de Gavriel (menú lateral, relevado en vivo el 11/12/2026). Letra = inicial, salvo choques. */
export const GOTO: readonly (LeaderEntry & { path: string })[] = [
  { key: 'p', label: 'Panel de monitoreo', path: '/monitoring-panel' },
  { key: 'c', label: 'Cuentas', path: '/accounts' },
  { key: 'e', label: 'Monitor de eventos', path: '/events' },
  { key: 'm', label: 'Mapa', path: '/map' },
  { key: 't', label: 'Tickets', path: '/tickets' },
  { key: 'v', label: 'Video', path: '/video' },
  { key: 's', label: 'Servicios técnicos', path: '/service-panel' },
  { key: 'd', label: 'Dashboard de monitoreo', path: '/dashboard' },
  { key: 'o', label: 'Monitoreo', path: '/monitoring' },
  { key: 'i', label: 'Inicio', path: '/' },
];

/** Resultado de la tecla que sigue a G. */
export type LeaderStep = { done: KeyCommand } | { miss: true };

export function leaderStep(code: string): LeaderStep {
  const letter = /^Key([A-Z])$/.exec(code)?.[1]?.toLowerCase();
  const target = letter ? GOTO.find((g) => g.key === letter) : undefined;
  return target ? { done: { kind: 'goto', path: target.path } } : { miss: true };
}
