/**
 * Cierre rápido de las cuentas seleccionadas en el panel de monitoreo (mundo aislado).
 *
 * Qué hace: con cuentas seleccionadas (Ctrl+clic o la casilla de las tarjetas) y Ctrl+Enter, abre una ventana con la lista, la categoría
 * (la «90» viene elegida, pero sirve cualquiera) y la resolución («.»); con otro Ctrl+Enter cierra todos los eventos pendientes de esas
 * cuentas, sin entrar a cada una. Es lo mismo que hace la página al cerrar una intervención a mano (ver shared/intervention-actions.ts).
 *
 * Rendimiento (medido en vivo): la lista completa de intervenciones de una cuenta pesa hasta 5 MB y tarda 3 s; la intervención abierta
 * (`/open`) pesa ~5 KB. Por eso: al abrir la ventana se revisan todas las cuentas a la vez (lecturas livianas, 5 en paralelo) y se leen
 * las categorías (con caché), y al confirmar solo quedan «En intervención» para todas juntas y, por cuenta, leer `/open` y cerrar
 * (3 cuentas en paralelo). La ventana muestra el estado de cada cuenta antes de confirmar.
 *
 * Estados: se puede cerrar una cuenta en cualquier estado (decisión del usuario, 3/12/2026): sin intervención (evento nuevo), en observación,
 * en espera o transferida pasan primero a «En intervención» (un solo pedido para todas); la que ya está en intervención se cierra directo.
 * La ventana muestra el estado de cada una antes de confirmar. Solo se deja sin tocar la que no se pudo revisar.
 *
 * Seguridad: nunca actúa sin la ventana; máximo 20 cuentas; el puente del mundo de la página (gavriel-actions.ts) solo ejecuta las cuatro
 * operaciones fijas y solo con el ajuste prendido; después del paso previo se comprueba que quedó la misma intervención en progreso;
 * corta al primer error.
 *
 * Cómo está armada la tarjeta de Gavriel (verificado en su código): `.monitoring-panel-event-card`, con la clase
 * `monitoring-panel-event-card-selected` cuando está seleccionada; su título (`.monitoring-panel-card-title`) lleva el nombre como
 * texto directo y el número de abonado en un `span.font-normal`. El id de la cuenta no está en el DOM: se saca del índice de
 * cuentas por número y nombre, y si no coincide exactamente no se toca esa cuenta (se rechaza todo el pedido).
 */
import {
  type Category,
  type Intervention,
  MAX_ACCOUNTS,
  accountOpenPath,
  categoriesPath,
  closePath,
  parseCategories,
  parseOpenState,
  pickCategoryByCode,
  transitionPath,
} from '../shared/intervention-actions';
import { norm } from '../shared/account-search';
import { GACT_REQUEST_EVENT, GACT_RESULT_EVENT } from '../shared/constants';
import { createRpcClient } from '../shared/page-rpc';

/** Cliente del puente de acciones (mundo de la página): devuelve el código y el cuerpo, o null si no contestó a tiempo. */
export function createActionCaller(timeoutMs = 20_000): ActionCall {
  const call = createRpcClient<{ status?: number; body?: unknown; error?: string }>({ request: GACT_REQUEST_EVENT, result: GACT_RESULT_EVENT }, timeoutMs);
  return async (request) => {
    const reply = await call(request);
    return reply ? { status: Number(reply.status ?? 0), body: reply.body, ...(reply.error ? { error: reply.error } : {}) } : null;
  };
}

export const CATEGORY_CODE = '90';
export const DEFAULT_RESOLUTION = '.';
const CARD_SELECTED = '.monitoring-panel-event-card-selected';
/** Lecturas en paralelo al revisar las cuentas, y cuentas que se cierran a la vez (el servidor limita los pedidos: 429). */
const INSPECT_PARALLEL = 5;
const CLOSE_PARALLEL = 3;
/** Pasado este tiempo desde que se revisaron las cuentas, se vuelven a revisar antes de escribir. */
const STALE_MS = 30_000;
/** Las categorías cambian casi nunca: se reutilizan este tiempo entre aperturas de la ventana. */
const CATEGORIES_TTL_MS = 10 * 60_000;

export interface SelectedAccount {
  id: string;
  number: string;
  name: string;
}

export interface Selection {
  accounts: SelectedAccount[];
  /** Por qué no se puede actuar (cuenta que no está en el índice, nombre que no coincide, demasiadas…). */
  problems: string[];
}

