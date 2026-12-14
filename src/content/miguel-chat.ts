/**
 * «Mensajería» en el menú lateral de Gavriel (issue #42): mensajes y bitácora de Miguel, nativos, por la API de Miguel con
 * la clave personal del operador (lo que se escribe queda a su nombre). Contratos copiados de `mensajes.js` de Miguel.
 *
 * - El ítem del menú es un enlace con las mismas clases e icono (PrimeIcons) que los de Gavriel; se marca `active` (el lila
 *   de Gavriel) solo con el panel abierto. Ctrl+clic o clic del medio abre Miguel en otra pestaña.
 * - Mensajes: canales y personas con no leídos, filtro, mensajes agrupados por día y autor como en Miguel, Enter manda
 *   (Shift+Enter baja de línea). Los mensajes ajenos a la vista se marcan vistos (`{ids}`, como la web de Miguel).
 * - Mi bitácora: la hoja abierta del operador (o la del día con la plantilla), con autoguardado a los 2 s y Ctrl+S. Va con
 *   `base` para no pisar lo guardado desde otra pestaña. Enviarla por mail se hace en Miguel (no está en la lista blanca).
 * - Solo consulta con el panel abierto y la pestaña visible (cada 10 s el canal abierto, cada 30 s la lista). Esc, «Cerrar»
 *   o ir a otra pantalla de Gavriel lo cierran.
 */
import { ATTR } from '../shared/html-attrs';
import {
  type Canal,
  DEFAULT_MIGUEL_URL,
  MAX_MESSAGE,
  MIGUEL_KEY,
  MIGUEL_URL,
  type Mensaje,
  ago,
  canalPath,
  cleanMessage,
  groupMessages,
  normalizeBase,
  parseCanales,
  parseHoja,
  parseMensajes,
} from '../shared/miguel';
import { type Inline, chipText, parseBlocks, toggleTask } from '../shared/miguel-md';
import { type Draft, type SaveState, countWords, createLogSync, longDate, sheetState, shiftOf, splitTimes } from '../shared/log-sync';
import { miguel, subscribeChanges } from './miguel-client';
import { guard, watchDom } from './runtime';

const NAV_CLASS = 'gv-mgc-nav';
const RAIL = 'nav[aria-label="Navegación principal"]';
/** Sin el aviso de Miguel (SSE) se consulta cada 15 s; con el aviso solo una vez cada 5 min por las dudas. */
const FALLBACK_MS = 15_000;
const SAFETY_TICKS = 20;
/** La tarjeta redondeada donde Gavriel dibuja cada pantalla (a la derecha del menú, debajo de la barra superior). */
const CONTENT = '.layout-content';
const LOG_MODE_KEY = 'gv.miguel.bitacora.modo';
const HINT = 'Enter manda · Shift+Enter baja de línea';

interface Deps {
  configured: () => Promise<boolean>;
}

export interface MiguelChat {
  setEnabled: (on: boolean) => void;
  toggle: () => void;
  /** Esc con el panel abierto: lo cierra. true si la consumió (el manejador de teclado la consulta primero). */
  onKey: (event: KeyboardEvent) => boolean;
  /** Para los tests. */
  scan: () => void;
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
};

const button = (className: string, text: string, title = ''): HTMLButtonElement => {
  const b = el('button', className, text);
  b.type = 'button';
  if (title) b.title = title;
  return b;
};

async function baseUrl(): Promise<string> {
  const got = await chrome.storage.local.get(MIGUEL_URL).catch(() => ({}) as Record<string, unknown>);
  return normalizeBase((got as Record<string, unknown>)[MIGUEL_URL]) ?? DEFAULT_MIGUEL_URL;
}

const time = (iso: string): string => new Date(iso).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false });

function dayLabel(day: string): string {
  const d = new Date(`${day}T12:00:00`);
  const diff = Math.round((new Date(new Date().toDateString()).getTime() - new Date(d.toDateString()).getTime()) / 864e5);
  if (diff === 0) return 'Hoy';
  if (diff === 1) return 'Ayer';
  return d.toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'long' });
}

/** Markdown de Miguel a DOM (sin innerHTML: el texto nunca se interpreta como HTML). */
/** Texto con las horas pintadas aparte («22:10» en menta y tabular, como la hoja de Miguel). */
function withTimes(parent: HTMLElement, text: string): void {
  for (const p of splitTimes(text)) parent.append(p.time ? el('span', 'gv-mgc-hora', p.v) : p.v);
}

function inline(parent: HTMLElement, list: Inline[]): void {
  for (const x of list) {
    if (x.t === 'text') withTimes(parent, x.v);
    else if (x.t !== 'chip') parent.append(el(x.t === 'b' ? 'strong' : 's', '', x.v));
    else {
      const chip = el('span', `gv-mgc-chip ${x.tipo}`, chipText(x.tipo, x.v));
      if (x.tipo === 'estado') chip.dataset.estado = x.v;
      parent.append(chip);
    }
  }
}

