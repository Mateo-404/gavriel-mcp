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
import { ATTR as HTML_ATTR } from '../shared/html-attrs';
import {
  setRange,
  type RoundNumber,
  type RoundProgress,
  type RoundState,
  type RowStatus,
  type SavedRounds,
  createRoundStore,
  manualRound,
  parseSavedRounds,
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
  auto?: { mode: () => 'off' | 'test' | 'live'; toggle: () => void; armed?: () => boolean };
  /** Nombre de la cuenta (para el aviso «Volver»; se guarda al contar la primera llamada). */
  accountName?: (id: string) => string | undefined;
  /** Dónde se guarda la ronda para que una recarga no la pierda (por defecto sessionStorage: solo esta pestaña). */
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
}

const SAVE_KEY = 'gv-call-round';

function defaultStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

const ROUND_ATTR = HTML_ATTR.round;
/** Cuánto se espera a que el softphone confirme la llamada antes de dejar de pintarla «llamando». */
const CALLING_GRACE_MS = 6000;

/** Contacto tal como lo da la cuenta (sin tarjeta en la pantalla): para la ronda del celular. */
export interface RoundEntry {
  name: string;
  callable: boolean;
}

export interface CallRound {
  setEnabled: (on: boolean) => void;
  /** A quién toca llamar según estos contactos (los de la cuenta abierta), sin necesitar la lista de la pantalla. */
  peekList: (contacts: readonly RoundEntry[]) => { position: number; round: RoundNumber } | { message: string };
  /** Estado de cada contacto en la ronda de la cuenta abierta (el que se pinta: fuera, sin llamar, 1 o 2 veces o llamando). */
  statusList: (contacts: readonly RoundEntry[]) => (RowStatus | 'calling')[];
  /** Entra o sale de la ronda el contacto `index` (0…N-1) de la cuenta abierta. */
  toggleAt: (contacts: readonly RoundEntry[], index: number) => void;
  /** Dibuja tildes, colores y barra. `heading` es el título «Contactos de emergencia». */
  paint: (contacts: RoundContact[], heading: HTMLElement | null) => void;
  /** A quién toca llamar ahora (posición 1…N) o por qué no hay nadie. No cambia nada. */
  peek: (contacts: RoundContact[]) => { position: number; round: RoundNumber } | { message: string };
  /**
   * La llamada a `position` arrancó: cuenta una llamada y la pinta «llamando» (solo en esa cuenta). Sin `accountId`, la
   * cuenta abierta; con él, la de la ronda llamada desde otra pantalla.
   */
  commit: (position: number, round: RoundNumber, accountId?: string) => void;
  /** Cuenta de la ronda en marcha aunque no esté abierta (o null si no hay ninguna con llamadas). */
  roundAccount: () => string | null;
  /** A quién toca en la ronda en marcha, sin leer la pantalla (para llamar desde otra pantalla). */
  peekRemote: () => { accountId: string; position: number; round: RoundNumber; name: string } | { message: string };
  /**
   * Se llamó a mano (botón del contacto, menú, Alt+N) al contacto `position` llamado `name`: si es un contacto pendiente de
   * la ronda de esta cuenta cuenta como Alt+Enter. Si el nombre no coincide con la fila, no cuenta. Devuelve true si contó.
   */
  commitManual: (position: number, name: string) => boolean;
  /** Cuenta donde corre la ronda (la de la última llamada contada), mientras tenga llamadas y no se haya cerrado. */
  active: () => ActiveRound | null;
  /** «×» del aviso «Volver»: lo oculta hasta que volvés a la cuenta de la ronda (los conteos no se tocan). */
  dismiss: () => void;
  /** La intervención terminó: la ronda de la cuenta vuelve a cero (sin cuenta abierta, todas). */
  forget: (all?: boolean, accountId?: string | null) => void;
}

/** Ronda en curso para el botón «Volver»: cuenta, avance y si la última llamada contada sigue sonando o hablando. */
export interface ActiveRound extends RoundProgress {
  id: string;
  /** Nombre de la cuenta, si se conoció al contar la llamada. */
  name: string | null;
  label: string;
  /** La llamada que marcó la ronda (y no otra) todavía no terminó según la marca «llamando». */
  calling: boolean;
}