/** Respuesta del puente: código HTTP (0 = no se pudo pedir) y cuerpo si lo hubo. */
export type ActionReply = { status: number; body?: unknown; error?: string } | null;
export type ActionCall = (request: Record<string, unknown>) => Promise<ActionReply>;

const clean = (text: string | null | undefined): string => (text ?? '').replace(/\s+/g, ' ').trim();

/** Lee las tarjetas seleccionadas y las empareja con el índice. Cualquier duda va a `problems`. */
export function readSelection(byNumber: (number: string) => { id: string; number: string; name: string } | null, doc: Document = document): Selection {
  const accounts: SelectedAccount[] = [];
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const card of doc.querySelectorAll(CARD_SELECTED)) {
    const title = card.querySelector('.monitoring-panel-card-title');
    const name = clean([...(title?.childNodes ?? [])].filter((n) => n.nodeType === 3).map((n) => n.textContent).join(' '));
    const number = clean(title?.querySelector('span.font-normal')?.textContent);
    if (!title || !name || !number) {
      problems.push('Una tarjeta seleccionada no tiene nombre o número legible');
      continue;
    }
    const found = byNumber(number);
    if (!found) {
      problems.push(`#${number} ${name}: no está en el índice de cuentas (¿está prendido y completo?)`);
      continue;
    }
    const a = norm(clean(found.name));
    const b = norm(name);
    if (a !== b) {
      problems.push(`#${number}: el nombre de la tarjeta («${name}») no coincide con el del índice («${found.name}»)`);
      continue;
    }
    if (seen.has(found.id)) continue; // la misma cuenta en dos tarjetas: se cierra una sola vez
    seen.add(found.id);
    accounts.push({ id: found.id, number: found.number, name: found.name });
  }
  if (accounts.length + problems.length > MAX_ACCOUNTS) problems.push(`Hay más de ${MAX_ACCOUNTS} cuentas seleccionadas: soltá algunas y probá de nuevo`);
  return { accounts, problems };
}

const ok = (reply: ActionReply): reply is NonNullable<ActionReply> => !!reply && reply.status >= 200 && reply.status < 300;
export const errorText = (reply: ActionReply): string => {
  if (!reply) return 'no hubo respuesta de la página';
  const body = reply.body as { message?: unknown } | undefined;
  const message = typeof body?.message === 'string' ? ` — ${body.message.slice(0, 120)}` : '';
  return reply.status === 0 ? (reply.error === 'sin-sesion' ? 'sin sesión de Gavriel (recargá la página)' : 'error de red') : `HTTP ${reply.status}${message}`;
};

