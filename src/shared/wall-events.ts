/**
 * Eventos nuevos de la cuenta mientras se miran las cámaras (pared de Miguel). Lógica pura; el dibujo está en miguel-wall.ts.
 *
 * Criterio (lo que hacen los VMS de monitoreo, como Milestone XProtect y Genetec Security Center, y lo que dice la
 * investigación de atención):
 * - Un evento nuevo aparece UNA vez, con un movimiento corto de entrada: la aparición brusca de un objeto nuevo capta la
 *   atención aunque se esté mirando otra cosa (Yantis y Jonides, 1984); el parpadeo continuo distrae y molesta (WCAG 2.3).
 * - Siempre en el mismo lugar, en un borde (la visión periférica detecta el cambio sin tapar el video).
 * - Después de unos segundos se achica a un contador que queda fijo: si el operador no lo vio (ceguera al cambio), el
 *   contador sigue ahí; nada desaparece sin dejar rastro.
 * - Color + ícono + texto (nunca solo color, por el daltonismo); sin sonido: Gavriel ya suena con cada alarma.
 */
import type { AccountEvent } from './account-events';

/** Pendiente o en atención: lo que el operador todavía tiene que mirar. */
export const isOpenEvent = (e: AccountEvent): boolean => e.status === 'pending' || e.status === 'attending';

export const eventKey = (e: AccountEvent): string => e.id || `${e.at}|${e.code}|${e.zone?.code ?? ''}|${e.ref}`;

/** Eventos abiertos que no estaban en `seen` (los anota), del más viejo al más nuevo: así se apilan en orden. */
export function freshEvents(list: readonly AccountEvent[], seen: Set<string>): AccountEvent[] {
  const out: AccountEvent[] = [];
  for (const e of list) {
    const key = eventKey(e);
    if (seen.has(key)) continue;
    seen.add(key);
    if (isOpenEvent(e)) out.push(e);
  }
  return out.sort((a, b) => a.at - b.at);
}

export type EventTone = 'alarm' | 'trouble' | 'info';
/** Alarmas reales (robo, pánico, incendio, médica, asalto): rojo. Armado y desarmado: neutro. El resto (fallas): ámbar. */
const ALARM = new Set(['BUR', 'PAN', 'FIR', 'MED', 'HUP', 'DUR', 'SOS', 'GAS', 'FDV']);
const INFO = new Set(['CLO', 'CLR', 'CLT', 'CLF', 'RCL', 'KCL', 'ACL', 'CLA', 'CLP', 'OPN', 'ROP', 'KOP']);
export function eventTone(type: string): EventTone {
  const t = type.toUpperCase();
  return ALARM.has(t) ? 'alarm' : INFO.has(t) ? 'info' : 'trouble';
}

const pad = (n: number): string => String(n).padStart(2, '0');

/** Una línea corta: «02:09 · Alarma de robo · Zona 3 Living». */
export function eventLine(e: AccountEvent): string {
  const d = new Date(e.at);
  const time = e.at ? `${pad(d.getHours())}:${pad(d.getMinutes())}` : '';
  const what = e.label || e.type || e.code || 'Evento';
  const zone = e.zone ? `Zona ${e.zone.code}${e.zone.name ? ` ${e.zone.name}` : ''}` : e.ref ? `N.º ${e.ref}` : '';
  return [time, what, zone].filter(Boolean).join(' · ');
}

/** Texto del contador: «3 eventos pendientes» / «1 evento pendiente». */
export const pendingText = (n: number): string => `${n} ${n === 1 ? 'evento pendiente' : 'eventos pendientes'}`;