/** Texto y estado del botón «Automático / Manual». */
function paintAuto(button: HTMLButtonElement, mode: 'off' | 'test' | 'live', armed: boolean): void {
  const base = mode === 'live' ? 'Automático' : mode === 'test' ? 'Prueba' : 'Manual';
  const label = armed && mode !== 'off' ? `${base} · mirando` : base;
  if (button.textContent !== label) button.textContent = label;
  if (button.dataset.mode !== mode) button.dataset.mode = mode;
  button.toggleAttribute('data-armed', armed && mode !== 'off');
  const pressed = String(mode === 'live');
  if (button.getAttribute('aria-pressed') !== pressed) button.setAttribute('aria-pressed', pressed);
  const title =
    (armed && mode !== 'off' ? 'Mirando esta llamada: si no atienden, da ocupado o suena el tiempo elegido, corta y sigue. ' : '') +
    (mode === 'live'
      ? 'Automático: la ronda sigue sola (cuando cortás vos, o cuando no conecta, no hay timbrado o se cumple el tiempo). Tocá para pasar a manual.'
      : mode === 'test'
        ? 'Prueba: no actúa, solo anota qué haría. Tocá para pasar a automático.'
        : 'Manual: la ronda avanza con Alt+Enter. Tocá para que siga sola.');
  if (button.title !== title) button.title = title; // en cada pasada: solo se escribe si cambió
}