function renderMd(md: string, onTask?: (line: number) => void): HTMLElement {
  const root = el('div', 'gv-mgc-md');
  let ul: HTMLUListElement | null = null;
  for (const b of parseBlocks(md)) {
    if (b.t !== 'li') ul = null;
    if (b.t === 'gap') {
      root.append(el('div', 'gv-mgc-gap'));
      continue;
    }
    if (b.t === 'li') {
      ul ??= root.appendChild(el('ul'));
      const li = el('li', b.tarea ? `tarea${b.hecha ? ' hecha' : ''}` : '');
      if (b.tarea) {
        const box = el('button', 'gv-mgc-box', b.hecha ? '☑' : '☐');
        box.type = 'button';
        box.setAttribute('role', 'checkbox');
        box.setAttribute('aria-checked', String(!!b.hecha));
        if (onTask && b.line !== undefined) {
          const line = b.line;
          box.addEventListener('click', () => onTask(line));
        } else box.disabled = true;
        li.append(box, ' ');
      }
      inline(li, b.c);
      ul.append(li);
      continue;
    }
    const first = b.c[0];
    const entry = b.t === 'p' && first?.t === 'text' ? /^((?:[01]?\d|2[0-3]):[0-5]\d)\s*[—–-]\s*/.exec(first.v) : null;
    if (entry) {
      // Anotación del turno: la hora va en su columna (el ojo recorre la hoja por horas)
      const row = el('div', 'gv-mgc-entry');
      const text = el('p');
      inline(text, [{ t: 'text', v: first!.t === 'text' ? first!.v.slice(entry[0].length) : '' }, ...b.c.slice(1)]);
      row.append(el('time', 'gv-mgc-at', entry[1]!), text);
      root.append(row);
      continue;
    }
    const node = el(b.t === 'h' ? 'h4' : 'p');
    inline(node, b.c);
    root.append(node);
  }
  return root;
}

/** Color estable por persona (paleta de Miguel), para el nombre del autor. */
const TONES = ['#4aa3e0', '#bf88df', '#a9e6bd', '#f5a524', '#e58fb4', '#6cc3c9'];
const tone = (name: string): string => TONES[[...name].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % TONES.length]!;

