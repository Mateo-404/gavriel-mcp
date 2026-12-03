/**
 * Ronda de llamadas a los contactos de emergencia (DOM). La lógica está en shared/call-round.ts.
 *
 *  - Cada tarjeta de contacto muestra un tilde («entra en la ronda») y su color: verde llamando ahora,
 *    amarillo una llamada, rojo dos, atenuada si está destildada.
 *  - Sobre la lista hay una barra con la ronda actual («Ronda 1 de 2 · 3/8 llamados») y «Reiniciar ronda».
 *  - Alt+Enter (ver shortcuts.ts) pide `peek` (a quién toca) y, si la llamada arrancó, `commit`.
 * Se dibuja desde el observador compartido del DOM: solo toca lo que cambió y marca todo con
 * `data-gv-hint` para que ese observador ignore lo propio.
 */
import {
  type RoundNumber,
  type RoundProgress,
  type RoundState,
  createRoundStore,
  manualRound,
  markCalled,
  pickNext,
  progress,
  progressLabel,
  resetRound,
  rowStatus,
  syncRows,
  toggleRow,
} from '../shared/call-round';

export interface RoundContact {
  name: string;
  button: HTMLButtonElement;
  card: HTMLElement;
}

export interface CallRoundDeps {
  isCalling: () => boolean;
  accountId: () => string | null;
  /** Para volver a dibujar enseguida (tilde, reinicio). */
  repaint: () => void;
  /** Botón «Automático / Manual» de la barra (ver auto-round.ts): modo actual y cómo cambiarlo. Sin esto, no se dibuja. */
  auto?: { mode: () => 'off' | 'test' | 'live'; toggle: () => void };
}

const ATTR = 'data-gv-round';
/** Cuánto se espera a que el softphone confirme la llamada antes de dejar de pintarla «llamando». */
const CALLING_GRACE_MS = 6000;

export interface CallRound {
  setEnabled: (on: boolean) => void;
  /** Dibuja tildes, colores y barra. `heading` es el título «Contactos de emergencia». */
  paint: (contacts: RoundContact[], heading: HTMLElement | null) => void;
  /** A quién toca llamar ahora (posición 1…N) o por qué no hay nadie. No cambia nada. */
  peek: (contacts: RoundContact[]) => { position: number; round: RoundNumber } | { message: string };
  /** La llamada a `position` arrancó: cuenta una llamada y la pinta «llamando» (solo en esta cuenta). */
  commit: (position: number, round: RoundNumber) => void;
  /**
   * Se llamó a mano (botón del contacto, menú, Alt+N) al contacto `position` llamado `name`: si es un contacto pendiente de
   * la ronda de esta cuenta cuenta como Alt+Enter. Si el nombre no coincide con la fila, no cuenta. Devuelve true si contó.
   */
  commitManual: (position: number, name: string) => boolean;
  /** Cuenta donde corre la ronda (la de la última llamada contada), mientras tenga llamadas y no se haya cerrado. */
  active: () => ActiveRound | null;
  /** «×» del botón «Volver a la cuenta»: deja de recordarla (los conteos no se tocan). */
  dismiss: () => void;
  /** La intervención terminó: la ronda de la cuenta vuelve a cero (sin cuenta abierta, todas). */
  forget: (all?: boolean, accountId?: string | null) => void;
}

/** Ronda en curso para el botón «Volver»: cuenta, avance y si la última llamada contada sigue sonando o hablando. */
export interface ActiveRound extends RoundProgress {
  id: string;
  label: string;
  /** La llamada que marcó la ronda (y no otra) todavía no terminó según la marca «llamando». */
  calling: boolean;
}