export function createCallRound({ isCalling, accountId, repaint, auto, accountName, storage = defaultStorage() }: CallRoundDeps): CallRound {
  const store = createRoundStore();
  let enabled = true;
  let bar: HTMLDivElement | undefined;
  let barText: HTMLSpanElement | undefined;
  let autoBtn: HTMLButtonElement | undefined;
  /** «Llamando ahora»: atado a la cuenta y al nombre, así nunca se pinta en otra cuenta que tenga un contacto en esa posición. */
  let calling: { accountId: string; index: number; name: string; at: number; seen: boolean } | null = null;
  /** Cuenta de la ronda en curso (para «Volver a la cuenta»). */
  let roundAccount: string | null = null;
  let roundName: string | null = null;
  /** «×»: oculto hasta que se vuelve a la cuenta de la ronda (al salir otra vez reaparece). */
  let hiddenUntilBack = false;

  // Una recarga de la página (o de la extensión) no pierde la ronda: se guarda en la pestaña y se recupera al arrancar
  const saved = parseSavedRounds((() => {
    try {
      return storage?.getItem(SAVE_KEY) ?? null;
    } catch {
      return null;
    }
  })());
  if (saved) {
    for (const [id, state] of saved.states) store.set(id, state);
    roundAccount = saved.account;
    roundName = saved.name;
  }
  const save = (): void => {
    try {
      if (!roundAccount && store.entries().every(([, s]) => !s.rows.some((r) => r.calls > 0))) storage?.removeItem(SAVE_KEY);
      else storage?.setItem(SAVE_KEY, JSON.stringify({ account: roundAccount, name: roundName, states: store.entries() } satisfies SavedRounds));
    } catch {
      /* sin guardar: la ronda sigue en memoria */
    }
  };
  const checks = new WeakMap<HTMLElement, HTMLInputElement>();
  const positions = new WeakMap<HTMLInputElement, number>(); // fila a la que pertenece cada tilde
  const decorated = new Set<HTMLElement>();
  /** Último contacto tocado (para Shift+clic) y si el clic venía con Shift. */
  let anchor: { id: string; index: number } | null = null;
  let shiftClick = false;

  const stateForList = (list: readonly RoundEntry[]): { id: string; state: RoundState } | null => {
    const id = accountId();
    if (!id) return null;
    const synced = syncRows(store.get(id), list);
    store.set(id, synced);
    return { id, state: synced };
  };
  const stateFor = (contacts: readonly RoundContact[]): { id: string; state: RoundState } | null =>
    stateForList(contacts.map((c) => ({ name: c.name, callable: !c.button.disabled })));
  const pickFrom = (current: { id: string; state: RoundState } | null): { position: number; round: RoundNumber } | { message: string } => {
    if (!current) return { message: 'Abrí una cuenta para usar la ronda' };
    if (current.state.rows.length === 0) return { message: 'Esta cuenta no tiene contactos para la ronda' };
    const next = pickNext(current.state);
    if (!next) {
      return { message: progress(current.state).total === 0 ? 'No hay contactos tildados en la ronda' : 'Ronda terminada · «Reiniciar ronda» para empezar de nuevo' };
    }
    return { position: next.index + 1, round: next.round };
  };

  const update = (id: string, fn: (s: RoundState) => RoundState): void => {
    store.set(id, fn(store.get(id)));
    save();
    repaint();
  };

  const ensureBar = (): HTMLDivElement => {
    if (bar) return bar;
    bar = document.createElement('div');
    bar.className = 'gv-round-bar';
    bar.setAttribute(HTML_ATTR.hint, '');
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
      card.removeAttribute(ROUND_ATTR);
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
      input.setAttribute(HTML_ATTR.hint, '');
      input.title = 'Incluir en la ronda de llamadas. Shift+clic: lo mismo para todos desde el último que tocaste';
      input.setAttribute('aria-label', 'Incluir en la ronda de llamadas');
      input.addEventListener('click', (event) => {
        event.stopPropagation(); // que no abra ni llame nada de la tarjeta
        shiftClick = event.shiftKey;
      });
      const tick = input;
      input.addEventListener('change', () => {
        const id = accountId();
        const at = positions.get(tick);
        if (!id || at === undefined) return;
        const from = shiftClick && anchor?.id === id ? anchor.index : null;
        shiftClick = false;
        anchor = { id, index: at };
        update(id, (s) => (from === null ? toggleRow(s, at) : setRange(s, from, at, tick.checked)));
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
        calling = null;
        clearAll();
      }
    },

    peekList(list) {
      return pickFrom(stateForList(list));
    },

    statusList(list) {
      const current = stateForList(list);
      if (!current) return list.map(() => 'none' as const);
      const callingHere = calling && calling.accountId === current.id ? calling : null;
      return current.state.rows.map((row, index) => (callingHere?.index === index && callingHere.name === row.name ? 'calling' : rowStatus(row)));
    },

    toggleAt(list, index) {
      const current = stateForList(list);
      if (current) update(current.id, (s) => toggleRow(s, index));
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
        if (contact.card.getAttribute(ROUND_ATTR) !== value) contact.card.setAttribute(ROUND_ATTR, value);
        const input = checkboxFor(contact.card, index);
        if (input.checked !== row.included) input.checked = row.included;
        input.disabled = !row.callable;
        // A la derecha, último en el grupo de botones de la tarjeta (1 · teléfono · WhatsApp), alineado con ellos
        const row0 = contact.card.firstElementChild;
        const actions = row0 instanceof HTMLElement ? [...row0.children].reverse().find((c) => c !== input && c instanceof HTMLElement && c.querySelector('button, a, svg')) : undefined;
        const host = actions instanceof HTMLElement ? actions : contact.card;
        if (input.parentElement !== host || host.lastElementChild !== input) host.append(input);
      });
      for (const card of [...decorated]) {
        if (seen.has(card)) continue;
        card.removeAttribute(ROUND_ATTR);
        checks.get(card)?.remove();
        decorated.delete(card);
      }

      const el = ensureBar();
      const label = progressLabel(progress(state));
      if (barText && barText.textContent !== label) barText.textContent = label;
      if (autoBtn && auto) paintAuto(autoBtn, auto.mode(), auto.armed?.() ?? false);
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

    roundAccount() {
      if (!enabled || !roundAccount) return null;
      return store.get(roundAccount).rows.some((row) => row.calls > 0) ? roundAccount : null;
    },

    peekRemote() {
      const id = api.roundAccount();
      if (!id) return { message: 'No hay una ronda en marcha: abrí una cuenta para empezar' };
      const state = store.get(id);
      const next = pickNext(state);
      if (!next) return { message: 'Ronda terminada · «Reiniciar ronda» en la cuenta para empezar de nuevo' };
      const row = state.rows[next.index];
      if (!row) return { message: 'No hay una ronda en marcha: abrí una cuenta para empezar' };
      return { accountId: id, position: next.index + 1, round: next.round, name: row.name };
    },

    commit(position, round, explicit) {
      const id = explicit ?? accountId();
      if (!id) return;
      const name = store.get(id).rows[position - 1]?.name ?? '';
      calling = { accountId: id, index: position - 1, name, at: Date.now(), seen: false };
      if (roundAccount !== id) roundName = null;
      roundAccount = id;
      roundName = accountName?.(id) ?? roundName;
      hiddenUntilBack = false;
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
      if (accountId() === roundAccount) hiddenUntilBack = false; // volviste: la próxima salida vuelve a mostrarlo
      if (hiddenUntilBack) return null;
      const state = store.get(roundAccount);
      if (!state.rows.some((row) => row.calls > 0)) return null;
      roundName ??= accountName?.(roundAccount) ?? null;
      const p = progress(state);
      return { ...p, id: roundAccount, name: roundName, label: progressLabel(p), calling: calling?.accountId === roundAccount };
    },

    dismiss() {
      hiddenUntilBack = true;
      repaint();
    },

    forget(all = false, id = accountId()) {
      if (all) store.clear();
      else if (id) store.clear(id);
      else return;
      if (all || id === roundAccount) {
        roundAccount = null;
        roundName = null;
      }
      if (all || calling?.accountId === id) calling = null;
      save();
      repaint();
    },
  };
  return api;
}