export function createMiguelChat({ configured }: Deps): MiguelChat {
  let enabled = false;
  let stop: (() => void) | null = null;
  let panel: HTMLElement | null = null;
  let hasKey: boolean | null = null;
  let base = DEFAULT_MIGUEL_URL;
  let openedAt = '';
  /** Lo que hay que apagar al cerrar el panel o cambiar de pestaña (temporizadores, guardado pendiente). */
  const cleanups: (() => void)[] = [];
  /** Lo que vive mientras el panel está abierto (no se limpia al cambiar de pestaña). */
  const panelCleanups: (() => void)[] = [];
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && (MIGUEL_KEY in changes || MIGUEL_URL in changes)) hasKey = null; // se vuelve a mirar
  });

  const navItem = (): HTMLAnchorElement | null => document.querySelector<HTMLAnchorElement>(`.${NAV_CLASS}`);
  const runCleanups = (): void => {
    for (const fn of cleanups.splice(0)) fn();
  };
  const every = (ms: number, fn: () => void): void => {
    const id = window.setInterval(() => {
      if (!document.hidden && panel) fn();
    }, ms);
    cleanups.push(() => clearInterval(id));
  };
  const notice = (text: string, kind: 'muted' | 'warn' = 'muted'): HTMLElement => el('p', `gv-mgc-note gv-mgc-${kind}`, text);

  /** Esc con el panel abierto lo cierra y no le llega a nadie más (ni al «Volver a panel» de la extensión ni al de Gavriel). */
  const onKey = (e: KeyboardEvent): boolean => {
    if (e.key !== 'Escape' || !panel) return false;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (panel.querySelector('.gv-mgc-menu')) panel.querySelector('.gv-mgc-menu')?.remove(); // primero el menú de Exportar
    else if (panel.classList.contains('gv-mgc-full')) panel.classList.remove('gv-mgc-full'); // después la pantalla completa
    else close();
    return true;
  };
  const onKeyListener = (e: KeyboardEvent): void => void onKey(e);

  function close(): void {
    if (!panel) return;
    runCleanups();
    for (const fn of panelCleanups.splice(0)) fn();
    panel.remove();
    panel = null;
    window.removeEventListener('keydown', onKeyListener, true);
    const item = navItem();
    item?.classList.remove('active');
    item?.setAttribute('aria-expanded', 'false');
    item?.focus({ preventScroll: true });
  }

  // --- Mensajes -------------------------------------------------------------------------------------------------------

  const messagesView = (body: HTMLElement): void => {
    let canal: Canal | null = null;
    let yo = '';
    let canales: Canal[] = [];
    let lastSig = '';
    /** Lo último que mandó Miguel y lo que se mandó y todavía no volvió (se muestra al instante). */
    let shown: Mensaje[] = [];
    let pending: Mensaje[] = [];
    const seen = new Set<string>();

    const side = el('aside', 'gv-mgc-side');
    const filter = el('input', 'gv-mgc-input');
    filter.type = 'search';
    filter.placeholder = 'Buscar canal o persona';
    filter.setAttribute('aria-label', 'Buscar canal o persona');
    const list = el('nav', 'gv-mgc-list');
    list.setAttribute('aria-label', 'Canales y personas');
    side.append(filter, list);

    const main = el('section', 'gv-mgc-main');
    const top = el('header', 'gv-mgc-chathead');
    const feed = el('div', 'gv-mgc-feed');
    feed.setAttribute('role', 'log');
    feed.setAttribute('aria-live', 'polite');
    feed.tabIndex = 0;
    const form = el('form', 'gv-mgc-form');
    const input = el('textarea', 'gv-mgc-input gv-mgc-compose');
    input.rows = 1;
    input.maxLength = MAX_MESSAGE;
    input.setAttribute('aria-label', 'Mensaje');
    const send = el('button', 'gv-mgc-pri', 'Enviar');
    send.type = 'submit';
    const hint = el('p', 'gv-mgc-hint', HINT);
    form.append(input, send);
    main.append(top, feed, form, hint);
    body.replaceChildren(side, main);
    form.hidden = true;
    hint.hidden = true;
    feed.append(notice('Elegí un canal o una persona.'));

    const renderList = (): void => {
      const q = filter.value.trim().toLowerCase();
      list.replaceChildren();
      for (const persona of [false, true]) {
        const group = canales.filter((c) => c.persona === persona && (!q || c.nombre.toLowerCase().includes(q)));
        if (!group.length) continue;
        list.append(el('h3', 'gv-mgc-group', persona ? 'Personas' : 'Canales'));
        for (const c of group) {
          const b = button('gv-mgc-item', '');
          if (c.id === canal?.id) b.setAttribute('aria-current', 'true');
          const icon = el('span', persona ? `gv-mgc-dot${c.enLinea ? ' on' : ''}` : 'gv-mgc-hash', persona ? '' : '#');
          icon.setAttribute('aria-hidden', 'true');
          b.append(icon, el('span', 'gv-mgc-name', c.nombre));
          if (c.noLeidos) {
            const badge = el('span', c.menciones ? 'gv-mgc-badge at' : 'gv-mgc-badge', String(c.noLeidos));
            badge.setAttribute('aria-label', `${c.noLeidos} sin leer`);
            b.append(badge);
          }
          b.title = c.ultimo ? `${c.ultimo.slice(0, 120)} · ${ago(c.ultimoEn)}` : c.nombre;
          b.addEventListener('click', () => pick(c));
          list.append(b);
        }
      }
      if (!list.childElementCount) list.append(notice(q ? 'Nada con ese nombre.' : 'Sin canales.'));
    };

    const refreshList = async (): Promise<void> => {
      const r = await miguel('GET', '/api/mensajes');
      if (!panel || !body.isConnected) return;
      if (!r.ok) return void list.replaceChildren(notice(r.error ?? 'Miguel no responde.', 'warn'));
      ({ yo, canales } = parseCanales(r.data));
      const open = canal?.id;
      if (open) canales = canales.map((c) => (c.id === open ? { ...c, noLeidos: 0, menciones: 0 } : c)); // ya lo estoy leyendo
      renderList();
    };

    const renderFeed = (confirmed: Mensaje[]): void => {
      shown = confirmed;
      const msgs = pending.length ? [...confirmed, ...pending] : confirmed;
      const sig = msgs.map((m) => m.id).join();
      if (sig === lastSig) return; // nada nuevo: no se toca el DOM (no se pierde la posición ni el texto seleccionado)
      lastSig = sig;
      const atBottom = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 60;
      feed.replaceChildren();
      if (!msgs.length) feed.append(notice('Todavía no hay mensajes. Escribí el primero.'));
      for (const item of groupMessages(msgs)) {
        if ('dia' in item) {
          const sep = el('div', 'gv-mgc-day');
          sep.append(el('span', '', dayLabel(item.dia)));
          feed.append(sep);
          continue;
        }
        const mine = item.de === yo;
        const g = el('div', mine ? 'gv-mgc-grp mine' : 'gv-mgc-grp');
        if (!mine) {
          const who = el('span', 'gv-mgc-who', item.de);
          who.style.color = tone(item.de);
          g.append(who);
        }
        for (const m of item.mensajes) {
          const bub = el('div', `gv-mgc-bub${mine ? ' mine' : ''}${m.bitacora ? ' log' : ''}${m.id.startsWith('pendiente-') ? ' pend' : ''}`);
          if (m.bitacora) bub.append(el('span', 'gv-mgc-tag', 'Bitácora'));
          const body = renderMd(m.texto);
          body.classList.add('gv-mgc-text');
          bub.append(body);
          const t = el('time', 'gv-mgc-time', time(m.en));
          t.dateTime = m.en;
          t.title = new Date(m.en).toLocaleString('es-AR');
          bub.append(t);
          g.append(bub);
        }
        feed.append(g);
      }
      if (atBottom || !feed.dataset.ready) feed.scrollTop = feed.scrollHeight;
      feed.dataset.ready = '1';
    };

    const loadFeed = async (): Promise<void> => {
      const c = canal;
      const path = c && canalPath(c.id);
      if (!c || !path) return;
      const r = await miguel('GET', path);
      if (!panel || canal !== c) return;
      if (!r.ok) return void feed.replaceChildren(notice(r.error ?? 'Miguel no responde.', 'warn'));
      const msgs = parseMensajes(r.data);
      renderFeed(msgs);
      // recibos de lectura, como la web de Miguel: los ajenos que todavía no avisé
      const ids = msgs.filter((m) => m.de !== yo && !seen.has(m.id)).map((m) => m.id).slice(-500);
      const visto = canalPath(c.id, true);
      if (ids.length && visto) {
        for (const id of ids) seen.add(id);
        void miguel('POST', visto, { ids });
      }
    };

    const pick = (c: Canal): void => {
      canal = c;
      lastSig = '';
      shown = [];
      pending = [];
      seen.clear();
      delete feed.dataset.ready;
      top.replaceChildren(el('h3', '', `${c.persona ? '' : '# '}${c.nombre}`));
      if (c.persona) top.append(el('span', 'gv-mgc-muted', c.enLinea ? 'en línea' : 'desconectado'));
      form.hidden = false;
      hint.hidden = false;
      input.placeholder = `Mensaje a ${c.persona ? c.nombre : `#${c.nombre}`}`;
      feed.replaceChildren(notice('Cargando…'));
      canales = canales.map((x) => (x.id === c.id ? { ...x, noLeidos: 0, menciones: 0 } : x));
      renderList();
      void loadFeed();
      input.focus();
    };

    const grow = (): void => {
      input.style.height = 'auto';
      input.style.height = `${Math.min(input.scrollHeight, 160)}px`;
    };
    input.addEventListener('input', grow);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        form.requestSubmit();
      }
    });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const text = cleanMessage(input.value);
      const path = canal && canalPath(canal.id);
      if (!text || !path || send.disabled) return;
      // Al instante: el mensaje aparece (atenuado) y el campo queda libre; si Miguel lo rechaza vuelve el texto al campo
      const mine: Mensaje = { id: `pendiente-${Date.now()}`, de: yo, texto: text, en: new Date().toISOString(), bitacora: false };
      pending.push(mine);
      input.value = '';
      grow();
      renderFeed(shown);
      feed.scrollTop = feed.scrollHeight;
      void miguel('POST', path, { texto: text }).then(async (r) => {
        hint.classList.toggle('gv-mgc-warn', !r.ok);
        if (!r.ok) {
          pending = pending.filter((p) => p !== mine);
          if (!input.value) input.value = text;
          grow();
          renderFeed(shown);
          return void (hint.textContent = r.error ?? 'No se pudo mandar.');
        }
        hint.textContent = HINT;
        await loadFeed();
        pending = pending.filter((p) => p !== mine);
        renderFeed(shown);
      });
    });
    filter.addEventListener('input', renderList);

    void refreshList();
    // Sin polling: Miguel avisa cada cambio por SSE y recién ahí se pide (juntando ráfagas); si el aviso no anda, 15 s
    let live = false;
    let soon: number | undefined;
    let ticks = 0;
    const refreshSoon = (): void => {
      clearTimeout(soon);
      soon = window.setTimeout(() => {
        if (document.hidden || !panel) return;
        void refreshList();
        void loadFeed();
      }, 200);
    };
    cleanups.push(subscribeChanges(refreshSoon, (v) => (live = v)), () => clearTimeout(soon));
    every(FALLBACK_MS, () => {
      ticks++;
      if (live && ticks % SAFETY_TICKS) return;
      void loadFeed();
      if (!live || ticks % SAFETY_TICKS === 0) void refreshList();
    });
    document.addEventListener('visibilitychange', refreshSoon);
    cleanups.push(() => document.removeEventListener('visibilitychange', refreshSoon));
  };

  // --- Mi bitácora ----------------------------------------------------------------------------------------------------

  /** Modo de la hoja recordado (como Miguel): «hoja» (dibujada, con Anotar) o «md» (el texto en Markdown). */
  let logMode: 'hoja' | 'md' = localStorage.getItem(LOG_MODE_KEY) === 'md' ? 'md' : 'hoja';

  const logView = (body: HTMLElement, fecha = ''): void => {
    body.replaceChildren(notice('Cargando la bitácora…'));
    void miguel('GET', `/api/mensajes/bitacora/hoja${fecha ? `?fecha=${fecha}` : ''}`).then(async (r) => {
      if (!panel || !body.isConnected) return;
      if (!r.ok) {
        const retry = button('gv-mgc-btn', 'Reintentar');
        retry.addEventListener('click', () => logView(body, fecha));
        const n = notice(r.error ?? 'Miguel no responde.', 'warn');
        n.append(' ', retry);
        return void body.replaceChildren(n);
      }
      const hoja = parseHoja(r.data);
      const goTo = (f: string): void => {
        void sync.flush().finally(() => {
          sync.stop();
          logView(body, f === hoja.hoy ? '' : f);
        });
      };

      // --- Barra: hojas anteriores, modo, estado, pantalla completa, exportar, enviar --------------------------------------
      const root = el('section', 'gv-mgc-log');
      const bar = el('header', 'gv-mgc-logbar');
      const days = el('select', 'gv-mgc-input gv-mgc-days');
      days.setAttribute('aria-label', 'Hojas anteriores');
      days.title = 'Hojas anteriores';
      for (const f of hoja.fechas.length ? hoja.fechas : [hoja.fecha]) {
        const o = el('option', '', f === hoja.hoy ? `Hoy · ${longDate(f)}` : longDate(f));
        o.value = f;
        o.selected = f === hoja.fecha;
        days.append(o);
      }
      days.addEventListener('change', () => goTo(days.value));
      const modes = el('div', 'gv-mgc-modes');
      modes.setAttribute('role', 'group');
      modes.setAttribute('aria-label', 'Cómo ver el texto');
      const hojaBtn = button('', 'Hoja', 'La hoja dibujada, con «Anotar» al final');
      const mdBtn = button('', 'Markdown', 'Ver y escribir el texto completo en Markdown (como lo guarda Miguel)');
      modes.append(hojaBtn, mdBtn);
      const status = el('span', 'gv-mgc-logstate');
      status.setAttribute('role', 'status');
      status.setAttribute('aria-live', 'polite');
      const full = button('gv-mgc-btn', '⤢', 'Pantalla completa (Ctrl+Mayús+F)');
      full.setAttribute('aria-keyshortcuts', 'Control+Shift+F');
      const exportBtn = button('gv-mgc-btn', 'Exportar', 'Bajar la hoja en Markdown (.md) o imprimirla / guardarla en PDF');
      const send = el('a', 'gv-mgc-pri', hoja.enviada ? 'Enviada ✓' : 'Enviar en Miguel');
      send.href = `${base}/mensajes`;
      send.target = '_blank';
      send.rel = 'noopener noreferrer';
      send.title = hoja.enviada ? 'Ya se envió (los envíos se hacen en Miguel)' : 'El envío por mail o a un canal se hace en Miguel';
      bar.append(days, modes, status, full, exportBtn, send);

      // --- La hoja ---------------------------------------------------------------------------------------------------------
      const scroll = el('div', 'gv-mgc-logscroll');
      const notes = el('div', 'gv-mgc-lognotes');
      const sheet = el('article', 'gv-mgc-sheetcard');
      const title = el('h1', 'gv-mgc-sheettitle');
      const view = el('div', 'gv-mgc-doc');
      const area = el('textarea', 'gv-mgc-sheet');
      area.setAttribute('aria-label', `Bitácora del ${longDate(hoja.fecha)}`);
      area.spellcheck = true;
      area.lang = 'es';
      const add = el('form', 'gv-mgc-add');
      const addInput = el('input', 'gv-mgc-input');
      addInput.placeholder = 'Anotar: se agrega al final con la hora · Enter';
      addInput.setAttribute('aria-label', 'Anotar en la bitácora');
      const addBtn = el('button', 'gv-mgc-pri', 'Anotar');
      addBtn.type = 'submit';
      add.append(addInput, addBtn);
      sheet.append(title, view, area, add);
      scroll.append(notes, sheet);
      const foot = el('footer', 'gv-mgc-logfoot');
      const words = el('span', 'gv-mgc-words');
      const keys = el('span', 'gv-mgc-keys');
      for (const [k, d] of [['Ctrl ;', 'hora'], ['Ctrl S', 'guardar'], ['Ctrl ⇧ F', 'pantalla completa']] as const) {
        const item = el('span');
        item.append(el('kbd', '', k), ` ${d}`);
        keys.append(item);
      }
      foot.append(words, keys);
      root.append(bar, scroll, foot);

      // --- Guardado sin pérdidas (shared/log-sync.ts, copia de useBitacora de Miguel) ---------------------------------------
      let offline = !navigator.onLine;
      let lastState: SaveState = { kind: 'idle' };
      const paintState = (): void => {
        const st = lastState;
        const [text, cls] =
          st.kind === 'saving' ? ['Guardando…', '']
          : st.kind === 'ok' ? [`Guardada ${ago(st.at)}`, 'ok']
          : st.kind === 'offline' ? ['Sin conexión: queda en esta PC y se sube sola', 'warn']
          : st.kind === 'rejected' ? [`No se guardó: ${st.message}`, 'bad']
          : st.kind === 'locked' ? ['Trabada: lo escrito queda en esta PC', 'warn']
          : ['Sin cambios', ''];
        status.textContent = `${offline && st.kind !== 'offline' ? '⚠ sin red · ' : ''}${text}`;
        status.className = `gv-mgc-logstate ${offline ? 'warn' : cls}`;
      };
      const draftKey = (f: string): string => `miguelDraft:${f}`;
      const sync = createLogSync({
        put: async (f, texto, b) => {
          const w = await miguel('PUT', `/api/mensajes/bitacora/hoja/${f}`, { texto, ...(b ? { base: b } : {}) });
          const at = (w.data as { actualizado?: unknown } | null)?.actualizado;
          return { ok: w.ok, status: w.status, ...(w.error ? { error: w.error } : {}), ...(typeof at === 'string' ? { actualizado: at } : {}) };
        },
        loadDraft: async (f) => {
          const got = (await chrome.storage.local.get(draftKey(f)))[draftKey(f)] as Draft | undefined;
          return got && typeof got.texto === 'string' && typeof got.en === 'string' ? got : null;
        },
        saveDraft: (f, d) => void chrome.storage.local.set({ [draftKey(f)]: d }).catch(() => undefined),
        dropDraft: (f) => void chrome.storage.local.remove(draftKey(f)).catch(() => undefined),
        now: () => new Date().toISOString(),
        setTimer: (fn, ms) => window.setTimeout(fn, ms),
        clearTimer: (id) => clearTimeout(id as number),
        onState: (st) => {
          lastState = st;
          paintState();
          if (st.kind === 'locked') paintNotes();
        },
      });
      const opened = await sync.open(hoja);
      if (!panel || !body.isConnected) return sync.stop();
      area.value = opened.texto;

      // --- Pintado -------------------------------------------------------------------------------------------------------
      const stamp = (): string => time(new Date().toISOString());
      const readOnly = (): boolean => sheetState(hoja, area.value) === 'sent' && hoja.fecha !== hoja.hoy;
      const paintTitle = (): void => {
        title.replaceChildren(`Mi bitácora del ${longDate(hoja.fecha)}`);
        if (hoja.fecha === hoja.hoy) title.append(el('span', 'res', `, turno ${shiftOf(stamp())}`));
      };
      const action = (text: string, kind: 'bad' | 'ok' | 'warn', label: string, fn: () => void): HTMLElement => {
        const box = el('div', `gv-mgc-alert ${kind}`);
        box.setAttribute('role', kind === 'bad' ? 'alert' : 'status');
        const go = button('gv-mgc-pri', label);
        go.addEventListener('click', fn);
        box.append(el('p', '', text), go);
        return box;
      };
      const openMiguel = (): void => void window.open(`${base}/mensajes`, '_blank', 'noopener');
      const paintNotes = (): void => {
        notes.replaceChildren();
        const st = sheetState(hoja, area.value);
        if (opened.recovered) notes.append(action('Se recuperó lo que escribiste sin conexión y se está subiendo a Miguel.', 'ok', 'Entendido', () => ((opened.recovered = false), paintNotes())));
        if (st === 'locked') notes.append(action(`Tenés la hoja del ${longDate(hoja.trabadaPor)} sin enviar. Enviala (en Miguel) y vas a poder guardar esta; mientras, lo que escribas queda en esta PC.`, 'bad', `Ir a la hoja del ${longDate(hoja.trabadaPor)}`, () => goTo(hoja.trabadaPor)));
        else if (st === 'late') notes.append(action(`Esta hoja es del ${longDate(hoja.fecha)} y todavía no se envió. La de hoy queda bloqueada hasta que la envíes.`, 'bad', 'Enviar en Miguel', openMiguel));
        else if (st === 'sent' && hoja.fecha !== hoja.hoy) notes.append(action('Esta hoja ya se envió y queda de solo lectura. Si seguís con tu turno, empezá la de hoy.', 'ok', 'Ir a la de hoy', () => goTo(hoja.hoy)));
      };
      const onTask = (line: number): void => {
        area.value = toggleTask(area.value, line);
        changed();
        paintView();
      };
      const paintView = (): void => view.replaceChildren(area.value.trim() ? renderMd(area.value, readOnly() ? undefined : onTask) : notice(readOnly() ? 'La hoja está vacía.' : 'La hoja está vacía. Escribí abajo y apretá Enter: se anota con la hora.'));
      const paintWords = (): void => {
        const n = countWords(area.value);
        words.textContent = n ? `${n} ${n === 1 ? 'palabra' : 'palabras'}` : 'Sin texto todavía';
      };
      const paintMode = (): void => {
        const md = logMode === 'md';
        hojaBtn.setAttribute('aria-pressed', String(!md));
        mdBtn.setAttribute('aria-pressed', String(md));
        view.hidden = md;
        area.hidden = !md;
        add.hidden = md || readOnly();
        area.readOnly = readOnly();
        if (!md) paintView();
      };
      const changed = (): void => {
        sync.write(area.value);
        paintWords();
      };
      const setMode = (m: 'hoja' | 'md'): void => {
        if (m === logMode) return;
        logMode = m;
        localStorage.setItem(LOG_MODE_KEY, m);
        paintMode();
        (m === 'md' ? area : addInput).focus({ preventScroll: true });
      };
      paintTitle();
      paintNotes();
      paintWords();
      paintMode();
      paintState();
      body.replaceChildren(root);
      if (!readOnly()) (logMode === 'md' ? area : addInput).focus({ preventScroll: true });

      // --- Acciones ------------------------------------------------------------------------------------------------------
      hojaBtn.addEventListener('click', () => setMode('hoja'));
      mdBtn.addEventListener('click', () => setMode('md'));
      add.addEventListener('submit', (e) => {
        e.preventDefault();
        const text = addInput.value.trim();
        if (!text || readOnly()) return;
        area.value = `${area.value.replace(/\s+$/, '')}${area.value.trim() ? '\n' : ''}${stamp()} — ${text}\n`;
        addInput.value = '';
        changed();
        paintView();
        scroll.scrollTop = scroll.scrollHeight;
        void sync.flush(); // lo anotado se sube ya
      });
      area.addEventListener('input', changed);
      const insertTime = (): void => {
        const at = area.selectionStart;
        const before = area.value.slice(0, at);
        area.setRangeText(`${before && !before.endsWith('\n') ? '\n' : ''}${stamp()} — `, at, area.selectionEnd, 'end');
        changed();
      };
      const toggleFull = (): void => {
        const on = !panel?.classList.contains('gv-mgc-full');
        panel?.classList.toggle('gv-mgc-full', on);
        full.textContent = on ? '⤡' : '⤢';
        full.title = on ? 'Salir de pantalla completa (Esc)' : 'Pantalla completa (Ctrl+Mayús+F)';
      };
      full.addEventListener('click', toggleFull);
      const onKeys = (e: KeyboardEvent): void => {
        const mod = e.ctrlKey || e.metaKey;
        if (mod && e.shiftKey && e.key.toLowerCase() === 'f') {
          e.preventDefault();
          e.stopPropagation();
          toggleFull();
        } else if (mod && !e.shiftKey && e.key.toLowerCase() === 's') {
          e.preventDefault();
          e.stopPropagation();
          void sync.flush();
        } else if (mod && e.key === ';' && document.activeElement === area && !area.readOnly) {
          e.preventDefault();
          insertTime();
        } else if (mod && e.key === ';' && document.activeElement === addInput) {
          e.preventDefault();
          addInput.setRangeText(`${stamp()} `, addInput.selectionStart ?? 0, addInput.selectionEnd ?? 0, 'end');
        }
      };
      root.addEventListener('keydown', onKeys);
      exportBtn.addEventListener('click', () => {
        const menu = el('div', 'gv-mgc-menu');
        menu.setAttribute('role', 'menu');
        const md = button('', 'Markdown (.md)', 'El texto con el formato que guarda la bitácora');
        const pdf = button('', 'Imprimir o PDF', 'Se abre la impresora del navegador: elegí «Guardar como PDF»');
        md.setAttribute('role', 'menuitem');
        pdf.setAttribute('role', 'menuitem');
        menu.append(md, pdf);
        const off = (): void => {
          menu.remove();
          document.removeEventListener('pointerdown', outside, true);
        };
        const outside = (ev: Event): void => {
          if (!menu.contains(ev.target as Node)) off();
        };
        md.addEventListener('click', () => {
          const blob = new Blob([area.value], { type: 'text/markdown;charset=utf-8' });
          const link = el('a');
          link.href = URL.createObjectURL(blob);
          link.download = `bitacora-${hoja.fecha}.md`;
          link.click();
          setTimeout(() => URL.revokeObjectURL(link.href), 5000);
          off();
        });
        pdf.addEventListener('click', () => {
          off();
          const w = window.open('', '_blank', 'noopener=no,width=820,height=900');
          if (!w) return;
          w.document.title = `Bitácora del ${longDate(hoja.fecha)}`;
          const style = w.document.createElement('style');
          style.textContent = 'body{font:16px/1.65 "Open Sans",system-ui,sans-serif;max-width:720px;margin:32px auto;color:#111}h1{font-size:22px;border-bottom:1px solid #ccc;padding-bottom:12px}.gv-mgc-hora{color:#2f7a4f;font-variant-numeric:tabular-nums}.gv-mgc-chip{border:1px solid #bbb;border-radius:6px;padding:0 4px}.gv-mgc-box{border:0;background:none}';
          w.document.head.append(style);
          w.document.body.append(title.cloneNode(true), renderMd(area.value));
          w.focus();
          w.print();
        });
        exportBtn.after(menu);
        setTimeout(() => document.addEventListener('pointerdown', outside, true));
      });
      // Al ocultar la pestaña, al volver la red y al cerrar: se sube lo pendiente (lo local ya está a salvo)
      const onHide = (): void => {
        if (document.hidden && sync.dirty()) void sync.flush();
      };
      const onOnline = (): void => {
        offline = false;
        paintState();
        void sync.flush();
      };
      const onOffline = (): void => {
        offline = true;
        paintState();
      };
      // La hora del estado («hace 3 min») y el turno cambian solos
      const tick = window.setInterval(() => {
        paintState();
        paintTitle();
      }, 60_000);
      document.addEventListener('visibilitychange', onHide);
      window.addEventListener('online', onOnline);
      window.addEventListener('offline', onOffline);
      cleanups.push(() => {
        clearInterval(tick);
        document.removeEventListener('visibilitychange', onHide);
        window.removeEventListener('online', onOnline);
        window.removeEventListener('offline', onOffline);
        panel?.classList.remove('gv-mgc-full');
        void sync.flush();
        sync.stop();
      });
    });
  };



  const open = (): void => {
    const rail = document.querySelector<HTMLElement>(RAIL);
    const r = rail?.getBoundingClientRect();
    panel = el('section', 'gv-mgc');
    // Módulo aparte: la barra superior dice «Mensajería» (no la cuenta de atrás) y en el menú solo queda marcado su ítem
    document.documentElement.setAttribute(ATTR.miguelChatOpen, '');
    const heading = document.querySelector<HTMLElement>('.layout-topbar h1');
    if (heading) {
      const own = el('span', `${heading.className} gv-mgc-title`, 'Mensajería');
      own.setAttribute(ATTR.hint, '');
      heading.after(own);
      panelCleanups.push(() => own.remove());
    }
    panelCleanups.push(() => document.documentElement.removeAttribute(ATTR.miguelChatOpen));
    panel.setAttribute(ATTR.hint, '');
    panel.setAttribute('aria-label', 'Mensajería de Miguel');
    // Sobre el área de trabajo: a la derecha del menú y debajo de la barra superior (no los tapa). Sigue al menú en vivo:
    // si se despliega o se pliega (hamburguesa), el panel se corre con él y no deja huecos
    // Como nativo: calza exacto sobre la tarjeta de contenido de Gavriel (.layout-content), con su mismo radio, borde y
    // fondo. Sin esa tarjeta, a la derecha del menú. Sigue a los dos si cambian de tamaño (menú desplegado o plegado).
    const card = document.querySelector<HTMLElement>(CONTENT);
    const fit = (): void => {
      if (!panel) return;
      const box = card?.isConnected ? card.getBoundingClientRect() : null;
      const side = document.querySelector<HTMLElement>(RAIL)?.getBoundingClientRect();
      // La tarjeta puede ser más alta que la pantalla (Gavriel desplaza la página): el panel queda dentro de lo visible,
      // con el mismo margen que Gavriel deja entre la barra superior y la tarjeta
      const vw = document.documentElement.clientWidth;
      const vh = document.documentElement.clientHeight;
      const topLimit = side?.top ?? 0;
      const gap = box ? Math.max(0, Math.min(24, box.top - topLimit)) : 0;
      const top = box ? Math.max(box.top, topLimit + gap) : (side?.top ?? 0);
      // si la tarjeta sigue más abajo de la pantalla, el panel llega al borde (como la tarjeta, que se corta ahí)
      const bottom = box ? Math.min(box.bottom, vh) : vh;
      panel.classList.toggle('gv-mgc-cut', !!box && box.bottom > vh);
      panel.style.setProperty('--gv-mgc-left', `${Math.round(box?.left ?? side?.right ?? 0)}px`);
      panel.style.setProperty('--gv-mgc-top', `${Math.round(top)}px`);
      panel.style.setProperty('--gv-mgc-right', box ? `${Math.max(0, Math.round(vw - box.right))}px` : '0px');
      panel.style.setProperty('--gv-mgc-bottom', `${Math.max(0, Math.round(vh - bottom))}px`);
      panel.classList.toggle('gv-mgc-card', !!box);
      if (box && card) {
        const cs = getComputedStyle(card);
        panel.style.setProperty('--gv-mgc-radius', cs.borderRadius);
        panel.style.setProperty('--gv-mgc-cardbg', cs.backgroundColor);
        panel.style.setProperty('--gv-mgc-cardline', cs.borderTopColor);
      }
    };
    void r;
    fit();
    if (typeof ResizeObserver === 'function') {
      const ro = new ResizeObserver(fit);
      if (rail) ro.observe(rail);
      if (card) ro.observe(card);
      panelCleanups.push(() => ro.disconnect());
    }
    window.addEventListener('resize', fit);
    window.addEventListener('scroll', fit, { passive: true, capture: true });
    panelCleanups.push(() => {
      window.removeEventListener('resize', fit);
      window.removeEventListener('scroll', fit, { capture: true });
    });
    const head = el('header', 'gv-mgc-head');
    const tabs = el('div', 'gv-mgc-tabs');
    tabs.setAttribute('role', 'tablist');
    tabs.setAttribute('aria-label', 'Mensajería');
    const content = el('div', 'gv-mgc-body');
    content.setAttribute('role', 'tabpanel');
    const tab = (name: string, view: (b: HTMLElement) => void): HTMLButtonElement => {
      const t = button('gv-mgc-tab', name);
      t.setAttribute('role', 'tab');
      t.setAttribute('aria-selected', 'false');
      t.addEventListener('click', () => {
        if (t.getAttribute('aria-selected') === 'true') return;
        runCleanups();
        for (const x of tabs.children) x.setAttribute('aria-selected', String(x === t));
        view(content);
      });
      return t;
    };
    const msgTab = tab('Mensajes', messagesView);
    tabs.append(msgTab, tab('Mi bitácora', logView));
    const ext = el('a', 'gv-mgc-btn', 'Abrir Miguel');
    ext.href = `${base}/mensajes`;
    ext.target = '_blank';
    ext.rel = 'noopener noreferrer';
    const x = button('gv-mgc-btn', 'Cerrar', 'Cerrar (Esc)');
    x.addEventListener('click', close);
    head.append(el('h2', '', 'Mensajería'), tabs, ext, x);
    panel.append(head, content);
    // Lo que se escribe acá no dispara los atajos de Gavriel Tools (Esc sí: lo atrapa onKey antes y cierra)
    panel.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') e.stopPropagation();
    });
    document.body.append(panel);
    window.addEventListener('keydown', onKeyListener, true); // por si el teclado de la extensión está apagado
    openedAt = location.pathname;
    // Cualquier otro ítem del menú (o el logo) cierra la Mensajería y deja que Gavriel navegue: si ya estaba en esa ruta
    // (abrí la Mensajería desde el panel y aprieto «Panel»), la ruta no cambia y sin esto el panel quedaba encima.
    const onNav = (e: MouseEvent): void => {
      const a = e.target instanceof Element ? e.target.closest('a[href], button') : null;
      if (!a || a.closest(`.${NAV_CLASS}`) || panel?.contains(a)) return;
      if (a.closest(`${RAIL}, .layout-topbar`)) close();
    };
    document.addEventListener('click', onNav, true);
    panelCleanups.push(() => document.removeEventListener('click', onNav, true));
    const item = navItem();
    item?.classList.add('active');
    item?.setAttribute('aria-expanded', 'true');
    msgTab.click();
  };

  const toggle = (): void => {
    if (panel) close();
    else open();
  };

  const scan = guard('miguel-mensajeria', (): void => {
    if (!enabled) return;
    if (panel && location.pathname !== openedAt) close(); // fue a otra pantalla de Gavriel
    const rail = document.querySelector<HTMLElement>(RAIL);
    if (!rail || rail.querySelector(`.${NAV_CLASS}`)) return;
    if (hasKey === false) return;
    if (hasKey === null) {
      void Promise.all([configured(), baseUrl()]).then(([yes, url]) => {
        hasKey = yes;
        base = url;
        if (yes) scan();
      });
      return;
    }
    const model = [...rail.querySelectorAll<HTMLAnchorElement>('a[href]')].find((a) => !a.classList.contains('active'));
    const item = el('a', model?.className ?? 'app-rail-item relative');
    item.classList.remove('active');
    item.classList.add(NAV_CLASS);
    item.href = `${base}/mensajes`;
    item.setAttribute(ATTR.hint, '');
    item.setAttribute('aria-expanded', 'false');
    item.setAttribute('aria-label', 'Mensajería de Miguel');
    item.title = 'Mensajería (Miguel)';
    const icon = el('i', 'pi pi-comments');
    icon.setAttribute('aria-hidden', 'true');
    item.append(icon, el('span', 'app-rail-label', 'Mensajería'));
    item.addEventListener('click', (e) => {
      if (e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return; // otra pestaña, como cualquier enlace
      e.preventDefault();
      toggle();
    });
    rail.append(item);
  });

  return {
    setEnabled(on) {
      enabled = on;
      if (on && !stop) stop = watchDom(scan, { delayMs: 400, fallbackMs: 5000, name: 'miguel-menu' });
      else if (!on && stop) {
        stop();
        stop = null;
        close();
        navItem()?.remove();
      }
    },
    toggle,
    onKey,
    scan,
  };
}
