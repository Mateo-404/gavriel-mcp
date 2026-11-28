/**
 * Cierre rápido de las cuentas seleccionadas en el panel de monitoreo (mundo aislado).
 *
 * Qué hace: con cuentas seleccionadas (Ctrl+clic en las tarjetas) y Ctrl+Enter, abre una ventana con la lista, la categoría «90» y
 * la resolución «.»; con otro Ctrl+Enter cierra todos los eventos pendientes de esas cuentas, sin entrar a cada una. Es lo mismo
 * que hace la página al cerrar una intervención a mano (ver shared/intervention-actions.ts): primero «En intervención» para todas,
 * y después, cuenta por cuenta, cerrar su intervención con categoría y resolución. Corta en el primer error.
 *
 * Cómo está armada la tarjeta de Gavriel (verificado en su código): `.monitoring-panel-event-card`, con la clase
 * `monitoring-panel-event-card-selected` cuando está seleccionada; su título (`.monitoring-panel-card-title`) lleva el nombre como
 * texto directo y el número de abonado en un `span.font-normal`. El id de la cuenta no está en el DOM: se saca del índice de
 * cuentas por número y nombre, y si no coincide exactamente no se toca esa cuenta (se rechaza todo el pedido).
 *
 * Seguridad: nunca actúa sin la ventana de confirmación; máximo 20 cuentas; el puente del mundo de la página (gavriel-actions.ts)
 * solo ejecuta las cuatro operaciones fijas y solo con el ajuste prendido.
 */
