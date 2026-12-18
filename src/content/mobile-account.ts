/**
 * La cuenta en el celular (≤640 px), pensada para monitorear con una mano. Tres lugares, de izquierda a derecha, que se
 * recorren deslizando el dedo de lado (desde el medio de la pantalla: los bordes son el «atrás» de Android) o tocando el
 * indicador de arriba:
 *   Contactos  ←  Eventos  →  Cuenta (Datos · Bitácoras · Tickets)
 *  - Contactos: la llamada en curso con Cortar, «Ronda» (lo mismo que Alt+Enter) y cada contacto con su botón;
 *  - Eventos y Cuenta son las pestañas de Gavriel (se aprietan sus botones: no se pide nada nuevo a su servidor);
 *  - abajo, tres botones: WhatsApp, CERRAR en el centro (toque = rueda de plantillas; mantener = cierre de Gavriel con la
 *    resolución escrita a mano) y Llamar (abre Contactos; en llamada, corta);
 *  - cámaras: tirar hacia abajo desde el encabezado, el ícono del encabezado o girar el celular.
 * Llamar a un contacto usa el botón real de Gavriel (queda el registro «Teléfono»). Ninguna escritura nueva.
 */
import { type AccountSummary, asSummary } from '../shared/account-summary';
import { ASUM_REQUEST_EVENT, ASUM_RESULT_EVENT } from '../shared/constants';
import type { AccountData } from '../shared/gavriel-data';
import { createRpcClient } from '../shared/page-rpc';
import { ATTR } from '../shared/html-attrs';
import { MOBILE_QUERY } from './mobile-panel';
import { spaNavigate } from './round-return';

const ACCOUNT_PATH = '/monitoring-panel/account-analysis';

export interface MobileAccountDeps {
  accountId: () => string | null;
  account: (id: string) => AccountData | undefined;
  callContact: (position: number) => void;
  roundNext: () => void;
  /** Corta la llamada y detiene la ronda (cancela la cuenta regresiva: nadie más suena hasta tocar «Siguiente»). */
  roundStop?: () => void;
  /** ¿Hay una cuenta regresiva hacia el siguiente contacto? (la barra de la ronda se mantiene). */
  countdown?: () => boolean;
  /** Ronda de la cuenta: estado de cada contacto (1…N) y tilde para incluirlo o no. */
  round?: { status: (position: number) => 'off' | 'none' | 'once' | 'twice' | 'calling' | null; toggle: (position: number) => void };
  isCalling: () => boolean;
  hangUp: () => void;
  cameras: () => boolean;
  /** ¿Esta cuenta tiene video? Sin cámaras no se dibuja el ícono. */
  hasCameras?: () => boolean | undefined;
  /** «Poner en observación» (en la rueda de cierre): la intervención pasa a observación sin cerrarse. */
  observe?: (comment: string) => void;
  whatsapp: () => void;
  close: () => void;
  toast: (message: string) => void;
  /** Nombre del último contacto llamado en esta cuenta (para «En llamada con …»). */
  lastCalled?: (accountId: string) => string | null;
  /** Resumen de la cuenta leído del caché de la página (null si todavía no está). */
  summary?: (accountId: string) => Promise<AccountSummary | null>;
  /** Silencio del micrófono en la llamada (el mismo de Alt+M). */
  mute?: { toggle: () => Promise<boolean>; isMuted: () => boolean };
}

/** Contactos en orden de llamada (como los numera Gavriel: 1, 2, 3…). */
export const orderedContacts = (account: AccountData | undefined): AccountData['contacts'] =>
  [...(account?.contacts ?? [])].sort((a, b) => a.order - b.order);

/**
 * Lugares de la cuenta, de izquierda a derecha. «Cuenta» es UNA página propia que se desplaza (datos, equipos, zonas,
 * servicios, bitácoras y tickets), armada con lo que Gavriel ya tiene en su caché. Bitácoras y Tickets completos (para
 * escribir) son vistas de detalle de Gavriel que se abren desde ahí: deslizar o «‹ Cuenta» vuelve.
 */
export const PAGES = ['contactos', 'eventos', 'cuenta'] as const;
export type Page = (typeof PAGES)[number] | 'bitacoras' | 'tickets';
/** Deslizar: dedo hacia la izquierda (dx < 0) = el lugar de la derecha. En los extremos se queda; un detalle vuelve a Cuenta. */
export const nextPage = (current: Page, dx: number): Page => {
  if (current === 'bitacoras' || current === 'tickets') return dx > 0 ? 'cuenta' : current;
  const i = PAGES.indexOf(current) + (dx < 0 ? 1 : -1);
  return PAGES[Math.max(0, Math.min(PAGES.length - 1, i))] ?? current;
};

/** Cliente (mundo aislado) del resumen de la cuenta que arma la página con su caché (ver content/account-summary.ts). */
export function createAccountSummaryClient(): (accountId: string) => Promise<AccountSummary | null> {
  const call = createRpcClient<{ summary?: unknown }>({ request: ASUM_REQUEST_EVENT, result: ASUM_RESULT_EVENT }, 1500);
  return async (accountId) => asSummary((await call({ accountId }))?.summary);
}
/** ¿Fue un deslizamiento de lado? Largo, bien horizontal y no desde el borde (ahí está el «atrás» del sistema). */
export const isSideSwipe = (startX: number, dx: number, dy: number, width: number): boolean =>
  startX > 24 && startX < width - 24 && Math.abs(dx) > 70 && Math.abs(dx) > 2 * Math.abs(dy);

const GAVRIEL_TAB = { eventos: 'Eventos', bitacoras: 'Bitácoras', tickets: 'Tickets' } as const;
type GavrielPage = keyof typeof GAVRIEL_TAB;