/** Texto y estado del botón «Automático / Manual». */
function paintAuto(button: HTMLButtonElement, mode: 'off' | 'test' | 'live'): void {
  const label = mode === 'live' ? 'Automático' : mode === 'test' ? 'Prueba' : 'Manual';
  if (button.textContent !== label) button.textContent = label;
  button.dataset.mode = mode;
  button.setAttribute('aria-pressed', String(mode === 'live'));
  button.title =
    mode === 'live'
      ? 'Automático: la ronda sigue sola (cuando cortás vos, o cuando no conecta, no hay timbrado o se cumple el tiempo). Tocá para pasar a manual.'
      : mode === 'test'
        ? 'Prueba: no actúa, solo anota qué haría. Tocá para pasar a automático.'
        : 'Manual: la ronda avanza con Alt+Enter. Tocá para que siga sola.';
}

export function createCallRound({ isCalling, accountId, repaint, auto }: CallRoundDeps): CallRound {
  const store = createRoundStore();
  let enabled = true;
  let bar: HTMLDivElement | undefined;
  let barText: HTMLSpanElement | undefined;
  let autoBtn: HTMLButtonElement | undefined;
  /** «Llamando ahora»: atado a la cuenta y al nombre, así nunca se pinta en otra cuenta que tenga un contacto en esa posición. */
  let calling: { accountId: string; index: number; name: string; at: number; seen: boolean } | null = null;
  /** Cuenta de la ronda en curso (para «Volver a la cuenta»). */
  let roundAccount: string | null = null;
  const checks = new WeakMap<HTMLElement, HTMLInputElement>();
  const positions = new WeakMap<HTMLInputElement, number>(); // fila a la que pertenece cada tilde
  const decorated = new Set<HTMLElement>();

  const stateFor = (contacts: readonly RoundContact[]): { id: string; state: RoundState } | null => {
    const id = accountId();
    if (!id) return null;
    const synced = syncRows(
      store.get(id),
      contacts.map((c) => ({ name: c.name, callable: !c.button.disabled })),
    );
    store.set(id, synced);
    return { id, state: synced };
  };

  const update = (id: string, fn: (s: RoundState) => RoundState): void => {
    store.set(id, fn(store.get(id)));
    repaint();
  };

  const ensureBar = (): HTMLDivElement => {
    if (bar) return bar;
    bar = document.createElement('div');
    bar.className = 'gv-round-bar';
    bar.setAttribute('data-gv-hint', '');
    barText = document.createElement('span');
    barText.className = 'gv-round-text';
    const keys = document.createElement('span');
    keys.className = 'gv-round-keys';
    keys.textContent = 'Alt+Enter: siguiente';
    const reset = document.createElement('button');
    reset.type = 'button';
    reset.className = 'gv-round-reset';
    reset.textContent = 'Reiniciar ronda';
    reset.addEventListener('click', () => {
      const id = accountId();
      if (!id) return;
      if (calling?.accountId === id) calling = null;
      update(id, resetRound);
    });
    bar.append(barText, keys);
    if (auto) {
      autoBtn = document.createElement('button');
      autoBtn.type = 'button';
      autoBtn.className = 'gv-round-auto';
      autoBtn.addEventListener('click', () => auto.toggle());
      bar.append(autoBtn);
    }
    bar.append(reset);
    return bar;
  };

  const clearAll = (): void => {
    bar?.remove();
    for (const card of decorated) {
      card.removeAttribute(ATTR);
      checks.get(card)?.remove();
    }
    decorated.clear();
  };

  const checkboxFor = (card: HTMLElement, index: number): HTMLInputElement => {
    let input = checks.get(card);
    if (!input) {
      input = document.createElement('input');
      input.type = 'checkbox';
      input.className = 'gv-round-check';
      input.setAttribute('data-gv-hint', '');
      input.title = 'Incluir en la ronda de llamadas';
      input.setAttribute('aria-label', 'Incluir en la ronda de llamadas');
      input.addEventListener('click', (event) => event.stopPropagation());
      const tick = input;
      input.addEventListener('change', () => {
        const id = accountId();
        const at = positions.get(tick);
        if (id && at !== undefined) update(id, (s) => toggleRow(s, at));
      });
      checks.set(card, input);
    }
    positions.set(input, index); // la lista puede reordenarse: siempre vale la fila actual
    return input;
  };

  const api: CallRound = {
    setEnabled(on) {
      enabled = on;
      if (!on) {
        roundAccount = null;
        calling = null;
        clearAll();
      }
    },

    paint(contacts, heading) {
      if (!enabled || contacts.length === 0 || !heading) return clearAll();
      const current = stateFor(contacts);
      if (!current) return clearAll();
      const { state } = current;

      // «llamando ahora»: desde que se pidió la llamada hasta que el softphone la termina
      if (calling) {
        const active = isCalling();
        if (active) calling.seen = true;
        if (calling.seen ? !active : Date.now() - calling.at > CALLING_GRACE_MS) calling = null;
      }

      const seen = new Set<HTMLElement>();
      const callingHere = calling && calling.accountId === current.id ? calling : null;
      contacts.forEach((contact, index) => {
        const row = state.rows[index]!;
        const status = callingHere?.index === index && callingHere.name === row.name ? 'calling' : rowStatus(row);
        seen.add(contact.card);
        decorated.add(contact.card);
        const value = status === 'none' ? '' : status;
        if (contact.card.getAttribute(ATTR) !== value) contact.card.setAttribute(ATTR, value);
        const input = checkboxFor(contact.card, index);
        if (input.checked !== row.included) input.checked = row.included;
        input.disabled = !row.callable;
        if (!input.isConnected || input.parentElement !== contact.card) contact.card.append(input);
      });
      for (const card of [...decorated]) {
        if (seen.has(card)) continue;
        card.removeAttribute(ATTR);
        checks.get(card)?.remove();
        decorated.delete(card);
      }

      const el = ensureBar();
      const label = progressLabel(progress(state));
      if (barText && barText.textContent !== label) barText.textContent = label;
      if (autoBtn && auto) paintAuto(autoBtn, auto.mode());
      if (!el.isConnected || el.previousElementSibling !== heading) heading.after(el);
    },

    peek(contacts) {
      const current = stateFor(contacts);
      if (!current) return { message: 'Abrí una cuenta para usar la ronda' };
      if (current.state.rows.length === 0) return { message: 'Abrí la pestaña Contactos para iniciar la ronda' };
      const next = pickNext(current.state);
      if (!next) {
        return { message: progress(current.state).total === 0 ? 'No hay contactos tildados en la ronda' : 'Ronda terminada · «Reiniciar ronda» para empezar de nuevo' };
      }
      return { position: next.index + 1, round: next.round };
    },

    commit(position, round) {
      const id = accountId();
      if (!id) return;
      const name = store.get(id).rows[position - 1]?.name ?? '';
      calling = { accountId: id, index: position - 1, name, at: Date.now(), seen: false };
      roundAccount = id;
      update(id, (s) => markCalled(s, position - 1, round));
    },

    commitManual(position, name) {
      const id = accountId();
      if (!enabled || !id) return false;
      const state = store.get(id);
      if (state.rows[position - 1]?.name !== name) return false;
      const round = manualRound(state, position - 1);
      if (!round) return false;
      api.commit(position, round);
      return true;
    },

    active() {
      if (!roundAccount) return null;
      const state = store.get(roundAccount);
      if (!state.rows.some((row) => row.calls > 0)) return null;
      const p = progress(state);
      return { ...p, id: roundAccount, label: progressLabel(p), calling: calling?.accountId === roundAccount };
    },

    dismiss() {
      roundAccount = null;
      repaint();
    },

    forget(all = false, id = accountId()) {
      if (all) store.clear();
      else if (id) store.clear(id);
      else return;
      if (all || id === roundAccount) roundAccount = null;
      if (all || calling?.accountId === id) calling = null;
      repaint();
    },
  };
  return api;
}
