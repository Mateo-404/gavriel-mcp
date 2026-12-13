/**
 * «Mensajería» en el menú lateral de Gavriel (issue #42): abre un panel con la mensajería y la bitácora de Miguel.
 *  - Mensajes: canales y personas (con no leídos), los mensajes del elegido y un campo para escribir (Enter manda,
 *    Shift+Enter baja de línea). Al abrir un canal se marca como visto.
 *  - Bitácora: la hoja propia del día, para leerla y guardarla.
 * Todo con la clave personal del operador: lo que se escribe queda a su nombre en Miguel. Se consulta solo con el panel
 * abierto (cada 10 s); cerrado no pide nada. Esc lo cierra; el foco vuelve al botón del menú.
 */
import { ATTR } from '../shared/html-attrs';
import { type Canal, MIGUEL_KEY, ago, cleanMessage, parseCanales, parseHoja, parseMensajes } from '../shared/miguel';
import { miguel } from './miguel-client';
import { guard, watchDom } from './runtime';

const NAV_CLASS = 'gv-mgc-nav';
const POLL_MS = 10_000;

interface Deps {
  configured: () => Promise<boolean>;
  toast: (text: string) => void;
}

export interface MiguelChat {
  setEnabled: (on: boolean) => void;
  open: () => void;
  /** Para los tests. */
  scan: () => void;
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
};

const ICON =
  '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/></svg>';

