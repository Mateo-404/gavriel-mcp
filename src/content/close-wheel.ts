/**
 * Rueda de cierre con plantillas (mundo aislado). En la pantalla de una cuenta, «.» abre una rueda con las plantillas; su número (o un
 * clic) cierra la intervención de esa cuenta al instante, sin ventana de confirmación (decisión del usuario, 6/12/2026), y vuelve al
 * panel sin recargar. Las plantillas y su formato están en shared/close-templates.ts.
 *
 * Usa exactamente las operaciones de siempre del cierre rápido (close-selected.ts: leer la intervención abierta, pasar a «En
 * intervención» si hace falta y PATCH a «closed» con categoría y resolución), por el mismo puente validado (shared/intervention-actions.ts):
 * no hay ninguna escritura nueva. La categoría se busca por código y, si no hay exactamente una, no se cierra nada.
 */
import { type Category, pickCategoryByCode } from '../shared/intervention-actions';
import { CATEGORY_SHORT, CLOSE_TEMPLATES, type CloseTemplate, buildResolution, keyOf, templateByKey, templateByNumber } from '../shared/close-templates';
import { type AccountStatus, type ActionCall, closeAccounts, inspectAccounts, loadCategories } from './close-selected';

const CATEGORIES_TTL_MS = 10 * 60_000;
/** La intervención abierta se lee al abrir la rueda; si elegís dentro de este tiempo, se usa esa lectura (sino se vuelve a leer). */
const INSPECT_FRESH_MS = 15_000;
const PANEL_URL = '/monitoring-panel';
const HELP = `1–${keyOf(CLOSE_TEMPLATES[CLOSE_TEMPLATES.length - 1]!)} o letra · Esc`;

export interface CloseWheelDeps {
  call: ActionCall;
  /** Cuenta que se está viendo (null fuera de una cuenta). */
  accountId: () => string | null;
  accountName?: (id: string) => string | undefined;
  /** Nombre del último contacto llamado, al instante (null si todavía no se sabe). */
  knownName: () => string | null;
  /** Respaldo lento: lo busca en la pantalla. */
  findName: () => Promise<string | null>;
  toast: (message: string) => void;
  /** Cierre logrado: mascota, ronda, etc. */
  onClosed: (accountId: string) => void;
  navigate: (url: string) => void;
  doc?: Document;
  now?: () => number;
}

/** Cuenta elegida desde el panel (deslizar una tarjeta en el celular): la rueda no depende de la pantalla ni del último contacto. */
export interface WheelTarget {
  id: string;
  name: string;
}

export interface CloseWheel {
  open: (target?: WheelTarget) => void;
  close: () => void;
  isOpen: () => boolean;
  /** true si la tecla es de la rueda (ya consumida). */
  onKey: (event: KeyboardEvent) => boolean;
  setEnabled: (on: boolean) => void;
}

