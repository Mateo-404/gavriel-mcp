/**
 * Armado de una cuenta según su último evento de armado o desarmado (los eventos que ya pidió la página, recortados en
 * shared/account-events.ts). Sirve cuando Miguel no da el estado del panel (Paradox, DSC, sin panel Hik).
 *
 * - Tipo de Gavriel (catálogo /events-types, relevado el 16/12/2026): armado CLO, CLR, CLT, CLF, RCL, KCL, ACL (ícono
 *   fa-lock); armado parcial CLA «Armado Parcial» y CLP «Armado Parcial Estoy» (ícono fa-house-chimney-user); desarmado
 *   OPN, ROP, KOP. Así los muestra el panel («Armado · CLO»).
 * - Si el tipo no dice, Contact ID: grupo 4xx de apertura/cierre. E = apertura (desarmado), R = cierre (armado), salvo
 *   E408 (armado rápido) y E406 (cancelación: no cambia el estado, se ignora). Los códigos que Gavriel pone en CLA y CLP
 *   (R441, E456, R456, E470, NL, CG) son armado parcial.
 * No se adivina: un evento que no es de armado o desarmado no cuenta.
 */
import type { AccountEvent } from './account-events';

export type ArmByEvent = { state: 'armed' | 'partial' | 'disarmed'; at: number; label: string };

const ARM_TYPES = new Set(['CLO', 'CLR', 'CLT', 'CLF', 'RCL', 'KCL', 'ACL']);
const PARTIAL_TYPES = new Set(['CLA', 'CLP']);
// (DIS no: en Gavriel es «Cambio de Entrada Digital» de los rastreadores)
const DISARM_TYPES = new Set(['OPN', 'ROP', 'KOP']);
/** Códigos de los tipos CLA y CLP de Gavriel. */
const PARTIAL_CODES = new Set(['R441', 'E456', 'R456', 'E470', 'NL', 'CG']);
/** Contact ID de apertura/cierre: 400–409 (menos 406), 441–459. */
const OPEN_CLOSE = /^([ER])4(0[0-57-9]|4[1-9]|5\d)$/;

export function armStateOf(e: Pick<AccountEvent, 'type' | 'code'>): ArmByEvent['state'] | null {
  const type = e.type.toUpperCase();
  const code = e.code.toUpperCase();
  if (PARTIAL_TYPES.has(type)) return 'partial';
  if (ARM_TYPES.has(type)) return 'armed';
  if (DISARM_TYPES.has(type)) return 'disarmed';
  // sin tipo conocido: el código, como lo agrupa Gavriel
  if (PARTIAL_CODES.has(code)) return 'partial';
  if (code === 'CL') return 'armed';
  if (code === 'OP') return 'disarmed';
  const m = OPEN_CLOSE.exec(code);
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
