/**
 * Armado de una cuenta según su último evento de armado o desarmado (los eventos que ya pidió la página, recortados en
 * shared/account-events.ts). Sirve cuando Miguel no da el estado del panel (Paradox, DSC, sin panel Hik).
 *
 * - Tipo de Gavriel: CLO = armado (cierre), OPN = desarmado (apertura); así los muestra el panel («Armado · CLO»).
 * - Si el tipo no dice, Contact ID: grupo 4xx de apertura/cierre. E = apertura (desarmado), R = cierre (armado), salvo
 *   E408 (armado rápido) y E406 (cancelación: no cambia el estado, se ignora).
 * No se adivina: un evento que no es de armado o desarmado no cuenta.
 */
import type { AccountEvent } from './account-events';

export type ArmByEvent = { state: 'armed' | 'disarmed'; at: number; label: string };

const ARM_TYPES = new Set(['CLO', 'CL', 'ARM']);
const DISARM_TYPES = new Set(['OPN', 'OP', 'DIS']);
/** Contact ID de apertura/cierre: 400–409 (menos 406), 441–459. */
const OPEN_CLOSE = /^([ER])4(0[0-57-9]|4[1-9]|5\d)$/;

export function armStateOf(e: Pick<AccountEvent, 'type' | 'code'>): 'armed' | 'disarmed' | null {
  const type = e.type.toUpperCase();
  if (ARM_TYPES.has(type)) return 'armed';
  if (DISARM_TYPES.has(type)) return 'disarmed';
  const m = OPEN_CLOSE.exec(e.code.toUpperCase());
  if (!m) return null;
  if (m[0] === 'E408') return 'armed';
  return m[1] === 'R' ? 'armed' : 'disarmed';
}

/** El evento de armado o desarmado más nuevo (los eventos pueden venir en cualquier orden). */
export function lastArmEvent(events: readonly Pick<AccountEvent, 'type' | 'code' | 'at'>[]): ArmByEvent | null {
  let best: ArmByEvent | null = null;
  for (const e of events) {
    const state = armStateOf(e);
    if (state && (!best || e.at > best.at)) best = { state, at: e.at, label: `${e.type || e.code}${e.code && e.type ? ` ${e.code}` : ''}` };
  }
  return best;
}