const el = <K extends keyof HTMLElementTagNameMap>(doc: Document, tag: K, className: string, text?: string): HTMLElementTagNameMap[K] => {
  const node = doc.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

export function createCloseWheel(deps: CloseWheelDeps): CloseWheel {
  const doc = deps.doc ?? document;
  const now = deps.now ?? Date.now;
  let enabled = true;
  let root: HTMLElement | null = null;
  let hubName: HTMLElement | null = null;
  let busy = false;
  /** Cuenta donde se abrió la rueda: si la pantalla pasó a otra, no se cierra nada (el nombre y la lectura son de esta). */
  let wheelId: string | null = null;
  /** Abierta desde una tarjeta del panel: no se compara con la cuenta en pantalla y al cerrar no se navega. */
  let fromPanel: WheelTarget | null = null;
  let name: string | null = null;
  let searching: Promise<void> | null = null;
  let categories: { at: number; list: Category[] } | null = null;
  const slices = new Map<number, HTMLButtonElement>();
  /** Lectura anticipada de la intervención abierta (al abrir la rueda): al elegir solo falta escribir. */
  let early: { id: string; at: number; statuses: Promise<AccountStatus[] | null> } | null = null;
  const nameOf = (id: string): string | undefined => (fromPanel?.id === id ? fromPanel.name : deps.accountName?.(id));
  const accountOf = (id: string) => ({ id, number: '', name: nameOf(id) ?? '' });

  const paintName = (): void => {
    if (hubName) hubName.textContent = name ?? (searching ? 'buscando contacto…' : 'sin contacto');
    for (const t of CLOSE_TEMPLATES) {
      slices.get(t.n)?.classList.toggle('is-wait', t.withName && name === null);
    }
  };

  const loadList = async (): Promise<Category[] | string> => {
    if (categories && now() - categories.at < CATEGORIES_TTL_MS) return categories.list;
    const found = await loadCategories(deps.call);
    if ('error' in found) return found.error;
    categories = { at: now(), list: found.categories };
    return found.categories;
  };

  let returnFocus: HTMLElement | null = null;
  const close = (): void => {
    root?.remove();
    // El foco vuelve a donde estaba (lector de pantalla y teclado)
    if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
    returnFocus = null;
    root = null;
    hubName = null;
    slices.clear();
    searching = null;
  };

  async function choose(template: CloseTemplate): Promise<void> {
    if (busy || !root) return;
    const id = wheelId;
    const panel = fromPanel;
    const here = (): boolean => !!id && (panel ? panel.id === id : deps.accountId() === id);
    if (!here()) return close(); // cambió la pantalla con la rueda abierta: nada que cerrar acá
    busy = true; // antes de cualquier espera: dos teclas seguidas nunca cierran dos veces
    try {
      if (template.withName && name === null && searching) await searching; // el respaldo está leyendo la pantalla
      if (!root) return; // se cerró mientras esperaba
      if (!here()) return close();
      const resolution = buildResolution(template, name);
      if (resolution === null) {
        deps.toast(template.withName && name === null ? 'No encontré a quién llamaste: llamá a un contacto o usá otra plantilla' : 'La resolución es demasiado larga');
        return;
      }
      root.classList.add('is-busy');
      slices.get(template.n)?.classList.add('is-chosen');
      const list = await loadList();
      if (typeof list === 'string') return void deps.toast(list);
      const category = pickCategoryByCode(list, template.code);
      if (!category) return void deps.toast(`No encontré una única categoría «${template.code}» en Gavriel: no se cerró nada`);
      const fresh = early && early.id === id && now() - early.at < INSPECT_FRESH_MS ? await early.statuses : null;
      early = null; // una lectura sirve para un solo intento: si falla, el próximo vuelve a leer
      const statuses = fresh ?? (await inspectAccounts(deps.call, [accountOf(id!)]));
      if (!here()) return close(); // última comprobación antes de escribir
      const report = await closeAccounts(deps.call, statuses, category, resolution);
      const result = report.results[0];
      if (!result || result.outcome !== 'cerrada') {
        return void deps.toast(report.message ?? (result ? `No se cerró: ${result.detail}` : 'No se cerró'));
      }
      close();
      deps.onClosed(id!);
      deps.toast(`Cerrada · ${category.name.slice(0, 40)}`);
      if (!panel) {
        try {
          if (matchMedia('(max-width: 640px)').matches) sessionStorage.setItem('gv-mobile-tab', '0'); // celular: a Nuevo, lo que sigue
        } catch {
          /* sin almacenamiento */
        }
        deps.navigate(PANEL_URL); // desde el panel ya estás en el panel
      }
    } catch (error) {
      deps.toast(`No se pudo cerrar (${error instanceof Error ? error.message : 'error'})`);
    } finally {
      busy = false;
      root?.classList.remove('is-busy');
      slices.get(template.n)?.classList.remove('is-chosen');
    }
  }

  function build(id: string): HTMLElement {
    const wheel = el(doc, 'div', 'gv-wheel');
    wheel.setAttribute('role', 'dialog');
    wheel.setAttribute('aria-modal', 'true'); // TalkBack no recorre lo de atrás
    wheel.setAttribute('aria-label', 'Cierre rápido con plantillas');
    wheel.addEventListener('click', (event) => {
      if (event.target === wheel && !busy) close();
    });
    const ring = el(doc, 'div', 'gv-wheel-ring');
    const hub = el(doc, 'div', 'gv-wheel-hub');
    const account = el(doc, 'div', 'gv-wheel-account', nameOf(id) ?? 'Cuenta');
    hubName = el(doc, 'div', 'gv-wheel-name');
    // Al apuntar una porción (mouse o Tab) el centro muestra el texto exacto que se va a guardar; si no, la ayuda
    const help = el(doc, 'div', 'gv-wheel-help', HELP);
    const showText = (t: CloseTemplate | null): void => {
      help.textContent = t ? (buildResolution(t, name ?? '…') ?? t.text) : HELP;
      help.classList.toggle('is-preview', t !== null);
    };
    hub.append(el(doc, 'div', 'gv-wheel-kicker', 'Cerrar con'), account, hubName, help);
    ring.append(hub);
    CLOSE_TEMPLATES.forEach((t, i) => {
      const slice = el(doc, 'button', 'gv-wheel-slice');
      slice.type = 'button';
      // En elipse (más ancha que alta): con 10 porciones de 190 px, en círculo se tocaban las de arriba y abajo
      const angle = (i * 2 * Math.PI) / CLOSE_TEMPLATES.length;
      slice.style.setProperty('--x', `${Math.round(Math.sin(angle) * 340)}px`);
      slice.style.setProperty('--y', `${Math.round(-Math.cos(angle) * 272)}px`);
      slice.style.setProperty('--c', t.color);
      slice.append(el(doc, 'span', 'gv-wheel-n', keyOf(t)), el(doc, 'span', 'gv-wheel-label', t.label), el(doc, 'span', 'gv-wheel-cat', `${t.code} · ${CATEGORY_SHORT[t.code]}`));
      if (t.key) slice.append(el(doc, 'kbd', 'gv-wheel-key', t.key.toUpperCase()));
      for (const on of ['mouseenter', 'focus'] as const) slice.addEventListener(on, () => showText(t));
      for (const off of ['mouseleave', 'blur'] as const) slice.addEventListener(off, () => showText(null));
      slice.addEventListener('click', () => void choose(t));
      slices.set(t.n, slice);
      ring.append(slice);
    });
    wheel.append(ring);
    return wheel;
  }

  return {
    open(target) {
      if (!enabled || root) return;
      const id = target?.id ?? deps.accountId();
      if (!id) return;
      wheelId = id;
      fromPanel = target ?? null;
      // Desde el panel no hubo llamada en esa pantalla: las plantillas con nombre quedan en espera (avisan si se eligen)
      name = target ? null : deps.knownName();
      const mine = build(id);
      root = mine;
      returnFocus = doc.activeElement instanceof HTMLElement ? doc.activeElement : null;
      doc.body.append(mine);
      // Foco inicial en el diálogo (no en una porción: eso mostraría su texto como si se la hubiera apuntado)
      mine.tabIndex = -1;
      mine.focus({ preventScroll: true });
      // El nombre del último contacto: al instante si la página ya lo recibió; si no, se lee de la pantalla en segundo plano
      if (name === null && !target) {
        searching = deps
          .findName()
          .then((found) => {
            if (root === mine) name = found;
          })
          .catch(() => {})
          .finally(() => {
            if (root === mine) {
              searching = null;
              paintName();
            }
          });
      }
      paintName();
      void loadList(); // las categorías ya listas cuando elijas
      early = { id, at: now(), statuses: inspectAccounts(deps.call, [accountOf(id)]).catch(() => null) };
    },
    close,
    isOpen: () => root !== null,
    onKey(event) {
      if (!root) return false;
      if (!fromPanel && wheelId !== deps.accountId() && !busy) {
        close(); // la pantalla cambió con la rueda abierta: se suelta el teclado
        return false;
      }
      if (event.ctrlKey || event.metaKey || event.altKey) return false; // Ctrl+Espacio (música), Alt+… siguen como siempre
      const consume = (): void => {
        event.preventDefault();
        event.stopPropagation();
      };
      if (event.key === 'Escape' || event.key === '.' || event.code === 'Period' || (event.code === 'NumpadDecimal' && event.key === ',')) {
        consume();
        if (!busy) close();
        return true;
      }
      consume(); // con la rueda abierta ninguna otra tecla llega a los atajos (ni a marcar)
      const digit = /^(?:Digit|Numpad)([0-9])$/.exec(event.code)?.[1] ?? (/^[0-9]$/.test(event.key) ? event.key : '');
      // El número, o la letra de su atajo de Text Blaze (e, w, b, r, s)
      const template = digit ? templateByNumber(Number(digit)) : event.key.length === 1 ? templateByKey(event.key) : null;
      if (template) void choose(template);
      return true;
    },
    setEnabled(on) {
      enabled = on;
      if (!on) close();
    },
  };
}
