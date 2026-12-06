/**
 * «Sonar solo con eventos nuevos» (opcional, apagado por defecto; mundo de la página). Lógica pura.
 *
 * Leído en el código de Gavriel (5/12/2026): el panel vuelve a tocar la secuencia de alarmas con cada respuesta de pendientes que
 * traiga cualquier cambio (cada 5 a 20 s), aunque no haya ningún evento nuevo. Con esta opción:
 *  - cada respuesta de `accounts-with-pending-events` se compara con la anterior: un tipo nuevo en una cuenta o más eventos de un
 *    tipo es «evento nuevo» y abre una ventana de ALARM_WINDOW_MS en la que Gavriel suena normal (su secuencia dura hasta ~34 s);
 *  - fuera de esa ventana, los sonidos de alarma no suenan.
 * A prueba de alarmas perdidas: sin datos todavía (o con la respuesta rota) se deja sonar siempre.
 */
import type { PendingAccount } from './event-alerts';

export const ALARM_WINDOW_MS = 40_000;

export class AlarmGate {
  private counts: Map<string, number> | null = null;
  private lastNewAt = -Infinity;

  /** Una respuesta nueva de pendientes. La primera de la página cuenta como nueva (lo que ya estaba suena una vez). */
  observe(pending: readonly PendingAccount[], now: number): void {
    const next = new Map<string, number>();
    let fresh = this.counts === null;
    for (const account of pending) {
      for (const group of account.groups) {
        const key = `${account.accountId}|${group.code}`;
        next.set(key, group.count);
        if (!fresh && group.count > (this.counts!.get(key) ?? 0)) fresh = true;
      }
    }
    this.counts = next;
    if (fresh) this.lastNewAt = now;
  }

  /** ¿Puede sonar una alarma ahora? */
  allow(now: number): boolean {
    return this.counts === null || now - this.lastNewAt < ALARM_WINDOW_MS;
  }
}

/** Una sola regla por página: la alimenta net-tap.ts y la consulta mute.ts (los dos van en el mismo script). */
export const alarmGate = new AlarmGate();