/** Corre `fn` sobre cada elemento con a lo sumo `limit` a la vez; con `stop()` verdadero no arranca los que faltan. El orden del resultado es el de la entrada. */
export async function runPool<T, R>(items: readonly T[], limit: number, fn: (item: T, index: number) => Promise<R>, stop: () => boolean = () => false): Promise<(R | undefined)[]> {
  const out: (R | undefined)[] = Array.from({ length: items.length }, () => undefined);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length && !stop()) {
      const i = next++;
      out[i] = await fn(items[i]!, i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

// ---------- Revisión de las cuentas (solo lecturas) ----------

/**
 * Cómo está la cuenta antes de cerrar. Todas se pueden cerrar menos `error` (no se pudo revisar). `activa` ya está «En intervención» (se
 * cierra directo, sin el paso previo); `nueva`, `observacion` y `otra` (en espera, transferida…) pasan primero a «En intervención».
 */
export type AccountKind = 'nueva' | 'observacion' | 'activa' | 'otra' | 'error';

export const isClosable = (s: { kind: AccountKind }): boolean => s.kind !== 'error';

/**
 * Pasa la intervención abierta de la cuenta a «En observación» (sin cerrarla). Solo si ya está «En intervención»: lee su
 * intervención, comprueba que sea la misma y hace un único PATCH. Devuelve true o el motivo para el aviso.
 */
export async function observeAccount(call: ActionCall, account: SelectedAccount, comment?: string): Promise<true | string> {
  const [status] = await inspectAccounts(call, [account]);
  if (!status || status.kind === 'error') return status?.detail ?? 'No se pudo revisar la cuenta';
  if (status.kind === 'observacion') return 'La cuenta ya está en observación';
  if (status.kind !== 'activa' || !status.openId) return 'Tomá la cuenta primero: solo se pasa a observación una intervención en curso';
  const reply = await call({ method: 'PATCH', path: closePath(status.openId), body: comment?.trim() ? { currentStatus: 'observation', observationComment: comment.trim() } : { currentStatus: 'observation' } });
  return ok(reply) ? true : `No se pudo pasar a observación (${errorText(reply)})`;
}

export interface AccountStatus {
  account: SelectedAccount;
  kind: AccountKind;
  /** Eventos pendientes, si Gavriel lo informa. */
  pending: number | null;
  /** Id de la intervención abierta que había al revisar (para comprobar que después es la misma). */
  openId: string | null;
  /** Explicación corta para mostrar. */
  detail: string;
}

const kindOf = (open: Intervention | null): AccountKind => (open === null ? 'nueva' : open.currentStatus === 'observation' ? 'observacion' : open.currentStatus === 'in_progress' ? 'activa' : 'otra');
const STATUS_NAMES: Record<string, string> = { waiting: 'En espera', transferred: 'Transferida', observation: 'En observación', in_progress: 'En intervención' };

/** Lee la intervención abierta de cada cuenta (≈5 KB cada una, en paralelo). Cualquier respuesta rara deja la cuenta como `error`. */
export async function inspectAccounts(call: ActionCall, accounts: readonly SelectedAccount[], onEach: (index: number, status: AccountStatus) => void = () => {}): Promise<AccountStatus[]> {
  const out = await runPool(accounts, INSPECT_PARALLEL, async (account, index) => {
    const reply = await call({ method: 'GET', path: accountOpenPath(account.id) });
    let status: AccountStatus;
    if (!ok(reply)) {
      status = { account, kind: 'error', pending: null, openId: null, detail: `No se pudo revisar (${errorText(reply)})` };
    } else {
      const state = parseOpenState(reply.body);
      status = !state
        ? { account, kind: 'error', pending: null, openId: null, detail: 'Gavriel contestó algo que no se entiende: no se toca' }
        : { account, kind: kindOf(state.open), pending: state.pending, openId: state.open?.id ?? null, detail: state.open ? (STATUS_NAMES[state.open.currentStatus] ?? state.open.currentStatus) : '' };
    }
    onEach(index, status);
    return status;
  });
  return out.map((s, i) => s ?? { account: accounts[i]!, kind: 'error' as const, pending: null, openId: null, detail: 'No se revisó' });
}

// ---------- Cierre ----------

export interface StepResult {
  account: SelectedAccount;
  outcome: 'cerrada' | 'omitida' | 'fallo' | 'no-intentada';
  detail: string;
}

export interface CloseReport {
  results: StepResult[];
  /** Las cuentas pasaron a «En intervención» (si algo falla después, quedan así: hay que cerrarlas a mano). */
  transitioned: boolean;
  /** Corte general antes de empezar (no se tocó nada) o mensaje de Gavriel. */
  message?: string;
}

const skipDetail = (s: AccountStatus): string => s.detail || 'No se pudo revisar: no se tocó';

/**
 * Cierra las cuentas ya revisadas: 1) «En intervención» para las que se pueden tomar (todas juntas), 2) por cada una, en paralelo de a
 * pocas, lee su intervención (`/open`, liviana), comprueba que quedó en progreso y es la misma que se vio, y 3) la cierra con la
 * categoría y la resolución. Corta en el primer error: lo que no se alcanzó queda `no-intentada`.
 */
export async function closeAccounts(
  call: ActionCall,
  statuses: readonly AccountStatus[],
  category: Category,
  resolution: string,
  onUpdate: (index: number, result: StepResult | { account: SelectedAccount; outcome: 'trabajando'; detail: string }) => void = () => {},
): Promise<CloseReport> {
  const results: StepResult[] = statuses.map((s) =>
    isClosable(s)
      ? { account: s.account, outcome: 'no-intentada', detail: 'No se intentó' }
      : { account: s.account, outcome: 'omitida', detail: skipDetail(s) },
  );
  const todo = statuses.map((s, index) => ({ s, index })).filter((t) => isClosable(t.s));
  if (todo.length === 0) return { results, transitioned: false, message: 'No se pudo revisar ninguna de las cuentas: no se tocó nada.' };

  // Las que ya están «En intervención» se cierran directo; el resto pasa primero (todas juntas, en un solo pedido)
  const toTransition = todo.filter((t) => t.s.kind !== 'activa');
  let message: string | undefined;
  if (toTransition.length > 0) {
    const start = await call({ method: 'POST', path: transitionPath(), body: { accountIds: toTransition.map((t) => t.s.account.id), targetStatus: 'in_progress' } });
    if (!ok(start)) return { results, transitioned: false, message: `No se pudo pasar las cuentas a «En intervención» (${errorText(start)}). No se cerró nada.` };
    message = typeof (start.body as { message?: unknown } | undefined)?.message === 'string' ? String((start.body as { message: string }).message) : undefined;
  }

  let stopped = false;
  const set = (index: number, result: StepResult): void => {
    results[index] = result;
    onUpdate(index, result);
  };
  await runPool(
    todo,
    CLOSE_PARALLEL,
    async ({ s, index }) => {
      const account = s.account;
      onUpdate(index, { account, outcome: 'trabajando', detail: 'Cerrando…' });
      let open: Intervention | null;
      if (s.kind === 'activa' && s.openId) {
        open = { id: s.openId, closedAt: null, currentStatus: 'in_progress' }; // ya estaba en progreso: se cierra directo, sin otra lectura
      } else {
        const reply = await call({ method: 'GET', path: accountOpenPath(account.id) });
        if (!ok(reply)) {
          stopped = true;
          return set(index, { account, outcome: 'fallo', detail: `No pude leer su intervención (${errorText(reply)}). Quedó «En intervención»` });
        }
        open = parseOpenState(reply.body)?.open ?? null;
      }
      // Tiene que ser una intervención abierta y en progreso, y la misma que se vio al revisar (si ya había una)
      if (!open || open.closedAt !== null || open.currentStatus !== 'in_progress' || (s.openId !== null && open.id !== s.openId)) {
        return set(index, { account, outcome: 'omitida', detail: 'No quedó en intervención como se esperaba: no se tocó (cerrala a mano)' });
      }
      const closed = await call({ method: 'PATCH', path: closePath(open.id), body: { currentStatus: 'closed', categoryId: category.id, resolution } });
      if (!ok(closed)) {
        stopped = true;
        return set(index, { account, outcome: 'fallo', detail: `No se pudo cerrar (${errorText(closed)}). Quedó «En intervención»` });
      }
      set(index, { account, outcome: 'cerrada', detail: 'Cerrada' });
    },
    () => stopped,
  );
  return { results, transitioned: toTransition.length > 0, ...(message ? { message } : {}) };
}

// ---------- Categorías ----------

/** Todas las categorías de Gavriel (lectura) y la «90» sugerida si es única. */
export async function loadCategories(call: ActionCall, code = CATEGORY_CODE): Promise<{ categories: Category[]; preferred: Category | null } | { error: string }> {
  const reply = await call({ method: 'GET', path: categoriesPath() });
  if (!ok(reply)) return { error: `No pude leer las categorías (${errorText(reply)})` };
  const categories = parseCategories(reply.body);
  if (categories.length === 0) return { error: 'Gavriel no devolvió categorías' };
  return { categories, preferred: pickCategoryByCode(categories, code) };
}

/** Busca la categoría por código con una lectura (no cambia nada). */
export async function loadCategory(call: ActionCall, code = CATEGORY_CODE): Promise<{ category: Category } | { error: string }> {
  const found = await loadCategories(call, code);
  if ('error' in found) return found;
  return found.preferred ? { category: found.preferred } : { error: `No encontré una única categoría que empiece con «${code}»` };
}

/** «22.Falsa Alerta - …» → { code: '22', label: 'Falsa Alerta - …' }; sin número delante queda todo como etiqueta. */
export function splitCategory(name: string): { code: string; label: string } {
  const m = /^\s*(\d{1,3})\s*(?:[.\-–:)]\s*)?(.*)$/.exec(name);
  return m && m[2] ? { code: m[1]!, label: m[2].trim() } : { code: '', label: name.trim() };
}

// ---------- La ventana de confirmación ----------

export interface CloseSelectedDeps {
  call: ActionCall;
  byNumber: (number: string) => { id: string; number: string; name: string } | null;
  toast: (message: string) => void;
  /** Aprieta «Limpiar» del panel (suelta la selección) cuando todo salió bien. */
  clearSelection?: () => void;
  doc?: Document;
  now?: () => number;
}

export interface CloseSelected {
  setEnabled: (on: boolean) => void;
  /** Hay tarjetas seleccionadas en el panel. */
  hasSelection: () => boolean;
  /** La ventana está abierta (el resto de los atajos se hacen a un lado). */
  isOpen: () => boolean;
  /** Abre la ventana con la selección actual. */
  open: () => Promise<void>;
  /** Ctrl+Enter / Esc dentro de la ventana; devuelve true si consumió la tecla. */
  onKey: (event: KeyboardEvent) => boolean;
}

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

export function createCloseSelected({ call, byNumber, toast, clearSelection, doc = document, now }: CloseSelectedDeps): CloseSelected {
  let enabled = false;
  let box: HTMLElement | null = null;
  let phase: 'cargando' | 'listo' | 'cerrando' | 'terminado' = 'cargando';
  let confirmRun: (() => void) | null = null;
  /** Teclado del selector de categoría de la ventana abierta, y cierre de su lista (null sin ventana o sin lista abierta). */
  let keys: ((event: KeyboardEvent) => boolean) | null = null;
  let closeMenuFn: (() => boolean) | null = null;
  let categoriesCache: { at: number; value: { categories: Category[]; preferred: Category | null } } | null = null;
  const clock = (): number => (now ? now() : Date.now());

  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] => {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };

  const close = (): void => {
    box?.remove();
    box = null;
    confirmRun = null;
    keys = null;
    closeMenuFn = null;
  };

  const getCategories = async (): Promise<{ categories: Category[]; preferred: Category | null } | { error: string }> => {
    if (categoriesCache && clock() - categoriesCache.at < CATEGORIES_TTL_MS) return categoriesCache.value;
    const found = await loadCategories(call);
    if (!('error' in found)) categoriesCache = { at: clock(), value: found };
    return found;
  };

  const open = async (): Promise<void> => {
    if (!enabled || box) return;
    const selection = readSelection(byNumber, doc);
    if (selection.problems.length > 0 || selection.accounts.length === 0) {
      return toast(selection.problems[0] ?? 'No hay cuentas seleccionadas');
    }
    const accounts = selection.accounts;
    phase = 'cargando';
    box = el('div', 'gv-closesel');
    const local = box;
    const card = el('div', 'gv-closesel-card');
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-modal', 'true');
    card.setAttribute('aria-labelledby', 'gv-closesel-title');
    const title = el('h2', 'gv-closesel-title', `Cerrar ${plural(accounts.length, 'cuenta', 'cuentas')}`);
    title.id = 'gv-closesel-title';

    // Una fila por cuenta, con su estado real (se completa con las lecturas livianas de /open)
    const list = el('ul', 'gv-closesel-list');
    const rows = accounts.map((a) => {
      const row = el('li', 'gv-cs-row');
      row.dataset.state = 'revisando';
      const name = el('span', 'gv-cs-name', `#${a.number} · ${a.name}`);
      const chip = el('span', 'gv-cs-chip', 'Revisando…');
      row.append(name, chip);
      list.append(row);
      return { row, chip };
    });
    const paint = (index: number, state: string, text: string): void => {
      const r = rows[index];
      if (!r) return;
      r.row.dataset.state = state;
      r.chip.textContent = text;
    };

    // Mismos textos, ids y forma que el diálogo «Cerrar Intervención» de Gavriel (label «Categoría *» → #category, «Resolución *» → #resolution)
    const categoryLabel = el('label', 'gv-closesel-category', 'Categoría *');
    categoryLabel.htmlFor = 'category';
    /** El valor real vive en un <select> oculto (lo leen el cierre y los tests); lo que se ve es el botón con su lista. */
    const picker = el('select', 'gv-closesel-picker');
    picker.hidden = true;
    const trigger = el('button', 'gv-closesel-trigger');
    trigger.type = 'button';
    trigger.id = 'category';
    trigger.disabled = true;
    trigger.setAttribute('role', 'combobox');
    trigger.setAttribute('aria-haspopup', 'listbox');
    trigger.setAttribute('aria-expanded', 'false');
    const triggerText = el('span', 'gv-closesel-trigger-text', 'Cargando categorías…');
    trigger.append(triggerText, el('span', 'gv-closesel-chevron', '⌄'));
    const field = el('div', 'gv-closesel-field');
    field.append(trigger, picker);

    const resolutionBlock = el('div', 'gv-closesel-block');
    const resolutionLabel = el('label', 'gv-closesel-category', 'Resolución *');
    resolutionLabel.htmlFor = 'resolution';
    const resolution = el('textarea', 'gv-closesel-resolution');
    resolution.id = 'resolution';
    resolution.value = DEFAULT_RESOLUTION;
    resolution.placeholder = 'Describa la resolución de la intervención...';
    resolution.rows = 2;
    resolutionBlock.append(resolutionLabel, resolution);

    const status = el('p', 'gv-closesel-status');
    status.setAttribute('aria-live', 'polite');
    const footer = el('div', 'gv-closesel-footer');
    const hints = el('span', 'gv-closesel-hints');
    const k1 = el('kbd', undefined, 'Ctrl+Enter');
    const k2 = el('kbd', undefined, 'Esc');
    hints.append(k1, ' cierra · ', k2, ' cancela');
    const cancel = el('button', 'gv-closesel-cancel', 'Cancelar');
    cancel.type = 'button';
    const go = el('button', 'gv-closesel-go', 'Cerrar');
    go.type = 'button';
    go.disabled = true;
    const buttons = el('span', 'gv-closesel-buttons');
    buttons.append(cancel, go);
    footer.append(hints, buttons);
    card.append(title, list, categoryLabel, field, resolutionBlock, status, footer);
    local.append(card);
    doc.body.append(local);
    // Un clic fuera de la tarjeta cancela (como el fondo de los diálogos de Gavriel), salvo mientras cierra
    local.addEventListener('mousedown', (e) => {
      if (e.target === local && phase !== 'cerrando') close();
    });

    cancel.addEventListener('click', () => (phase === 'cerrando' ? undefined : close()));
    let categories: Category[] = [];
    let statuses: AccountStatus[] = [];
    let inspectedAt = 0;

    const eligible = (): number => statuses.filter(isClosable).length;
    const describe = (s: AccountStatus, index: number): void => {
      if (s.kind === 'nueva') paint(index, 'ok', s.pending ? `Nuevo · ${plural(s.pending, 'evento', 'eventos')}` : 'Nuevo');
      else if (s.kind === 'observacion') paint(index, 'ok', s.pending ? `En observación · ${plural(s.pending, 'evento', 'eventos')}` : 'En observación');
      else if (s.kind === 'activa') paint(index, 'ok', s.pending ? `En intervención · ${plural(s.pending, 'evento', 'eventos')}` : 'En intervención');
      else if (s.kind === 'otra') paint(index, 'ok', s.pending ? `${s.detail} · ${plural(s.pending, 'evento', 'eventos')}` : s.detail);
      else paint(index, 'error', 'No se pudo revisar');
    };
    const refreshGo = (): void => {
      if (phase !== 'listo') return;
      const n = eligible();
      go.disabled = n === 0;
      go.textContent = n === 0 ? 'Nada para cerrar' : n === accounts.length ? 'Cerrar' : `Cerrar ${n} de ${accounts.length}`;
    };

    const finish = (report: CloseReport): void => {
      phase = 'terminado';
      const closed = report.results.filter((r) => r.outcome === 'cerrada').length;
      const skipped = report.results.filter((r) => r.outcome === 'omitida').length;
      const failed = report.results.some((r) => r.outcome === 'fallo' || r.outcome === 'no-intentada');
      if (closed > 0 && !failed) {
        // Todo lo que se podía cerrar salió bien: la ventana se va sola y el aviso cuenta el resultado
        clearSelection?.();
        close();
        toast(skipped ? `Cerradas ${plural(closed, 'cuenta', 'cuentas')} · ${plural(skipped, 'omitida', 'omitidas')}` : `Cerradas ${plural(closed, 'cuenta', 'cuentas')}`);
        return;
      }
      // Algo falló o no se pudo cerrar nada: la ventana queda con el detalle por cuenta
      status.textContent = [report.message, ...report.results.filter((r) => r.outcome !== 'cerrada').map((r) => `#${r.account.number}: ${r.detail}`)].filter(Boolean).join('\n');
      status.dataset.tone = 'error';
      go.disabled = false;
      go.textContent = 'Listo';
      cancel.disabled = true;
      toast(closed > 0 ? `Cerradas ${closed} de ${report.results.length}: revisá la ventana` : 'No se cerró ninguna cuenta: revisá la ventana');
    };

    confirmRun = (): void => {
      if (phase === 'terminado') return close();
      if (phase !== 'listo' || box !== local) return;
      const category = categories.find((c) => c.id === picker.value);
      if (!category) {
        status.textContent = 'Elegí una categoría.';
        status.dataset.tone = 'error';
        return;
      }
      const text = resolution.value.trim();
      if (!text) {
        status.textContent = 'Escribí una resolución.';
        status.dataset.tone = 'error';
        return;
      }
      if (eligible() === 0) {
        status.textContent = 'No se pudo revisar ninguna de las cuentas.';
        status.dataset.tone = 'error';
        return;
      }
      phase = 'cerrando';
      go.disabled = true;
      cancel.disabled = true;
      resolution.disabled = true;
      picker.disabled = true;
      trigger.disabled = true;
      status.textContent = '';
      status.dataset.tone = '';
      go.textContent = 'Cerrando…';
      void (async () => {
        // Lo que se vio al abrir puede haber cambiado (otro operador tomó la cuenta): si pasó un rato se revisa de nuevo antes de escribir
        if (clock() - inspectedAt > STALE_MS) {
          statuses = await inspectAccounts(call, accounts, (i, s) => describe(s, i));
          inspectedAt = clock();
        }
        const report = await closeAccounts(call, statuses, category, text, (index, r) => {
          if (r.outcome === 'trabajando') paint(index, 'work', 'Cerrando…');
          else if (r.outcome === 'cerrada') paint(index, 'done', 'Cerrada');
          else if (r.outcome === 'fallo') paint(index, 'error', 'Falló');
          else paint(index, 'skip', 'Omitida');
        });
        if (box === local) finish(report);
        else if (report.results.some((r) => r.outcome === 'cerrada')) toast(`Cerradas ${plural(report.results.filter((r) => r.outcome === 'cerrada').length, 'cuenta', 'cuentas')}`);
      })();
    };
    go.addEventListener('click', () => confirmRun?.());

    // Lecturas (no cambian nada): estado de cada cuenta y categorías, a la vez
    const [inspected, found] = await Promise.all([inspectAccounts(call, accounts, (i, s) => describe(s, i)), getCategories()]);
    if (box !== local) return; // se cerró mientras tanto
    statuses = inspected;
    inspectedAt = clock();
    if ('error' in found) {
      triggerText.textContent = found.error;
      phase = 'terminado';
      go.disabled = false;
      go.textContent = 'Cerrar ventana';
      cancel.disabled = true;
      return;
    }
    categories = found.categories;
    const none = el('option', undefined, '');
    none.value = '';
    picker.append(none);
    for (const c of categories) {
      const option = el('option', undefined, c.name);
      option.value = c.id;
      picker.append(option);
    }

    // Lista propia con el aspecto del selector de Gavriel; el valor elegido queda en el <select> oculto
    let menu: HTMLElement | null = null;
    let typed = '';
    let typedAt = 0;
    const PLACEHOLDER = 'Seleccionar categoría';
    const fill = (target: HTMLElement, name: string): void => {
      const { code, label } = splitCategory(name);
      target.replaceChildren();
      if (code) target.append(el('span', 'gv-cs-code', code));
      target.append(el('span', 'gv-cs-label', label));
    };
    const show = (): void => {
      const current = categories.find((c) => c.id === picker.value);
      if (current) fill(triggerText, current.name);
      else triggerText.textContent = PLACEHOLDER;
      trigger.dataset.empty = current ? 'false' : 'true';
    };
    const choose = (index: number): void => {
      const c = categories[index];
      if (!c) return;
      picker.value = c.id;
      show();
      if (menu) {
        for (const [i, node] of [...menu.children].entries()) {
          node.setAttribute('aria-selected', String(i === index));
          (node as HTMLElement).dataset.active = String(i === index);
        }
        (menu.children[index] as HTMLElement | undefined)?.scrollIntoView?.({ block: 'nearest' });
      }
    };
    const closeMenu = (): boolean => {
      if (!menu) return false;
      menu.remove();
      menu = null;
      trigger.setAttribute('aria-expanded', 'false');
      return true;
    };
    const openMenu = (): void => {
      if (menu || phase !== 'listo') return;
      menu = el('div', 'gv-closesel-menu');
      menu.setAttribute('role', 'listbox');
      categories.forEach((c, i) => {
        const item = el('div', 'gv-closesel-opt');
        fill(item, c.name);
        item.setAttribute('role', 'option');
        item.dataset.value = c.id;
        item.addEventListener('mousedown', (e) => e.preventDefault()); // no le saca el foco al botón
        item.addEventListener('click', () => {
          choose(i);
          closeMenu();
        });
        menu!.append(item);
      });
      field.append(menu);
      trigger.setAttribute('aria-expanded', 'true');
      choose(Math.max(0, categories.findIndex((c) => c.id === picker.value)));
    };
    trigger.addEventListener('click', () => (menu ? closeMenu() : openMenu()));
    card.addEventListener('mousedown', (e) => {
      if (menu && !field.contains(e.target as Node)) closeMenu();
    });
    /** Teclado del selector (Esc y Ctrl+Enter los resuelve onKey antes): escribir «22» elige la categoría que empieza con 22. */
    keys = (event: KeyboardEvent): boolean => {
      if (event.target === resolution || phase !== 'listo') return false;
      const k = event.key;
      if (k.length !== 1 || k === ' ') {
        // lo escrito hace más de 0,8 s (o interrumpido por otra tecla) ya no cuenta para la búsqueda
        if (k !== ' ' || clock() - typedAt > 800) typed = '';
      }
      const at = categories.findIndex((c) => c.id === picker.value);
      if (k === 'ArrowDown' || k === 'ArrowUp') {
        choose(Math.min(categories.length - 1, Math.max(0, (at < 0 ? (k === 'ArrowDown' ? -1 : categories.length) : at) + (k === 'ArrowDown' ? 1 : -1))));
        return true;
      }
      if (k === 'Home' || k === 'End') {
        choose(k === 'Home' ? 0 : categories.length - 1);
        return true;
      }
      if (k === 'Enter' || (k === ' ' && !typed)) {
        if (menu) closeMenu();
        else if (k === ' ') openMenu();
        else return false;
        return true;
      }
      if (k === 'Tab') {
        closeMenu();
        return false;
      }
      if (k.length === 1 && !event.ctrlKey && !event.altKey && !event.metaKey) {
        const t = clock();
        typed = t - typedAt > 800 ? k : typed + k;
        typedAt = t;
        let hit = categories.findIndex((c) => norm(c.name).startsWith(norm(typed)));
        if (hit < 0 && typed.length > 1) {
          typed = k;
          hit = categories.findIndex((c) => norm(c.name).startsWith(norm(k)));
        }
        if (hit >= 0) choose(hit);
        return true;
      }
      return false;
    };
    closeMenuFn = closeMenu;

    picker.value = found.preferred?.id ?? '';
    show();
    trigger.disabled = false;
    phase = 'listo';
    refreshGo();
    // El foco queda en la categoría: escribir «22» la elige, flechas la cambian, Tab pasa a la resolución, Ctrl+Enter cierra
    trigger.focus();
  };

  return {
    setEnabled(on) {
      enabled = on;
      if (!on && phase !== 'cerrando') close();
    },
    hasSelection: () => enabled && doc.querySelector(CARD_SELECTED) !== null,
    isOpen: () => box !== null,
    open,
    onKey(event) {
      if (!box) return false;
      if (event.key === 'Escape') {
        if (closeMenuFn?.()) {
          // con la lista abierta, Esc solo la cierra
          event.preventDefault();
          event.stopPropagation();
          return true;
        }
        if (phase !== 'cerrando') close();
        event.preventDefault();
        event.stopPropagation();
        return true;
      }
      if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) confirmRun?.();
        return true;
      }
      // Ventana modal: el resto de las teclas (números, letras, Tab) son de la categoría y del texto, no de los atajos del panel
      // (un número no puede marcar un contacto). Sobre el texto de la resolución no se cancela el evento: se escribe normal.
      if (event.ctrlKey || event.altKey) return false; // Ctrl+Espacio (música) y compañía siguen funcionando
      // Tab va y viene entre categoría y resolución (los botones siguen a un clic, o con Ctrl+Enter / Esc)
      if (event.key === 'Tab' && !event.metaKey) {
        const field = box.querySelector<HTMLTextAreaElement>('.gv-closesel-resolution');
        const trigger = box.querySelector<HTMLButtonElement>('.gv-closesel-trigger');
        const target = box.ownerDocument.activeElement === field ? trigger : field;
        if (field && trigger && !trigger.disabled) {
          closeMenuFn?.();
          event.preventDefault();
          event.stopPropagation();
          target?.focus();
          return true;
        }
      }
      if (keys?.(event)) event.preventDefault();
      event.stopPropagation();
      return true;
    },
  };
}