const SVG = (paths: string): string =>
  `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
// Íconos de lucide (los mismos que usa Gavriel)
const ICONS = {
  eye: SVG('<path d="M2.06 12.35a1 1 0 0 1 0-.7 10.75 10.75 0 0 1 19.88 0 1 1 0 0 1 0 .7 10.75 10.75 0 0 1-19.88 0"/><circle cx="12" cy="12" r="3"/>'),
  eyeOff: SVG('<path d="M10.73 5.08a10.74 10.74 0 0 1 11.2 6.57 1 1 0 0 1 0 .7 10.75 10.75 0 0 1-1.44 2.49"/><path d="M14.08 14.16a3 3 0 0 1-4.24-4.24"/><path d="M17.48 17.5a10.75 10.75 0 0 1-15.42-5.15 1 1 0 0 1 0-.7 10.75 10.75 0 0 1 4.45-5.14"/><path d="m2 2 20 20"/>'),
  mic: SVG('<path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><path d="M12 19v3"/>'),
  micOff: SVG('<path d="m2 2 20 20"/><path d="M9 9v3a3 3 0 0 0 5.1 2.1"/><path d="M15 9.3V5a3 3 0 0 0-5.9-.8"/><path d="M19 10v2a7 7 0 0 1-.9 3.4"/><path d="M5 10v2a7 7 0 0 0 11.7 5.2"/><path d="M12 19v3"/>'),
  call: SVG('<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/>'),
  hangup: SVG('<path d="M10.68 13.31a16 16 0 0 0 3.41 2.6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7 2 2 0 0 1 1.72 2v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.42 19.42 0 0 1-3.33-2.67m-2.67-3.34a19.79 19.79 0 0 1-3.07-8.63A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91"/><line x1="22" x2="2" y1="2" y2="22"/>'),
  whatsapp: SVG('<path d="M7.9 20A9 9 0 1 0 4 16.1L2 22z"/>'),
  close: SVG('<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>'),
  back: SVG('<path d="m15 18-6-6 6-6"/>'),
  search: SVG('<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>'),
  cameras: SVG('<path d="m16 13 5.2 3.5a.5.5 0 0 0 .8-.4V7.9a.5.5 0 0 0-.8-.4L16 11"/><rect x="2" y="6" width="14" height="12" rx="2"/>'),
  round: SVG('<path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/>'),
  phone: SVG('<rect x="5" y="2" width="14" height="20" rx="2"/><path d="M12 18h.01"/>'),
  list: SVG('<path d="M3 5h.01M3 12h.01M3 19h.01M8 5h13M8 12h13M8 19h13"/>'),
};

const findButton = (doc: Document, label: string): HTMLButtonElement | undefined =>
  [...doc.querySelectorAll<HTMLButtonElement>('button')].find(
    (b) => !b.disabled && (b.getAttribute('aria-label') === label || (b.textContent?.trim() ?? '').startsWith(label)),
  );

export function installMobileAccount(deps: MobileAccountDeps, win: Window = window): { mount: () => void; back: () => boolean } {
  const doc = win.document;
  const root = doc.documentElement;
  const mq = win.matchMedia(MOBILE_QUERY);
  let bar: HTMLElement | null = null;
  let head: HTMLElement | null = null;
  let pane: HTMLElement | null = null;
  let headKey = '';
  let paneKey = '';
  let callBtn: HTMLButtonElement | null = null;
  let liveInfo: HTMLElement | null = null;
  let liveMute: (() => void) | null = null;
  let callPosted = false;
  let liveKey = '';
  let pickAt = 0;
  /** Lugar propio a la vista (tapa la página de Gavriel), o null = una pestaña de Gavriel. */
  let own: 'contactos' | 'cuenta' | null = null;
  let path = '';
  let summary: { id: string; data: AccountSummary | null; at: number } | null = null;
  let asking = false;
  let tries = 0;

  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] => {
    const node = doc.createElement(tag);
    node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const button = (className: string, label: string, icon: string, onClick: () => void, aria = label): HTMLButtonElement => {
    const b = el('button', className);
    b.type = 'button';
    b.setAttribute('aria-label', aria);
    b.innerHTML = icon; // íconos fijos de este archivo, nunca texto de la página
    if (label) b.append(el('span', '', label));
    b.addEventListener('click', (event) => {
      event.preventDefault();
      onClick();
    });
    return b;
  };
  const press = (label: string, missing: string): void => {
    const target = findButton(doc, label);
    if (target) target.click();
    else deps.toast(missing);
  };
  /** Marca un número con el softphone de Gavriel: su marcador, su campo «Número…» y su botón «Llamar». */
  const dialWithSoftphone = async (raw: string): Promise<void> => {
    const number = raw.replace(/[^\d+*#]/g, '');
    if (!number) return deps.toast('La cuenta no tiene un teléfono válido');
    const field = (): HTMLInputElement | null =>
      [...doc.querySelectorAll<HTMLInputElement>('input[placeholder^="Número"]')].find((i) => i.offsetParent !== null) ?? null;
    if (!field()) findButton(doc, 'Abrir softphone')?.click();
    let input = field();
    for (let i = 0; !input && i < 20; i++) {
      await new Promise((r) => win.setTimeout(r, 100));
      input = field();
    }
    if (!input) return deps.toast('No pude abrir el teléfono de Gavriel');
    // React escucha el valor por su propio setter: se usa el del prototipo y se avisa con «input»
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, number);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((r) => win.setTimeout(r, 50));
    const box = input.closest('.fixed') ?? doc;
    const call = [...box.querySelectorAll<HTMLButtonElement>('button')].find((b) => (b.getAttribute('aria-label') ?? b.textContent ?? '').trim() === 'Llamar');
    if (!call || call.disabled) return deps.toast('Número listo en el teléfono de Gavriel: tocá Llamar');
    call.click();
  };
  const onAccount = (): boolean => mq.matches && win.location.pathname.startsWith(ACCOUNT_PATH);
  const openCameras = (): void => {
    if (!deps.cameras()) press('Ver cámaras', 'Esta cuenta no tiene cámaras');
  };

  // ---- Lugar actual ----
  /** Pestaña de Gavriel activa (su botón de abajo, oculto, tiene el color «lavender»). */
  const gavrielPage = (): GavrielPage => {
    const active = [...doc.querySelectorAll<HTMLButtonElement>('nav.gv-scope button')].find((b) => /text-lavender/.test(b.className));
    const text = active?.textContent?.trim() ?? '';
    const hit = (Object.entries(GAVRIEL_TAB) as [GavrielPage, string][]).find(([, label]) => label === text);
    return hit?.[0] ?? 'eventos';
  };
  const currentPage = (): Page => own ?? gavrielPage();
  const go = (page: Page): void => {
    win.navigator.vibrate?.(8);
    if (page === 'contactos' || page === 'cuenta') {
      own = page;
    } else {
      own = null;
      // Solo los botones de Gavriel (su barra de abajo, oculta): los del indicador propio tienen el mismo texto
      const tab = [...doc.querySelectorAll<HTMLButtonElement>('nav.gv-scope button')].find((b) => b.textContent?.trim() === GAVRIEL_TAB[page]);
      if (!tab) return deps.toast(`${GAVRIEL_TAB[page]}: no está en esta pantalla`);
      if (!/text-lavender/.test(tab.className)) tab.click();
    }
    win.scrollTo({ top: 0 });
    win.requestAnimationFrame(mount);
  };

  // ---- Contactos (panel propio, a la izquierda) ----
  const buildPane = (): HTMLElement => {
    const box = el('section', 'gv-mpane');
    box.setAttribute('aria-label', 'Contactos');
    const id = deps.accountId();
    const list = orderedContacts(id ? deps.account(id) : undefined);
    let roundSlot = false;
    let nextIdx = -1; // el siguiente de la ronda: el primero sin llamar; si no hay, el primero llamado una vez
    if (deps.isCalling()) {
      const live = el('div', 'gv-mpane-live');
      const who = id ? deps.lastCalled?.(id) : null;
      live.append(el('span', 'gv-mpane-dot'), el('strong', '', who ? `En llamada con ${who}` : 'En llamada'));
      const ctrls = el('div', 'gv-mpane-ctrls');
      if (deps.mute) {
        const muted = deps.mute.isMuted();
        const m = button(`gv-mpane-mute${muted ? ' is-on' : ''}`, muted ? 'Activar micrófono' : 'Silenciar', muted ? ICONS.micOff : ICONS.mic, () =>
          void deps.mute!.toggle().then(() => { paneKey = ''; mount(); }),
        );
        m.setAttribute('aria-pressed', String(muted));
        ctrls.append(m);
      }
      ctrls.append(button('gv-mpane-hang', 'Cortar', ICONS.hangup, deps.hangUp));
      live.append(ctrls);
      box.append(live);
    } else {
      roundSlot = true;
    }
    if (list.length === 0) {
      box.append(
        el('p', 'gv-mpane-empty', id && deps.account(id) ? 'Esta cuenta no tiene contactos cargados. Probá con «Otros contactos» o el teléfono.' : 'Cargando contactos…'),
      );
    }
    // Cada contacto, en el orden de llamada (el número sí es una secuencia: es la ronda), como tarjeta de evento de Gavriel.
    // El nombre en negrita; el rol que Gavriel escribe entre paréntesis pasa a etiquetas («Tiene llaves» en ámbar, con llave);
    // el último llamado queda marcado en verde para no perder el hilo con los nervios.
    const ul = el('ul', 'gv-mpane-list');
    const last = id ? deps.lastCalled?.(id) ?? null : null;
    list.forEach((c, i) => {
      const { name, tags } = splitContact(c.name);
      const isLast = !!last && last.trim().toLowerCase() === c.name.trim().toLowerCase();
      const st = deps.round?.status(i + 1) ?? null;
      const li = el('li', `gv-mpane-row${isLast ? ' is-last' : ''}${st && st !== 'none' ? ` is-${st}` : ''}`);
      const num = el('span', 'gv-mpane-num', String(i + 1));
      num.setAttribute('aria-hidden', 'true');
      const text = el('div', 'gv-mpane-text');
      text.append(el('span', 'gv-mpane-name', name));
      if (tags.length || isLast) {
        const chips = el('span', 'gv-mpane-tags');
        if (isLast) chips.append(el('span', 'gv-mpane-tag is-last', 'Último llamado'));
        for (const t of tags) chips.append(el('span', `gv-mpane-tag${/llave/i.test(t) ? ' is-key' : ''}`, t));
        text.append(chips);
      }
      // Estado en la ronda: fuera (no se llama) o cuántas veces ya se lo llamó
      const roundTag = st === 'off' ? 'Fuera de la ronda' : st === 'once' ? 'Llamado 1 vez' : st === 'twice' ? 'Llamado 2 veces' : st === 'calling' ? 'Llamando…' : '';
      if (roundTag) {
        let chips = text.querySelector('.gv-mpane-tags');
        if (!chips) { chips = el('span', 'gv-mpane-tags'); text.append(chips); }
        chips.append(el('span', `gv-mpane-tag is-round is-${st}`, roundTag));
      }
      // Teléfono en su propio tono (más claro que la descripción: es lo que se dicta o se verifica)
      if (c.description) text.append(el('span', 'gv-mpane-desc', c.description));
      if (c.phone) text.append(el('span', 'gv-mpane-phone', c.phone));
      if (st === 'none' && nextIdx < 0) nextIdx = i;
      const included = st !== 'off';
      const pick = el('button', 'gv-mpane-pick');
      pick.type = 'button';
      pick.setAttribute('role', 'switch');
      pick.setAttribute('aria-checked', String(included));
      pick.setAttribute('aria-label', `${name}: ${included ? 'incluido' : 'fuera'} de la ronda de llamados. Tocar para cambiar`);
      pick.disabled = !deps.round || st === null;
      pick.addEventListener('click', () => {
        win.navigator.vibrate?.(8);
        deps.round?.toggle(i + 1);
        win.setTimeout(() => { paneKey = ''; mount(); }, 80);
      });
      pick.append(num, text);
      li.append(pick, button('gv-mpane-call', '', ICONS.call, () => deps.callContact(i + 1), `Llamar a ${name} (${i + 1})`));
      ul.append(li);
    });
    box.append(ul);
    // «Ronda» abajo de la lista (zona del pulgar) y diciendo a quién llama
    if (roundSlot) {
      if (nextIdx < 0) nextIdx = list.findIndex((_, i) => deps.round?.status(i + 1) === 'once');
      const who = nextIdx >= 0 ? splitContact(list[nextIdx]!.name).name : '';
      const round = button('gv-mpane-round', who ? `Ronda: llamar a ${nextIdx + 1} · ${who}` : 'Ronda: llamar al siguiente', ICONS.round, () => {
        deps.roundNext();
        go('eventos');
      });
      round.disabled = list.length === 0; // sin contactos no hay ronda posible
      if (box.contains(ul)) ul.after(round);
    }
    const tools = el('div', 'gv-mpane-tools');
    tools.append(
      button('gv-mpane-tool', 'Teléfono', ICONS.phone, () => press('Abrir softphone', 'Teléfono: no está en esta pantalla')),
      button('gv-mpane-tool', 'Otros contactos', ICONS.list, () => {
        pickAt = Date.now();
        root.setAttribute(ATTR.mobilePick, '');
        press('Elegir otro contacto', 'No hay otros contactos');
      }),
    );
    box.append(tools);
    return box;
  };

  // ---- Cuenta (página propia, a la derecha): todo en una sola página que se desplaza ----
  const section = (tone: string, title: string, count?: number, action?: [string, () => void]): HTMLElement => {
    const box = el('section', `gv-msum-sec is-${tone}`);
    const h = el('div', 'gv-msum-h');
    const t = el('h3', '', title);
    if (count !== undefined) t.append(el('span', 'gv-msum-count', String(count)));
    h.append(t);
    if (action) {
      const b = el('button', 'gv-msum-link', action[0]);
      b.type = 'button';
      b.addEventListener('click', action[1]);
      h.append(b);
    }
    box.append(h);
    return box;
  };
  const row = (main: string, sub = '', badge = ''): HTMLElement => {
    const li = el('li', 'gv-msum-row');
    const text = el('div', 'gv-msum-text');
    text.append(el('span', 'gv-msum-main', main));
    if (sub) text.append(el('span', 'gv-msum-sub', sub));
    li.append(text);
    if (badge) li.append(el('span', `gv-msum-badge is-${badge === 'Activo' || badge === 'Inactivo' ? badge.toLowerCase() : 'otro'}`, badge));
    return li;
  };
  const empty = (text: string): HTMLElement => el('p', 'gv-msum-empty', text);
  const buildSummary = (s: AccountSummary | null, account: AccountData | undefined): HTMLElement => {
    const box = el('div', 'gv-msum');
    box.setAttribute('aria-label', 'Datos de la cuenta');
    if (!s) {
      box.append(empty('Cargando los datos de la cuenta…'));
      return box;
    }
    // Datos: lo que se usa en una alarma primero (teléfono, quién instala y la jurisdicción)
    const datos = section('datos', 'Datos');
    const dl = el('dl', 'gv-msum-facts');
    const fact = (k: string, v: string, strong = false): void => {
      if (!v) return;
      dl.append(el('dt', '', k), el('dd', strong ? 'is-strong' : '', v));
    };
    // Clave y Contraclave: copia de lo que Gavriel ya dibuja en su tarjeta (oculta en el celular); se llena en paintKeys
    datos.append(el('div', 'gv-mkeys'));
    fact('Cuenta', [account?.name, account?.accountNumber].filter(Boolean).join(' · '));
    fact('Dirección', [account?.address, account?.city].filter(Boolean).join(', '), true);
    fact('Teléfono', s.phone);
    fact('Instaladora', s.installer);
    fact('Monitoreo', s.monitoring);
    fact('Jurisdicción', s.jurisdiction);
    datos.append(dl);
    if (s.note) datos.append(el('p', 'gv-msum-note', s.note));
    const acts = el('div', 'gv-msum-acts');
    if (s.phone) {
      // Con el teléfono de Gavriel (nunca un tel: del celular): abre su marcador, escribe el número y aprieta su «Llamar»
      const phone = s.phone;
      const tel = button('gv-msum-act is-main', 'Llamar a la cuenta', ICONS.call, () => void dialWithSoftphone(phone));
      acts.append(tel);
    }
    const where = [account?.address, account?.city].filter(Boolean).join(', ');
    const href = mapsUrl(s.lat, s.lng, where);
    if (href) {
      const map = el('a', 'gv-msum-act', 'Ver en el mapa');
      map.href = href;
      map.target = '_blank';
      map.rel = 'noopener';
      acts.append(map);
    }
    if (acts.childElementCount) datos.append(acts);
    box.append(datos);

    const eq = section('equipos', 'Equipos', s.devices.length);
    if (s.devices.length === 0) eq.append(empty('Sin equipos cargados'));
    else {
      const ul = el('ul', 'gv-msum-list');
      for (const d of s.devices) ul.append(row(d.name, [d.zone, d.serial].filter(Boolean).join(' · '), d.active ? 'Activo' : 'Inactivo'));
      eq.append(ul);
    }
    box.append(eq);

    if (s.zones.length) {
      const z = el('details', 'gv-msum-sec gv-msum-zones is-zonas');
      const sum = el('summary', 'gv-msum-h');
      const t = el('h3', '', 'Zonas');
      t.append(el('span', 'gv-msum-count', String(s.zones.length)));
      sum.append(t);
      const ul = el('ul', 'gv-msum-list');
      for (const zone of s.zones) ul.append(row(`${zone.code ? `${zone.code} · ` : ''}${zone.name || 'Sin nombre'}`));
      z.append(sum, ul);
      box.append(z);
    }

    const sv = section('servicios', 'Servicio técnico', s.services.length);
    if (s.services.length === 0) sv.append(empty('Sin servicios'));
    else {
      const ul = el('ul', 'gv-msum-list');
      for (const x of s.services.slice(0, 5)) ul.append(row(x.title, x.date, x.status));
      sv.append(ul);
    }
    box.append(sv);

    const nb = section('notas', 'Bitácoras', s.notes.length, ['Abrir ›', () => go('bitacoras')]);
    if (s.notes.length === 0) nb.append(empty('Sin bitácoras'));
    else {
      const ul = el('ul', 'gv-msum-list');
      for (const n of s.notes.slice(0, 3)) {
        const li = row([n.date, n.author].filter(Boolean).join(' · '), n.text);
        li.classList.add('is-note');
        ul.append(li);
      }
      nb.append(ul);
    }
    datos.after(nb); // Bitácoras segunda, justo después de los datos (pedido del usuario)

    box.append(section('tickets', 'Tickets', undefined, ['Abrir ›', () => go('tickets')]));
    return box;
  };

  // ---- Barra de abajo: WhatsApp · CERRAR · Llamar ----
  const openOtherClose = (): void => press('Cerrar intervención', 'No hay una intervención abierta');
  /** Motivo de la observación (Gavriel lo pide: «Comentario *»). Ventana propia, fuera de la rueda. */
  const askObservation = (): void => {
    doc.querySelector('.gv-mobs')?.remove();
    const back = el('div', 'gv-mobs');
    const card = el('div', 'gv-mobs-card');
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-modal', 'true');
    card.setAttribute('aria-label', 'Poner en observación');
    const text = doc.createElement('textarea');
    text.className = 'gv-mobs-text';
    text.rows = 4;
    text.maxLength = 2000;
    text.placeholder = 'Motivo de la observación…';
    const ok = el('button', 'gv-mobs-ok', 'Confirmar');
    ok.type = 'button';
    ok.disabled = true;
    const cancel = el('button', 'gv-mobs-cancel', 'Cancelar');
    cancel.type = 'button';
    const done = (): void => back.remove();
    text.addEventListener('input', () => (ok.disabled = text.value.trim() === ''));
    ok.addEventListener('click', () => {
      const comment = text.value.trim();
      if (!comment) return;
      done();
      deps.observe?.(comment);
    });
    cancel.addEventListener('click', done);
    back.addEventListener('click', (e) => e.target === back && done());
    const row = el('div', 'gv-mobs-row');
    row.append(cancel, ok);
    card.append(el('h2', 'gv-mobs-title', 'Poner en observación'), el('p', 'gv-mobs-hint', 'La intervención queda abierta, en observación. El motivo se guarda en la actividad.'), text, row);
    back.append(card);
    doc.body.append(back);
    text.focus();
  };

  const buildClose = (): HTMLButtonElement => {
    const b = button('gv-mbar-btn is-close', 'Cerrar', ICONS.close, () => {}, 'Cerrar intervención: tocar = plantillas, mantener = escribir la resolución');
    let timer = 0;
    let long = false;
    b.addEventListener('pointerdown', () => {
      long = false;
      timer = win.setTimeout(() => {
        long = true;
        win.navigator.vibrate?.(15);
        openOtherClose();
      }, 500);
    });
    for (const t of ['pointerup', 'pointerleave', 'pointercancel'] as const) b.addEventListener(t, () => win.clearTimeout(timer));
    b.addEventListener('contextmenu', (e) => e.preventDefault());
    b.addEventListener('click', () => {
      if (long) return void (long = false);
      deps.close();
      // En la rueda, al final: el cierre de Gavriel para escribir la resolución a mano
      const ring = doc.querySelector('.gv-wheel-ring');
      if (ring && findButton(doc, 'Cerrar intervención') && !ring.querySelector('.gv-wheel-other')) {
        const other = el('button', 'gv-wheel-other', 'Otro cierre (escribir la resolución)');
        other.type = 'button';
        other.addEventListener('click', () => {
          doc.querySelector<HTMLElement>('.gv-wheel')?.click(); // cierra la rueda (clic en el fondo)
          openOtherClose();
        });
        // Arriba de las plantillas (antes quedaban al final, pegadas a la barra del sistema, y parecían deshabilitadas)
        const extra = el('div', 'gv-wheel-extra');
        if (deps.observe) {
          const obs = el('button', 'gv-wheel-other gv-wheel-observe', 'Poner en observación');
          obs.type = 'button';
          obs.addEventListener('click', () => {
            doc.querySelector<HTMLElement>('.gv-wheel')?.click(); // cierra la rueda: sus teclas cierran la cuenta al instante
            askObservation();
          });
          extra.append(obs);
        }
        extra.append(other);
        ring.prepend(extra);
      }
    });
    return b;
  };
  const paintCall = (calling: boolean): void => {
    if (!callBtn) return;
    callBtn.classList.toggle('is-hangup', calling);
    callBtn.innerHTML = calling ? ICONS.hangup : ICONS.call;
    // «Ronda», no «Llamar»: este botón empieza la ronda de contactos (el marcador y la cuenta tienen su propio botón)
    callBtn.append(el('span', '', calling ? 'Cortar' : 'Ronda'));
    callBtn.setAttribute('aria-label', calling ? 'Cortar' : 'Empezar la ronda de llamados');
  };
  const buildBar = (): HTMLElement => {
    const nav = el('nav', 'gv-mbar');
    nav.setAttribute('aria-label', 'Acciones de la cuenta');
    // Llamar arranca la ronda (o sigue con el siguiente): mientras suena, esta barra se reemplaza por la de la llamada (abajo)
    callBtn = button('gv-mbar-btn is-call', '', '', () => deps.roundNext());
    paintCall(false);
    const idle = el('div', 'gv-mbar-idle');
    idle.append(button('gv-mbar-btn', 'WhatsApp', ICONS.whatsapp, deps.whatsapp), buildClose(), callBtn);
    const live = el('div', 'gv-mbar-live');
    liveInfo = el('div', 'gv-mlive-info');
    liveInfo.setAttribute('aria-live', 'polite');
    // Con los nervios se toca dos veces: un toque cada 900 ms (dos «Siguiente» seguidos saltaban un contacto)
    let lastLive = 0;
    const once = (fn: () => void) => () => {
      if (Date.now() - lastLive < 900) return;
      lastLive = Date.now();
      fn();
    };
    const paintMute = (b: HTMLElement): void => {
      const on = deps.mute?.isMuted() ?? false;
      if (b.getAttribute('aria-pressed') === String(on)) return; // sin cambios: no tocar el DOM en cada pasada
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-pressed', String(on));
      b.setAttribute('aria-label', on ? 'Activar micrófono' : 'Silenciar');
      b.innerHTML = on ? ICONS.micOff : ICONS.mic;
    };
    const muteBtn = button('gv-mlive-btn is-mute', 'Silenciar', ICONS.mic, () => {
      void deps.mute?.toggle().then(() => paintMute(muteBtn));
    }, 'Silenciar');
    if (!deps.mute) muteBtn.hidden = true;
    liveMute = () => paintMute(muteBtn);
    const stop = button('gv-mlive-btn is-stop', 'Detener', ICONS.hangup, once(() => (deps.roundStop ?? deps.hangUp)()), 'Cortar la llamada y detener la ronda');
    const nextBtn = button('gv-mlive-btn is-next', 'Siguiente', ICONS.call, once(() => deps.roundNext()), 'Cortar y llamar al siguiente contacto de la ronda');
    live.append(liveInfo, muteBtn, stop, nextBtn);
    nav.append(idle, live);
    return nav;
  };

  // ---- Encabezado: volver, nombre entero con número y candado, cámaras, buscar; debajo el indicador de lugares ----
  const buildHead = (account: AccountData | undefined): HTMLElement => {
    const box = el('section', 'gv-mhead');
    box.setAttribute('aria-label', 'Cuenta');
    const top = el('div', 'gv-mhead-top');
    top.append(button('gv-mhead-icon', '', ICONS.back, () => press('Volver a panel', 'Volver: no está en esta pantalla'), 'Volver al panel'));
    const info = el('div', 'gv-mhead-info');
    const name = el('h2', 'gv-mhead-name');
    // El número va al final del renglón del nombre, a la derecha; si no entra, baja al renglón de la clave (también a la derecha)
    name.append(el('span', 'gv-mhead-title', account?.name ?? ''), el('span', 'gv-mhead-num', account?.accountNumber ?? ''));
    // Número y candado van juntos (nunca el candado solo en un renglón): el candado entra en este grupo (miguel-lock.ts)
    const meta = el('span', 'gv-mhead-meta');
    // Abajo del nombre, una línea de estado: número · candado · dirección
    const where = [account?.address, account?.city].filter(Boolean).join(', ');
    const line2 = el('div', 'gv-mhead-addr');
    const key = el('button', 'gv-mhead-key');
    key.type = 'button';
    key.hidden = true;
    let keyHold = 0;
    let keyHeld = false;
    key.addEventListener('pointerdown', () => {
      keyHeld = false;
      keyHold = win.setTimeout(() => {
        keyHeld = true;
        const v = readKeys()[0]?.value;
        if (v && !/^[•*●]+$/.test(v)) void navigator.clipboard?.writeText(v).then(() => deps.toast('Clave copiada'), () => {});
        else deps.toast('Mostrá la clave para copiarla');
      }, 500);
    });
    for (const t of ['pointerup', 'pointercancel', 'pointerleave']) key.addEventListener(t, () => win.clearTimeout(keyHold));
    key.addEventListener('click', () => {
      if (keyHeld) return;
      readKeys()[0]?.eye?.click();
      win.setTimeout(mount, 60);
    });
    key.addEventListener('contextmenu', (e) => e.preventDefault());
    // Dos renglones tranquilos: número · candado · claves, y abajo la dirección entera (antes se apretaban en uno)
    meta.append(key);
    line2.append(meta);
    const line3 = el('div', 'gv-mhead-where', where || (account ? 'Sin dirección cargada' : 'Cargando…'));
    info.append(name, line2, line3);
    top.append(
      info,
      ...(deps.hasCameras?.() === false ? [] : [button('gv-mhead-icon', '', ICONS.cameras, openCameras, 'Cámaras (o tirá hacia abajo el encabezado)')]),
      button('gv-mhead-icon', '', ICONS.search, () => root.toggleAttribute(ATTR.mobileSearch), 'Buscar eventos'),
    );
    const tabs = el('div', 'gv-mtabs');
    tabs.setAttribute('role', 'tablist');
    for (const [page, label] of [['contactos', 'Contactos'], ['eventos', 'Eventos'], ['cuenta', 'Cuenta']] as const) {
      const t = el('button', 'gv-mtab', label);
      t.type = 'button';
      t.setAttribute('role', 'tab');
      t.dataset.page = page;
      t.addEventListener('click', () => go(page));
      tabs.append(t);
    }
    // En Bitácoras o Tickets completos (vista de Gavriel): una sola miga para volver a la página Cuenta
    const sub = el('div', 'gv-msub');
    const back = el('button', 'gv-msub-chip', '‹ Cuenta');
    back.type = 'button';
    back.addEventListener('click', () => go('cuenta'));
    sub.append(back, el('span', 'gv-msub-title'));
    box.append(top, tabs, sub);
    // Si el número no entra en el renglón del nombre, baja al de la clave (a la derecha), no a un renglón propio
    win.requestAnimationFrame(() => {
      const num = name.querySelector<HTMLElement>('.gv-mhead-num');
      const title = name.firstElementChild as HTMLElement | null;
      if (num && title && num.offsetTop > title.offsetTop + 4) line2.append(num);
    });
    return box;
  };
  const paintTabs = (): void => {
    if (!head) return;
    const page = currentPage();
    const main = page === 'bitacoras' || page === 'tickets' ? 'cuenta' : page;
    head.querySelectorAll<HTMLElement>('.gv-mtab').forEach((t) => {
      const on = t.dataset.page === main;
      if (t.getAttribute('aria-selected') !== String(on)) t.setAttribute('aria-selected', String(on));
    });
    const detail = page === 'bitacoras' || page === 'tickets';
    head.toggleAttribute('data-sub', detail);
    const title = head.querySelector('.gv-msub-title');
    const label = detail ? GAVRIEL_TAB[page] : '';
    if (title && title.textContent !== label) title.textContent = label;
  };

  // ---- Gestos ----
  let touch: { x: number; y: number; inHead: boolean } | null = null;
  // Eventos táctiles, no de puntero: en un celular real el navegador cancela el puntero (pointercancel) apenas el dedo
  // empieza a desplazar la página, y el gesto nunca terminaba. touchend llega siempre.
  doc.addEventListener('touchstart', (e) => {
    const p = e.touches[0];
    if (!onAccount() || !p || e.touches.length > 1) return void (touch = null);
    const t = e.target instanceof Element ? e.target : null;
    // No en la barra, ni en rueda, WhatsApp, cámaras o campos (ahí el dedo hace otra cosa)
    if (!t || t.closest('.gv-mbar, .gv-wheel, .gv-wa, input, textarea, [contenteditable], [role="dialog"]')) return void (touch = null);
    touch = { x: p.clientX, y: p.clientY, inHead: !!t.closest('.gv-mhead') };
  }, { passive: true });
  doc.addEventListener('touchend', (e) => {
    const p = e.changedTouches[0];
    if (!touch || !p) return;
    const dx = p.clientX - touch.x;
    const dy = p.clientY - touch.y;
    const start = touch;
    touch = null;
    if (start.inHead && dy > 70 && dy > 2 * Math.abs(dx)) return openCameras(); // tirar el encabezado hacia abajo
    if (isSideSwipe(start.x, dx, dy, win.innerWidth)) {
      const next = nextPage(currentPage(), dx);
      if (next !== currentPage()) go(next);
    }
  });
  doc.addEventListener('touchcancel', () => (touch = null));
  doc.addEventListener('keydown', (e) => {
    if (own && onAccount() && e.key === 'Escape') {
      e.stopPropagation();
      go('eventos');
    }
  }, true);

  const teardown = (): void => {
    if (callPosted) {
      callPosted = false; // fuera de la cuenta no se sigue la llamada: se suelta el sensor de proximidad
      (win as unknown as { ReactNativeWebView?: { postMessage: (m: string) => void } }).ReactNativeWebView?.postMessage(JSON.stringify({ type: 'call', on: false }));
    }
    bar?.remove();
    head?.remove();
    pane?.remove();
    bar = head = pane = callBtn = null;
    headKey = paneKey = '';
    own = null;
    root.removeAttribute(ATTR.mobileSearch);
    root.removeAttribute(ATTR.mobileContacts);
  };

  /** Pide el resumen al caché de la página; si todavía no está (Gavriel lo está bajando), reintenta. Nunca más de uno a la vez. */
  const askSummary = (id: string): void => {
    if (asking || !deps.summary) return;
    if (summary?.id === id && summary.data && Date.now() - summary.at < 30_000) return;
    asking = true;
    void deps.summary(id).catch(() => null).then((data) => {
      asking = false;
      tries = data ? 0 : summary?.id === id ? tries + 1 : 1;
      if (deps.accountId() !== id) return;
      const changed = JSON.stringify(data) !== JSON.stringify(summary?.id === id ? summary.data : undefined);
      summary = { id, data: data ?? (summary?.id === id ? summary.data : null), at: data ? Date.now() : 0 };
      if (changed) paneKey = '';
      // Reintento con espera creciente y tope: si Gavriel no lo trae en ~1 min, no se insiste más (se vuelve a pedir al reabrir la cuenta)
      if (!data && own === 'cuenta' && tries < 8) win.setTimeout(() => own === 'cuenta' && askSummary(id), Math.min(8000, 1000 * tries));
      mount();
    });
  };

  /**
   * Clave y Contraclave en Datos: se copia el TEXTO que Gavriel ya muestra en su tarjeta «Localización y contacto»
   * (`.account-analysis-contacts-grid`, oculta en el celular), no se lee `account-secrets` ni ningún caché. El ojo aprieta el
   * ojo de Gavriel: mostrar u ocultar la clave sigue siendo cosa de Gavriel.
   */
  const readKeys = () =>
    [...doc.querySelectorAll('.account-analysis-contacts-grid > div')].slice(0, 2).map((it) => {
      const parsed = splitKey(it.querySelector('span')?.textContent ?? '');
      const eye = it.querySelector<HTMLButtonElement>('button[aria-label]');
      return { ...parsed, eye, shown: eye ? /ocultar/i.test(eye.getAttribute('aria-label') ?? '') : null };
    });

  /**
   * La clave en el encabezado (un chip chico junto al número): es lo que más se mira en la llamada y estaba en la 3.ª pestaña.
   * Tocar = el ojo de Gavriel (mostrar/ocultar); mantener apretado = copiar. Solo la Clave (la Contraclave queda en «Cuenta»).
   */
  const paintHeadKey = (): void => {
    const chip = head?.querySelector<HTMLButtonElement>('.gv-mhead-key');
    if (!chip) return;
    const keys = readKeys().filter((x) => x.value && x.value !== '-');
    const k = keys[0];
    const has = !!k;
    const sig = keys.map((x) => `${x.label}|${x.value}|${x.shown}`).join('/');
    if (chip.dataset.sig === sig) return;
    chip.dataset.sig = sig;
    chip.hidden = !has;
    if (!has) return;
    // Clave y, si la cuenta la tiene, Contraclave: etiqueta tenue + valor (sin recuadro ni color: se lee sin gritar)
    chip.replaceChildren(...keys.flatMap((x, i) => [el('span', 'gv-mhead-key-label', i === 0 ? 'Clave' : 'Contraclave'), el('strong', 'gv-mhead-key-value', x.value)]));
    chip.setAttribute('aria-label', `${keys.map((x, i) => `${i === 0 ? 'Clave' : 'Contraclave'} ${x.value}`).join(', ')}. Tocá para ${k.shown ? 'ocultar' : 'mostrar'}; mantené apretado para copiar la clave`);
  };

  const paintKeys = (box: HTMLElement): void => {
    const slot = box.querySelector<HTMLElement>('.gv-mkeys');
    if (!slot) return;
    const data = readKeys();
    const sig = JSON.stringify(data.map((d) => [d.label, d.value, d.shown]));
    if (slot.dataset.sig === sig) return;
    slot.dataset.sig = sig;
    slot.replaceChildren();
    slot.hidden = data.length === 0;
    for (const d of data) {
      const tile = el('div', 'gv-mkey');
      tile.append(el('span', 'gv-mkey-label', d.label), el('strong', `gv-mkey-value${d.value && d.value !== '-' ? '' : ' is-empty'}`, d.value || '-'));
      if (d.eye) {
        const b = el('button', 'gv-mkey-eye');
        b.type = 'button';
        b.setAttribute('aria-label', d.shown ? `Ocultar ${d.label.toLowerCase()}` : `Mostrar ${d.label.toLowerCase()}`);
        b.innerHTML = d.shown ? ICONS.eyeOff : ICONS.eye;
        const eye = d.eye;
        b.addEventListener('click', () => {
          eye.click();
          win.setTimeout(mount, 60);
        });
        tile.append(b);
      }
      slot.append(tile);
    }
  };

  /** Cada categoría del cierre con su color (los de la rueda de plantillas): 22 verde, 21 azul, 90 naranja; avisos a 911 (01–11) rojo; 89 violeta. */
  const CAT_COLOR = (code: number): string | null =>
    code === 22 ? '#009e73' : code === 21 ? '#56b4e9' : code === 90 ? '#e69f00' : code === 89 ? '#cc79a7' : code >= 1 && code <= 11 ? '#d55e00' : null;
  const paintCategories = (): void => {
    for (const opt of doc.querySelectorAll<HTMLElement>('[role="listbox"] [role="option"]:not([style*="--gv-cat"])')) {
      const m = /^\s*(\d{1,2})\b/.exec(opt.textContent ?? '');
      const color = m ? CAT_COLOR(Number(m[1])) : null;
      opt.style.setProperty('--gv-cat', color ?? 'transparent'); // también marca la opción como ya pintada
    }
  };

  /** «Cargar más eventos» nunca se toca a mano: apenas está cerca de la pantalla se aprieta solo (una vez cada 1,5 s, hasta que no aparezca). */
  let lastMore = 0;
  const autoLoadMore = (): void => {
    if (!mq.matches || !onAccount() || doc.hidden || Date.now() - lastMore < 1500) return;
    const more = [...doc.querySelectorAll<HTMLButtonElement>('.account-analysis-page button, main button')].find((x) => x.textContent?.trim() === 'Cargar más eventos');
    // Tope: más allá de 200 eventos el historial crece sin fin en memoria; desde ahí el botón queda para tocarlo a mano
    if (!more || more.disabled || doc.querySelectorAll('.account-analysis-event-item').length >= 200) return;
    const r = more.getBoundingClientRect();
    if (r.height === 0 || r.top > win.innerHeight + 700) return;
    lastMore = Date.now();
    more.click();
  };
  let scrollTimer = 0;
  win.addEventListener('scroll', () => {
    if (scrollTimer) return;
    scrollTimer = win.setTimeout(() => {
      scrollTimer = 0;
      autoLoadMore();
    }, 150);
  }, { passive: true, capture: true }); // en captura: Gavriel desplaza un contenedor interno, no la ventana

  const mount = (): void => {
    if (win.location.pathname + win.location.search !== path) {
      path = win.location.pathname + win.location.search;
      own = null; // cada cuenta abre en Eventos
    }
    if (!onAccount()) return teardown();
    if (!bar?.isConnected) {
      bar = buildBar();
      doc.body.append(bar);
    }
    paintCategories();
    autoLoadMore();
    if (root.hasAttribute(ATTR.mobilePick) && Date.now() - pickAt > 1500 && !doc.querySelector('[role="menu"]')) root.removeAttribute(ATTR.mobilePick);
    const calling = deps.isCalling();
    // App del celular: avisa cuando empieza/termina una llamada (sensor de proximidad: pantalla apagada contra la oreja)
    if (calling !== callPosted) {
      callPosted = calling;
      const host = (win as unknown as { ReactNativeWebView?: { postMessage: (m: string) => void } }).ReactNativeWebView;
      host?.postMessage(JSON.stringify({ type: 'call', on: calling }));
    }
    // Barra de la ronda: con una llamada en curso (o pasando al siguiente) muestra a quién se llama
    const liveNow = calling || (deps.countdown?.() ?? false);
    if (bar && bar.hasAttribute('data-live') !== liveNow) bar.toggleAttribute('data-live', liveNow);
    if (liveNow && liveInfo) {
      liveMute?.(); // el silencio puede cambiar por otro lado (Alt+M, la ronda): el botón lo refleja
      const aid = deps.accountId();
      const who = aid ? deps.lastCalled?.(aid) ?? null : null;
      const c = aid && who ? orderedContacts(deps.account(aid)).find((x) => x.name.trim().toLowerCase() === who.trim().toLowerCase()) : undefined;
      const k = `${who}|${c?.phone}|${calling}`;
      if (k !== liveKey) {
        liveKey = k;
        liveInfo.replaceChildren(
          el('span', 'gv-mlive-state', calling ? 'En llamada' : 'Pasando al siguiente…'),
          el('strong', 'gv-mlive-name', who ? splitContact(who).name : '…'),
          ...[c?.description, c?.phone].filter(Boolean).map((t) => el('span', 'gv-mlive-sub', String(t))),
        );
      }
    }
    if (callBtn && callBtn.classList.contains('is-hangup') !== calling) paintCall(calling);
    const page = doc.querySelector('.account-analysis-page');
    const id = deps.accountId();
    if (!page || !id) return;
    const account = deps.account(id);
    const key = `${id}:${account?.name ?? ''}:${account?.address ?? ''}:${deps.hasCameras?.() ?? ''}`;
    if (!(head?.isConnected && key === headKey && head.parentElement === page.parentElement)) {
      head?.remove();
      head = buildHead(account);
      headKey = key;
      page.before(head);
    }
    paintTabs();
    // Lugar propio (Contactos o Cuenta): tapa la página de Gavriel; se rehace si cambia lo que muestra
    const open = own !== null;
    if (root.hasAttribute(ATTR.mobileContacts) !== open) root.toggleAttribute(ATTR.mobileContacts, open);
    if (own === 'cuenta') askSummary(id);
    const sum = summary?.id === id ? summary.data : null;
    const pKey =
      own === 'contactos'
        ? `c:${id}:${account?.contacts.length ?? -1}:${calling}:${deps.lastCalled?.(id) ?? ''}:${(account?.contacts ?? []).map((_, i) => deps.round?.status(i + 1)?.[0] ?? '-').join('')}`
        : `s:${id}:${sum ? 1 : 0}:${account?.address ?? ''}`;
    if (!open) {
      pane?.remove();
      pane = null;
      paneKey = '';
    } else if (!pane?.isConnected || pKey !== paneKey) {
      pane?.remove();
      pane = own === 'contactos' ? buildPane() : buildSummary(sum, account);
      paneKey = pKey;
      page.before(pane);
    }
    if (own === 'cuenta' && pane) paintKeys(pane);
    paintHeadKey();
    // Color de cada evento (la franja izquierda que dibuja Gavriel) en --gv-ev, para teñir más el fondo desde el CSS
    if (own === null) {
      for (const ev of doc.querySelectorAll<HTMLElement>('.account-analysis-event-item:not([style*="--gv-ev"])')) {
        const c = ev.style.borderLeftColor || ev.style.borderColor.split(' ').pop() || '';
        if (c) ev.style.setProperty('--gv-ev', c);
      }
    }
  };
  mq.addEventListener('change', mount);
  // «Cerrar intervención» de Gavriel (después de escribir la resolución): al cerrarse bien, al panel en la pestaña Nuevo, que
  // es lo que sigue. Solo si la ventana desaparece (se cerró); si Gavriel marca un error, queda abierta y no se navega.
  doc.addEventListener('click', (e) => {
    if (!onAccount()) return;
    const b = e.target instanceof Element ? e.target.closest('button') : null;
    const dialog = b?.closest('[role="dialog"], [role="alertdialog"]');
    if (!b || !dialog || !/^cerrar intervenci[oó]n$/i.test((b.textContent ?? '').trim())) return;
    const from = win.location.pathname + win.location.search;
    let tries = 0;
    const check = (): void => {
      if (++tries > 40) return; // 10 s sin cerrarse: algo falló, se deja como está
      if (dialog.isConnected) return void win.setTimeout(check, 250);
      try {
        win.sessionStorage.setItem('gv-mobile-tab', '0'); // Nuevo (primera columna de Gavriel)
      } catch {
        /* sin almacenamiento: abre en la última elegida */
      }
      if (win.location.pathname + win.location.search === from) spaNavigate('/monitoring-panel');
    };
    win.setTimeout(check, 250);
  }, true);
  // (Girar el teléfono ya no abre las cámaras: se disparaba solo con el teléfono acostado o en el bolsillo)
  /** Botón «atrás» del teléfono: cierra la búsqueda o vuelve a Eventos desde Contactos, Cuenta, Bitácoras o Tickets. */
  const back = (): boolean => {
    if (!mq.matches || !onAccount()) return false;
    if (root.hasAttribute(ATTR.mobileSearch)) {
      root.removeAttribute(ATTR.mobileSearch);
      return true;
    }
    if (currentPage() === 'eventos') return false;
    go('eventos');
    return true;
  };
  return { mount, back };
}

/** «Clave: 1234» → etiqueta y valor (el valor puede tener espacios o «:»). */
export function splitKey(text: string): { label: string; value: string } {
  const t = text.replace(/\s+/g, ' ').trim();
  const at = t.indexOf(':');
  return at < 0 ? { label: t || 'Clave', value: '' } : { label: t.slice(0, at).trim(), value: t.slice(at + 1).trim() };
}

/**
 * Enlace de Google Maps: con las coordenadas de Gavriel, el pin exacto (la app de Maps en el celular lo abre ahí); sin
 * coordenadas, la búsqueda por dirección. Null si no hay ninguna de las dos.
 */
export function mapsUrl(lat: number | null, lng: number | null, address: string): string | null {
  if (lat !== null && lng !== null) return `https://www.google.com/maps/search/?api=1&query=${lat.toFixed(6)},${lng.toFixed(6)}`;
  return address ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}` : null;
}

/** «FABIÁN FICTICIO (Dueño - Tiene llaves)» → nombre y etiquetas del rol que Gavriel escribe entre paréntesis. */
export function splitContact(full: string): { name: string; tags: string[] } {
  const m = /^(.*?)\s*\(([^()]*)\)\s*$/.exec(full.trim());
  if (!m || !m[1]) return { name: full.trim(), tags: [] };
  const tags = m[2]!.split(/\s+-\s+|\s*[,/]\s*/).map((t) => t.trim()).filter(Boolean).slice(0, 4);
  return { name: m[1], tags: tags.map((t) => t.charAt(0).toUpperCase() + t.slice(1)) };
}
