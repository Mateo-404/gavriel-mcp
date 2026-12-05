/**
 * Alt+Enter: siguiente contacto de la ronda de llamadas. Con una llamada en curso, la corta primero; si hace falta cuenta 5 s
 * (Esc cancela, otro Alt+Enter llama ya) y llama al próximo contacto tildado. Solo cuenta una llamada si de verdad arrancó (si
 * Gavriel no dejó llamar, el contacto sigue pendiente).
 *
 * Dónde llama:
 *  - En una cuenta: a sus contactos, tocando el botón real (como siempre). La ronda es de la cuenta donde arrancó: si mientras
 *    corta o cuenta se abre OTRA cuenta, se detiene y no llama a nadie (un contacto de otra cuenta no se llama por accidente).
 *  - Fuera de toda cuenta (panel, mapa, otra sección) con una ronda en marcha: sigue la ronda de SU cuenta sin cambiar de
 *    pantalla (v0.68.1, ver shared/round-dial.ts). Deja el mismo registro que el botón y arma el piloto atado a esa cuenta.
 *
 * Todo lo que toca la página llega por `deps`, así esta lógica se prueba sin pantalla ni esperas reales (test/round-next.test.ts).
 */
import type { RoundNumber } from '../shared/call-round';

export interface RemoteRound {
  /** Cuenta de la ronda en marcha (aunque no esté abierta), o null. */
  account: () => string | null;
  /** A quién toca en la ronda de esa cuenta (sin leer la pantalla). */
  peek: () => { accountId: string; position: number; round: RoundNumber; name: string } | { message: string };
  /** Llama sin abrir la cuenta: true si arrancó, o el motivo para el aviso. */
  call: (accountId: string, index: number, name: string) => Promise<true | string>;
  commit: (accountId: string, position: number, round: RoundNumber) => void;
}

export interface RoundNextDeps {
  currentAccountId: () => string | null;
  modalOpen: () => boolean;
  isCalling: () => boolean;
  /** Corta con la función del softphone (true si lo hizo). */
  hangUpDirect: () => Promise<boolean>;
  /** Corta por la interfaz (respaldo). */
  hangUpUi: () => Promise<void>;
  waitFor: <T>(read: () => T | null | undefined, ms: number) => Promise<T | null | undefined>;
  sleep: (ms: number) => Promise<void>;
  toast: (message: string) => void;
  /** A quién toca llamar (lee los contactos de la pantalla). */
  peek: () => { position: number; round: RoundNumber } | { message: string };
  commit: (position: number, round: RoundNumber) => void;
  callContact: (position: number) => Promise<boolean>;
  /** La ronda fuera de su cuenta (opcional: sin esto, Alt+Enter fuera de una cuenta solo avisa). */
  remote?: RemoteRound;
  /** El piloto del avance automático: se aparta mientras esta función maneja la llamada y se vuelve a armar al marcar. */
  disarmAuto: () => void;
  /** `account`: la cuenta de la ronda (el piloto nunca llama al siguiente fuera de ella). */
  armAuto: (account: string) => void;
  /** El bloqueo de llamadas dobles no aplica: la ronda ya cortó la anterior. */
  resetCallLock: () => void;
  repaint: () => void;
  pauseMs: number;
}

export interface RoundNext {
  /** `reason`: viene del avance automático («Ocupado»…); con él siempre hay cuenta regresiva, aunque la llamada ya haya terminado. */
  next: (reason?: string) => Promise<void>;
  /** ¿Hay una cuenta regresiva en marcha? (Esc la cancela). */
  countdownActive: () => boolean;
  /** Cancela la cuenta regresiva: la ronda queda donde estaba; se sigue con Alt+Enter. */
  cancelCountdown: () => void;
}

export function createRoundNext(deps: RoundNextDeps): RoundNext {
  let busy = false;
  let countdown = false;
  let cancelled = false;
  let skip = false;

  const next = async (reason?: string): Promise<void> => {
    if (busy) {
      // Otro Alt+Enter durante la cuenta regresiva: se llama ya (antes se perdía en silencio)
      if (countdown && reason === undefined) skip = true;
      return;
    }
    deps.disarmAuto(); // lo que sigue lo maneja esta función (corta, cuenta y llama); el piloto se vuelve a armar al marcar
    const startedIn = deps.currentAccountId();
    const remoteAccount = startedIn ? null : (deps.remote?.account() ?? null);
    if (!startedIn && !remoteAccount) return deps.toast('Abrí una cuenta para llamar a sus contactos');
    if (deps.modalOpen()) return deps.toast('Cerrá el menú o diálogo abierto para llamar');
    /**
     * En una cuenta, la ronda es de esa cuenta: si abriste otra mientras cortaba o contaba, no se llama a nadie. Fuera de la
     * cuenta se llama a la de la ronda pase lo que pase en la pantalla (nunca a la que se abra).
     */
    const sameAccount = (): boolean => {
      if (!startedIn || deps.currentAccountId() === startedIn) return true;
      deps.toast('Cambiaste de cuenta: ronda detenida (Alt+Enter para seguir en esta)');
      return false;
    };
    busy = true;
    cancelled = false;
    skip = false;
    try {
      const wasCalling = deps.isCalling();
      if (wasCalling) {
        deps.toast('Cortando la llamada…');
        if (!(await deps.hangUpDirect()) && deps.isCalling()) await deps.hangUpUi();
        if (!(await deps.waitFor(() => (deps.isCalling() ? null : true), 3000))) return deps.toast('No se pudo cortar la llamada');
      }
      if (!sameAccount()) return;
      if (wasCalling || reason) {
        countdown = true;
        for (let left = Math.ceil(deps.pauseMs / 1000); left > 0 && !skip; left--) {
          deps.toast(`${reason ? `${reason}: llamo` : 'Llamo'} al siguiente en ${left} s… (Esc cancela, Alt+Enter llama ya)`);
          await deps.sleep(1000);
          if (cancelled) return deps.toast('Ronda en pausa: Alt+Enter para seguir');
        }
        countdown = false;
      }
      if (!sameAccount()) return;
      // Durante la cuenta pudo arrancar o entrar otra llamada, o abrirse un diálogo: en ese caso no se llama a nadie
      if (deps.isCalling()) return deps.toast('Hay una llamada en curso: ronda detenida');
      if (deps.modalOpen()) return deps.toast('Cerrá el menú o diálogo abierto para llamar');

      if (remoteAccount && deps.remote) {
        const pick = deps.remote.peek();
        if ('message' in pick) return deps.toast(pick.message);
        deps.toast(`Llamando a ${pick.name}…`);
        const result = await deps.remote.call(pick.accountId, pick.position - 1, pick.name);
        if (result !== true) return deps.toast(result);
        deps.remote.commit(pick.accountId, pick.position, pick.round);
        deps.armAuto(pick.accountId);
        return;
      }

      const pick = deps.peek();
      if ('message' in pick) return deps.toast(pick.message);
      deps.resetCallLock(); // la ronda decide a quién llamar (busy evita dos Alt+Enter a la vez)
      if (startedIn && (await deps.callContact(pick.position))) {
        deps.commit(pick.position, pick.round);
        deps.armAuto(startedIn); // desde acá mira la llamada para saber si hay que cortar y seguir solo
      }
    } finally {
      countdown = false;
      busy = false;
      deps.repaint();
    }
  };

  return {
    next,
    countdownActive: () => countdown,
    cancelCountdown: () => {
      cancelled = true;
    },
  };
}
