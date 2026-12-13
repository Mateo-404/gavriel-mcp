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
import { type Draft, type SaveState, countWords, createLogSync } from '../shared/log-sync';
import { miguel, subscribeChanges } from './miguel-client';
import { guard, watchDom } from './runtime';

const NAV_CLASS = 'gv-mgc-nav';
const RAIL = 'nav[aria-label="Navegación principal"]';
/** Sin el aviso de Miguel (SSE) se consulta cada 15 s; con el aviso solo una vez cada 5 min por las dudas. */
const FALLBACK_MS = 15_000;
const SAFETY_TICKS = 20;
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
function inline(parent: HTMLElement, list: Inline[]): void {
  for (const x of list) {
    if (x.t !== 'chip') parent.append(x.t === 'text' ? x.v : el(x.t === 'b' ? 'strong' : 's', '', x.v));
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
    close();
    return true;
  };
  const onKeyListener = (e: KeyboardEvent): void => void onKey(e);

  function close(): void {
    if (!panel) return;
    runCleanups();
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

  const logView = (body: HTMLElement, fecha = ''): void => {
    body.replaceChildren(notice('Cargando la bitácora…'));
    void miguel('GET', `/api/mensajes/bitacora/hoja${fecha ? `?fecha=${fecha}` : ''}`).then(async (r) => {
      if (!panel || !body.isConnected) return;
      if (!r.ok) return void body.replaceChildren(notice(r.error ?? 'Miguel no responde.', 'warn'));
      const hoja = parseHoja(r.data);
      const old = hoja.fecha !== hoja.hoy;

      const wrap = el('section', 'gv-mgc-log');
      const head = el('header', 'gv-mgc-loghead');
      const longDate = (f: string): string => new Date(`${f}T12:00:00`).toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'long' });
      const days = el('select', 'gv-mgc-input gv-mgc-days');
      days.setAttribute('aria-label', 'Día de la bitácora');
      for (const f of hoja.fechas.length ? hoja.fechas : [hoja.fecha]) {
        const o = el('option', '', f === hoja.hoy ? `Hoy · ${longDate(f)}` : longDate(f));
        o.value = f;
        o.selected = f === hoja.fecha;
        days.append(o);
      }
      days.addEventListener('change', () => {
        void sync.flush().finally(() => {
          sync.stop();
          logView(body, days.value === hoja.hoy ? '' : days.value);
        });
      });
      const status = el('span', 'gv-mgc-muted gv-mgc-status');
      status.setAttribute('role', 'status');
      status.setAttribute('aria-live', 'polite');
      const words = el('span', 'gv-mgc-muted gv-mgc-words');
      const stamp = button('gv-mgc-btn', 'Hora', 'Agrega «HH:MM — » donde está el cursor (como en Miguel)');
      const save = button('gv-mgc-pri', 'Guardar', 'Guardar ya (Ctrl+S). Igual se guarda solo a los 2 s');
      const edit = button('gv-mgc-btn', 'Editar texto', 'Editar el texto completo (Markdown, como lo guarda Miguel)');
      edit.setAttribute('aria-pressed', 'false');
      const sendLink = el('a', 'gv-mgc-btn', hoja.enviada ? 'Enviada ✓' : 'Enviar en Miguel');
      sendLink.href = `${base}/mensajes`;
      sendLink.target = '_blank';
      sendLink.rel = 'noopener noreferrer';
      sendLink.title = hoja.enviada ? 'Ya se envió por mail (en Miguel)' : 'El envío por mail se hace en Miguel';
      head.append(days, status, words, edit, stamp, save, sendLink);
      // Anotar al final, con la hora (la forma de uso diaria: no hace falta tocar el resto de la hoja)
      const add = el('form', 'gv-mgc-add');
      const addInput = el('input', 'gv-mgc-input');
      addInput.placeholder = 'Anotar (se agrega al final con la hora) · Enter';
      addInput.setAttribute('aria-label', 'Anotar en la bitácora');
      const addBtn = el('button', 'gv-mgc-pri', 'Anotar');
      addBtn.type = 'submit';
      add.append(addInput, addBtn);
      const view = el('div', 'gv-mgc-doc');
      const area = el('textarea', 'gv-mgc-input gv-mgc-sheet');
      area.setAttribute('aria-label', `Bitácora del ${longDate(hoja.fecha)}`);
      area.spellcheck = true;
      area.lang = 'es';

      const STATE_TEXT = (st: SaveState): [string, boolean] =>
        st.kind === 'saving' ? ['Guardando…', false]
        : st.kind === 'ok' ? [`Guardada ${ago(st.at)}`, false]
        : st.kind === 'offline' ? ['Sin conexión con Miguel: queda guardada en esta PC y se sube sola', true]
        : st.kind === 'rejected' ? [`No se guardó: ${st.message} (queda en esta PC)`, true]
        : st.kind === 'locked' ? [`${st.message} · queda guardada en esta PC`, true]
        : ['Sin guardar todavía', false];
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
          const [text, warn] = STATE_TEXT(st);
          status.textContent = text;
          status.classList.toggle('gv-mgc-warn', warn);
        },
      });
      const opened = await sync.open(hoja);
      if (!panel || !body.isConnected) return sync.stop();
      area.value = opened.texto;

      const countNow = (): void => void (words.textContent = `${countWords(area.value)} palabras`);
      // Tildar una tarea en la hoja dibujada: cambia esa línea del texto y se guarda (como el editor de Miguel)
      const onTask = (line: number): void => {
        area.value = toggleTask(area.value, line);
        changed();
        paint();
      };
      const paint = (): void => view.replaceChildren(area.value.trim() ? renderMd(area.value, area.readOnly ? undefined : onTask) : notice('La hoja está vacía.'));
      const changed = (): void => {
        sync.write(area.value);
        countNow();
      };

      wrap.append(head);
      if (opened.recovered) wrap.append(notice('Se recuperó lo que escribiste sin conexión y se está subiendo a Miguel.'));
      if (hoja.trabadaPor) {
        wrap.append(notice(`Primero hay que enviar la bitácora del ${longDate(hoja.trabadaPor)} (en Miguel). Lo que escribas queda en esta PC hasta entonces.`, 'warn'));
      } else if (old && hoja.enviada) {
        area.readOnly = true; // hoja vieja ya enviada: solo se mira
        save.disabled = true;
      }
      area.hidden = true;
      stamp.hidden = true;
      wrap.append(add, view, area);
      body.replaceChildren(wrap);
      paint();
      countNow();
      if (area.readOnly) add.hidden = true;
      edit.addEventListener('click', () => {
        const editing = area.hidden;
        area.hidden = !editing;
        view.hidden = editing;
        stamp.hidden = !editing || area.readOnly;
        edit.setAttribute('aria-pressed', String(editing));
        edit.textContent = editing ? 'Ver' : 'Editar texto';
        if (editing) area.focus();
        else paint();
      });
      add.addEventListener('submit', (e) => {
        e.preventDefault();
        const text = addInput.value.trim();
        if (!text || area.readOnly) return;
        area.value = `${area.value.replace(/\s+$/, '')}\n${time(new Date().toISOString())} — ${text}\n`;
        addInput.value = '';
        changed();
        paint();
        view.scrollTop = view.scrollHeight;
        void sync.flush(); // lo anotado se sube ya
      });
      area.addEventListener('input', changed);
      area.addEventListener('keydown', (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
          e.preventDefault();
          void sync.flush();
        }
      });
      save.addEventListener('click', () => void sync.flush());
      stamp.addEventListener('click', () => {
        const at = area.selectionStart;
        const before = area.value.slice(0, at);
        area.setRangeText(`${before && !before.endsWith('\n') ? '\n' : ''}${time(new Date().toISOString())} — `, at, area.selectionEnd, 'end');
        area.focus();
        changed();
      });
      // Al ocultar la pestaña, al volver la red y al cerrar: se sube lo pendiente (lo local ya está a salvo)
      const onHide = (): void => {
        if (document.hidden && sync.dirty()) void sync.flush();
      };
      const onOnline = (): void => void sync.flush();
      document.addEventListener('visibilitychange', onHide);
      window.addEventListener('online', onOnline);
      cleanups.push(() => {
        document.removeEventListener('visibilitychange', onHide);
        window.removeEventListener('online', onOnline);
        void sync.flush();
        sync.stop();
      });
    });
  };


  const open = (): void => {
    const rail = document.querySelector<HTMLElement>(RAIL);
    const r = rail?.getBoundingClientRect();
    panel = el('section', 'gv-mgc');
    panel.setAttribute(ATTR.hint, '');
    panel.setAttribute('aria-label', 'Mensajería de Miguel');
    // Sobre el área de trabajo: a la derecha del menú y debajo de la barra superior (no los tapa)
    panel.style.setProperty('--gv-mgc-left', `${Math.round(r?.right ?? 0)}px`);
    panel.style.setProperty('--gv-mgc-top', `${Math.round(r?.top ?? 0)}px`);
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