import {
  type Category,
  MAX_ACCOUNTS,
  accountInterventionsPath,
  categoriesPath,
  closePath,
  parseCategories,
  parseInterventions,
  pickCategoryByCode,
  pickOpenIntervention,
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
/** Margen para el reloj de esta computadora contra el de Gavriel: una intervención creada hasta 5 minutos antes de empezar cuenta como de esta acción. */
export const FRESH_MS = 5 * 60_000;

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

const ok = (reply: ActionReply): reply is NonNullable<ActionReply> => !!reply && reply.status >= 200 && reply.status < 300;
const errorText = (reply: ActionReply): string => {
  if (!reply) return 'no hubo respuesta de la página';
  const body = reply.body as { message?: unknown } | undefined;
  const message = typeof body?.message === 'string' ? ` — ${body.message.slice(0, 120)}` : '';
  return reply.status === 0 ? (reply.error === 'sin-sesion' ? 'sin sesión de Gavriel (recargá la página)' : 'error de red') : `HTTP ${reply.status}${message}`;
};

/** Busca la categoría por código con una lectura (no cambia nada). */
export async function loadCategory(call: ActionCall, code = CATEGORY_CODE): Promise<{ category: Category } | { error: string }> {
  const reply = await call({ method: 'GET', path: categoriesPath() });
  if (!ok(reply)) return { error: `No pude leer las categorías (${errorText(reply)})` };
  const category = pickCategoryByCode(parseCategories(reply.body), code);
  return category ? { category } : { error: `No encontré una única categoría que empiece con «${code}»` };
}

/** Lee todas las categorías de Gavriel (no cambia nada) y marca la «90» como sugerida si es única. */
export async function loadCategories(call: ActionCall, code = CATEGORY_CODE): Promise<{ categories: Category[]; preferred: Category | null } | { error: string }> {
  const reply = await call({ method: 'GET', path: categoriesPath() });
  if (!ok(reply)) return { error: `No pude leer las categorías (${errorText(reply)})` };
  const categories = parseCategories(reply.body);
  if (categories.length === 0) return { error: 'Gavriel no devolvió categorías' };
  return { categories, preferred: pickCategoryByCode(categories, code) };
}

/**
 * Cierra las cuentas: 1) «En intervención» para todas, 2) por cada una busca su única intervención abierta y 3) la cierra con la
 * categoría y la resolución. Corta en el primer error; lo que no se alcanzó queda «no-intentada».
 */
export async function closeAccounts(
  call: ActionCall,
  accounts: readonly SelectedAccount[],
  category: Category,
  resolution: string,
  onProgress: (done: number, total: number) => void = () => {},
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now: () => number = Date.now,
): Promise<CloseReport> {
  const startedAt = now();
  const results: StepResult[] = accounts.map((account) => ({ account, outcome: 'no-intentada', detail: 'No se intentó' }));
  const start = await call({ method: 'POST', path: transitionPath(), body: { accountIds: accounts.map((a) => a.id), targetStatus: 'in_progress' } });
  if (!ok(start)) return { results, transitioned: false, message: `No se pudo pasar las cuentas a «En intervención» (${errorText(start)}). No se cerró nada.` };
  const message = typeof (start.body as { message?: unknown } | undefined)?.message === 'string' ? String((start.body as { message: string }).message) : undefined;

  // Solo se cierra la intervención que creó esta acción: si la cuenta ya tenía una abierta de antes (tuya o de otro operador) no se toca
  const since = startedAt - FRESH_MS;
  let stopped = false;
  for (let i = 0; i < accounts.length; i++) {
    const account = accounts[i]!;
    if (stopped) break;
    onProgress(i, accounts.length);
    const list = await call({ method: 'GET', path: accountInterventionsPath(account.id) });
    if (!ok(list)) {
      results[i] = { account, outcome: 'fallo', detail: `No pude leer sus intervenciones (${errorText(list)})` };
      stopped = true;
      break;
    }
    const open = pickOpenIntervention(parseInterventions(list.body));
    if (!open) {
      // Sin una única intervención abierta no se adivina: esa cuenta queda como estaba y se sigue con las demás
      results[i] = { account, outcome: 'omitida', detail: 'No tiene una única intervención abierta: no se tocó' };
      continue;
    }
    const createdAt = Date.parse(open.createdAt);
    if (!Number.isFinite(createdAt) || createdAt < since) {
      results[i] = { account, outcome: 'omitida', detail: 'Ya estaba en intervención desde antes: no se tocó (cerrala a mano)' };
      continue;
    }
    const closed = await call({ method: 'PATCH', path: closePath(open.id), body: { currentStatus: 'closed', categoryId: category.id, resolution } });
    if (!ok(closed)) {
      results[i] = { account, outcome: 'fallo', detail: `No se pudo cerrar (${errorText(closed)}). Quedó «En intervención»` };
      stopped = true;
      break;
    }
    results[i] = { account, outcome: 'cerrada', detail: 'Cerrada' };
    await sleep(120);
  }
  onProgress(accounts.length, accounts.length);
  return { results, transitioned: true, ...(message ? { message } : {}) };
}

// ---------- La ventana de confirmación ----------

export interface CloseSelectedDeps {
  call: ActionCall;
  byNumber: (number: string) => { id: string; number: string; name: string } | null;
  toast: (message: string) => void;
  /** Aprieta «Limpiar» del panel (suelta la selección) cuando todo salió bien. */
  clearSelection?: () => void;
  doc?: Document;
  sleep?: (ms: number) => Promise<void>;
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

export function createCloseSelected({ call, byNumber, toast, clearSelection, doc = document, sleep, now }: CloseSelectedDeps): CloseSelected {
  let enabled = false;
  let box: HTMLElement | null = null;
  let phase: 'cargando' | 'listo' | 'cerrando' | 'terminado' = 'cargando';
  let confirmRun: (() => void) | null = null;
  /** Teclado del selector de categoría de la ventana abierta, y cierre de su lista (null sin ventana o sin lista abierta). */
  let keys: ((event: KeyboardEvent) => boolean) | null = null;
  let closeMenuFn: (() => boolean) | null = null;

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

  const open = async (): Promise<void> => {
    if (!enabled || box) return;
    const selection = readSelection(byNumber, doc);
    if (selection.problems.length > 0 || selection.accounts.length === 0) {
      return toast(selection.problems[0] ?? 'No hay cuentas seleccionadas');
    }
    phase = 'cargando';
    box = el('div', 'gv-closesel');
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    const card = el('div', 'gv-closesel-card');
    const title = el('h2', 'gv-closesel-title', `Cerrar ${selection.accounts.length} cuenta${selection.accounts.length === 1 ? '' : 's'}`);
    const list = el('ul', 'gv-closesel-list');
    for (const a of selection.accounts) list.append(el('li', undefined, `#${a.number} · ${a.name}`));
    // Mismos textos, ids y forma que el diálogo «Cerrar Intervención» de Gavriel (label «Categoría *» → #category, «Resolución *» → #resolution)
    const categoryLine = el('label', 'gv-closesel-category', 'Categoría *');
    categoryLine.htmlFor = 'category';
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
    const resolutionLabel = el('div', 'gv-closesel-label');
    const resolutionTitle = el('label', 'gv-closesel-category', 'Resolución *');
    resolutionTitle.htmlFor = 'resolution';
    const resolution = el('textarea', 'gv-closesel-resolution');
    resolution.id = 'resolution';
    resolution.value = DEFAULT_RESOLUTION;
    resolution.placeholder = 'Describa la resolución de la intervención...';
    resolution.rows = 4;
    resolutionLabel.append(resolutionTitle, resolution);
    const note = el('p', 'gv-closesel-note', 'Se cierran todos los eventos pendientes de estas cuentas, como al cerrar la intervención a mano. Si una cuenta falla se corta ahí y las siguientes no se tocan.');
    const status = el('p', 'gv-closesel-status');
    status.setAttribute('aria-live', 'polite');
    const footer = el('div', 'gv-closesel-footer');
    const cancel = el('button', 'gv-closesel-cancel', 'Cancelar (Esc)');
    cancel.type = 'button';
    const go = el('button', 'gv-closesel-go', `Cerrar (Ctrl+Enter)`);
    go.type = 'button';
    go.disabled = true;
    footer.append(cancel, go);
    card.append(title, list, categoryLine, field, resolutionLabel, note, status, footer);
    box.append(card);
    doc.body.append(box);

    const local = box;
    cancel.addEventListener('click', () => (phase === 'cerrando' ? undefined : close()));
    let categories: Category[] = [];
    confirmRun = (): void => {
      if (phase === 'terminado') return close();
      if (phase !== 'listo' || box !== local) return;
      const category = categories.find((c) => c.id === picker.value);
      if (!category) {
        status.textContent = 'Elegí una categoría.';
        return;
      }
      const text = resolution.value.trim();
      if (!text) {
        status.textContent = 'Escribí una resolución.';
        return;
      }
      phase = 'cerrando';
      go.disabled = true;
      cancel.disabled = true;
      resolution.disabled = true;
      picker.disabled = true;
      trigger.disabled = true;
      status.textContent = 'Cerrando…';
      void closeAccounts(call, selection.accounts, category, text, (done, total) => (status.textContent = `Cerrando ${Math.min(done + 1, total)} de ${total}…`), sleep, now).then((report) => {
        phase = 'terminado';
        const lines = report.results.map((r) => `${r.outcome === 'cerrada' ? '✔' : r.outcome === 'omitida' ? '–' : r.outcome === 'fallo' ? '✘' : '·'} #${r.account.number} ${r.detail}`);
        const closed = report.results.filter((r) => r.outcome === 'cerrada').length;
        const allClosed = closed === report.results.length;
        status.textContent = `${report.message ? `${report.message}\n` : ''}${closed} de ${report.results.length} cerradas.\n${lines.join('\n')}`;
        status.style.whiteSpace = 'pre-line';
        go.disabled = false;
        go.textContent = 'Listo (Ctrl+Enter)';
        cancel.disabled = true;
        if (allClosed) {
          // Todo salió bien: sin pantalla de «Listo», se cierra sola y el aviso lo cuenta. Si algo falló, la ventana queda con el detalle.
          clearSelection?.();
          close();
        }
        toast(allClosed ? `Cerradas ${closed} cuentas` : `Cerradas ${closed} de ${report.results.length}: revisá la ventana`);
      });
    };
    go.addEventListener('click', () => confirmRun?.());

    // Lectura (no cambia nada): la categoría tiene que estar antes de poder confirmar
    const found = await loadCategories(call);
    if (box !== local) return; // se cerró mientras tanto
    if ('error' in found) {
      categoryLine.textContent = found.error;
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
    const show = (): void => {
      const current = categories.find((c) => c.id === picker.value);
      triggerText.textContent = current ? current.name : PLACEHOLDER;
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
        const item = el('div', 'gv-closesel-opt', c.name);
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
    local.addEventListener('mousedown', (e) => {
      if (menu && !field.contains(e.target as Node)) closeMenu();
    });
    /** Teclado del selector (Esc y Ctrl+Enter los resuelve onKey antes): escribir «22» elige la categoría que empieza con 22. */
    keys = (event: KeyboardEvent): boolean => {
      if (event.target === resolution || phase !== 'listo') return false;
      const k = event.key;
      if (k.length !== 1 || k === ' ') {
        // lo escrito hace más de 0,8 s (o interrumpido por otra tecla) ya no cuenta para la búsqueda
        if (k !== ' ' || (now ? now() : Date.now()) - typedAt > 800) typed = '';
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
        const t = now ? now() : Date.now();
        typed = t - typedAt > 800 ? k : typed + k;
        typedAt = t;
        const prefix = norm(typed);
        let hit = categories.findIndex((c) => norm(c.name).startsWith(prefix));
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
    go.disabled = false;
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
      if (keys?.(event)) event.preventDefault();
      event.stopPropagation();
      return true;
    },
  };
}