export function createMiguelChat({ configured, toast }: Deps): MiguelChat {
  let enabled = false;
  let stop: (() => void) | null = null;
  let dialog: HTMLElement | null = null;
  let timer: number | undefined;
  let hasKey: boolean | null = null;
  let canal: string | null = null;
  let yo = '';
  let opener: HTMLElement | null = null;
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && MIGUEL_KEY in changes) hasKey = null; // se vuelve a mirar si cambia la clave
  });

  const close = (): void => {
    clearInterval(timer);
    timer = undefined;
    dialog?.remove();
    dialog = null;
    opener?.focus();
  };

  // --- Mensajes -------------------------------------------------------------------------------------------------------

  const renderList = (list: HTMLElement, canales: Canal[], onPick: (c: Canal) => void): void => {
    list.replaceChildren();
    for (const group of [canales.filter((c) => !c.persona), canales.filter((c) => c.persona)]) {
      if (!group.length) continue;
      list.append(el('h4', '', group[0]!.persona ? 'Personas' : 'Canales'));
      for (const c of group) {
        const b = el('button', 'gv-mgc-item');
        b.type = 'button';
        b.setAttribute('aria-current', String(c.id === canal));
        const name = el('span', 'gv-mgc-name', `${c.persona ? (c.enLinea ? '● ' : '○ ') : '# '}${c.nombre}`);
        b.append(name);
        if (c.noLeidos) b.append(el('span', 'gv-mgc-badge', String(c.noLeidos)));
        b.title = c.ultimo ? `${c.ultimo} · ${ago(c.ultimoEn)}` : c.nombre;
        b.addEventListener('click', () => onPick(c));
        list.append(b);
      }
    }
  };

  const loadMessages = async (feed: HTMLElement, id: string, markSeen: boolean): Promise<void> => {
    const r = await miguel('GET', `/api/mensajes/${id}`);
    if (canal !== id || !dialog) return;
    if (!r.ok) {
      feed.replaceChildren(el('p', 'gv-mg-warn', r.error ?? 'Miguel no responde.'));
      return;
    }
    const atBottom = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 40;
    feed.replaceChildren();
    for (const m of parseMensajes(r.data)) {
      const row = el('div', m.de === yo ? 'gv-mgc-msg gv-mgc-mine' : 'gv-mgc-msg');
      const head = el('div', 'gv-mgc-meta', `${m.de} · ${new Date(m.en).toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short' })}`);
      row.append(head, el('div', 'gv-mgc-text', m.texto));
      feed.append(row);
    }
    if (atBottom || markSeen) feed.scrollTop = feed.scrollHeight;
    if (markSeen) void miguel('POST', `/api/mensajes/${id}/visto`, {});
  };

  const messagesView = (body: HTMLElement): void => {
    const wrap = el('div', 'gv-mgc-chat');
    const list = el('nav', 'gv-mgc-list');
    list.setAttribute('aria-label', 'Canales y personas');
    const main = el('div', 'gv-mgc-main');
    const feed = el('div', 'gv-mgc-feed');
    feed.setAttribute('role', 'log');
    feed.setAttribute('aria-live', 'polite');
    const form = el('form', 'gv-mgc-form');
    const input = el('textarea');
    input.rows = 2;
    input.placeholder = 'Escribí un mensaje (Enter manda, Shift+Enter baja de línea)';
    input.setAttribute('aria-label', 'Mensaje');
    const send = el('button', 'gv-mg-btn', 'Enviar');
    send.type = 'submit';
    form.append(input, send);
    main.append(feed, form);
    wrap.append(list, main);
    body.replaceChildren(wrap);
    form.hidden = true;

    const refreshList = async (): Promise<void> => {
      const r = await miguel('GET', '/api/mensajes');
      if (!dialog) return;
      if (!r.ok) {
        list.replaceChildren(el('p', 'gv-mg-warn', r.error ?? 'Miguel no responde.'));
        return;
      }
      const parsed = parseCanales(r.data);
      yo = parsed.yo;
      renderList(list, parsed.canales, (c) => {
        canal = c.id;
        form.hidden = false;
        feed.replaceChildren(el('p', 'gv-mg-muted', 'Cargando…'));
        void loadMessages(feed, c.id, true).then(refreshList);
        input.focus();
      });
    };

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const text = cleanMessage(input.value);
      if (!text || !canal) return;
      send.disabled = true;
      void miguel('POST', `/api/mensajes/${canal}`, { texto: text }).then((r) => {
        send.disabled = false;
        if (!r.ok) return toast(r.error ?? 'No se pudo mandar.');
        input.value = '';
        if (canal) void loadMessages(feed, canal, true);
      });
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        form.requestSubmit();
      }
      e.stopPropagation(); // los atajos de Gavriel Tools no actúan mientras se escribe
    });

    void refreshList();
    clearInterval(timer);
    timer = window.setInterval(() => {
      if (document.hidden || !dialog) return;
      void refreshList();
      if (canal) void loadMessages(feed, canal, false);
    }, POLL_MS);
  };

  // --- Bitácora -------------------------------------------------------------------------------------------------------

  const logView = (body: HTMLElement): void => {
    clearInterval(timer);
    timer = undefined;
    body.replaceChildren(el('p', 'gv-mg-muted', 'Cargando la bitácora…'));
    void miguel('GET', '/api/mensajes/bitacora/hoja').then((r) => {
      if (!dialog) return;
      if (!r.ok) return body.replaceChildren(el('p', 'gv-mg-warn', r.error ?? 'Miguel no responde.'));
      const hoja = parseHoja(r.data);
      const form = el('form', 'gv-mgc-log');
      const label = el('label', '', `Tu bitácora del ${new Date(`${hoja.fecha}T12:00:00`).toLocaleDateString('es-AR')}`);
      const area = el('textarea');
      area.id = 'gv-mgc-hoja';
      label.htmlFor = area.id;
      area.value = hoja.texto;
      area.rows = 14;
      area.addEventListener('keydown', (e) => e.stopPropagation());
      const save = el('button', 'gv-mg-btn', 'Guardar');
      save.type = 'submit';
      const status = el('p', 'gv-mg-muted', hoja.actualizado ? `Guardada ${ago(hoja.actualizado)}` : 'Sin guardar todavía');
      status.setAttribute('role', 'status');
      if (hoja.trabadaPor && hoja.trabadaPor !== yo) status.textContent += ` · la está editando ${hoja.trabadaPor}`;
      form.append(label, area, save, status);
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        save.disabled = true;
        void miguel('PUT', `/api/mensajes/bitacora/hoja/${hoja.fecha}`, { texto: area.value }).then((w) => {
          save.disabled = false;
          status.textContent = w.ok ? 'Guardada recién' : (w.error ?? 'No se pudo guardar.');
        });
      });
      body.replaceChildren(form);
    });
  };

  const open = (): void => {
    if (dialog) return close();
    opener = document.querySelector<HTMLElement>(`.${NAV_CLASS}`);
    dialog = el('div', 'gv-mgc');
    dialog.setAttribute(ATTR.hint, '');
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'false');
    dialog.setAttribute('aria-label', 'Mensajería de Miguel');
    const head = el('div', 'gv-mg-head');
    const tabs = el('div', 'gv-mgc-tabs');
    tabs.setAttribute('role', 'tablist');
    const body = el('div', 'gv-mgc-body');
    const mk = (name: string, view: (b: HTMLElement) => void): HTMLButtonElement => {
      const t = el('button', 'gv-mgc-tab', name);
      t.type = 'button';
      t.setAttribute('role', 'tab');
      t.addEventListener('click', () => {
        tabs.querySelectorAll('[role="tab"]').forEach((x) => x.setAttribute('aria-selected', String(x === t)));
        view(body);
      });
      return t;
    };
    const msgTab = mk('Mensajes', messagesView);
    tabs.append(msgTab, mk('Bitácora', logView));
    const x = el('button', 'gv-mg-btn', 'Cerrar (Esc)');
    x.type = 'button';
    x.addEventListener('click', close);
    head.append(el('h2', '', 'Mensajería'), tabs, x);
    dialog.append(head, body);
    dialog.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        close();
      }
    });
    document.body.append(dialog);
    msgTab.click();
    msgTab.focus();
  };

  const scan = guard('miguel-mensajeria', (): void => {
    if (!enabled) return;
    const nav = document.querySelector<HTMLElement>('nav[aria-label="Navegación principal"]');
    if (!nav || nav.querySelector(`.${NAV_CLASS}`)) return;
    if (hasKey === false) return;
    if (hasKey === null) {
      void configured().then((yes) => {
        hasKey = yes;
        if (yes) scan();
      });
      return;
    }
    const links = [...nav.querySelectorAll<HTMLElement>('a[href]')];
    const model = links.find((a) => a.getAttribute('aria-current') !== 'page') ?? links[0];
    const b = el('button', `${model?.className ?? ''} ${NAV_CLASS}`.trim());
    b.type = 'button';
    b.setAttribute(ATTR.hint, '');
    b.setAttribute('aria-label', 'Mensajería de Miguel');
    b.title = 'Mensajería (Miguel)';
    b.innerHTML = ICON;
    b.addEventListener('click', open);
    (links.at(-1)?.parentElement === nav ? nav : links.at(-1)?.parentElement ?? nav).append(b);
  });

  return {
    setEnabled(on) {
      enabled = on;
      if (on && !stop) stop = watchDom(scan, { delayMs: 400, fallbackMs: 5000, name: 'miguel-menu' });
      else if (!on && stop) {
        stop();
        stop = null;
        close();
        document.querySelector(`.${NAV_CLASS}`)?.remove();
      }
    },
    open,
    scan,
  };
}
