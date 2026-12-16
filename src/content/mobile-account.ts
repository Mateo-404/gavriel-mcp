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
import type { AccountData } from '../shared/gavriel-data';
import { ATTR } from '../shared/html-attrs';
import { MOBILE_QUERY } from './mobile-panel';

const ACCOUNT_PATH = '/monitoring-panel/account-analysis';

export interface MobileAccountDeps {
  accountId: () => string | null;
  account: (id: string) => AccountData | undefined;
  callContact: (position: number) => void;
  roundNext: () => void;
  isCalling: () => boolean;
  hangUp: () => void;
  cameras: () => boolean;
  whatsapp: () => void;
  close: () => void;
  toast: (message: string) => void;
  /** Nombre del último contacto llamado en esta cuenta (para «En llamada con …»). */
  lastCalled?: (accountId: string) => string | null;
}

/** Contactos en orden de llamada (como los numera Gavriel: 1, 2, 3…). */
export const orderedContacts = (account: AccountData | undefined): AccountData['contacts'] =>
  [...(account?.contacts ?? [])].sort((a, b) => a.order - b.order);

/**
 * Lugares de la cuenta, de izquierda a derecha. Los cinco últimos van bajo «Cuenta» en UN solo nivel de chips: Gavriel los
 * tiene anidados en tres niveles (Datos Básicos | Contactos y dispositivos → Servicios | Dispositivos | Contactos); la
 * extensión aprieta esos botones en orden y oculta sus barras. Sus contactos no se muestran: están en «Contactos».
 */
export const PAGES = ['contactos', 'eventos', 'datos', 'equipos', 'servicios', 'bitacoras', 'tickets'] as const;
type CuentaSub = 'datos' | 'equipos' | 'servicios';
const INNER: Record<CuentaSub, string[]> = {
  datos: ['Datos Básicos'],
  equipos: ['Contactos y dispositivos', 'Dispositivos'],
  servicios: ['Contactos y dispositivos', 'Servicios'],
};
export type Page = (typeof PAGES)[number];
/** Deslizar: dedo hacia la izquierda (dx < 0) = el lugar de la derecha. En los extremos se queda. */
export const nextPage = (current: Page, dx: number): Page => {
  const i = PAGES.indexOf(current) + (dx < 0 ? 1 : -1);
  return PAGES[Math.max(0, Math.min(PAGES.length - 1, i))] ?? current;
};
/** ¿Fue un deslizamiento de lado? Largo, bien horizontal y no desde el borde (ahí está el «atrás» del sistema). */
export const isSideSwipe = (startX: number, dx: number, dy: number, width: number): boolean =>
  startX > 24 && startX < width - 24 && Math.abs(dx) > 70 && Math.abs(dx) > 2 * Math.abs(dy);

const GAVRIEL_TAB: Record<Exclude<Page, 'contactos'>, string> = {
  eventos: 'Eventos',
  datos: 'Cuenta',
  equipos: 'Cuenta',
  servicios: 'Cuenta',
  bitacoras: 'Bitácoras',
  tickets: 'Tickets',
};
const isCuentaSub = (p: Page): p is CuentaSub => p === 'datos' || p === 'equipos' || p === 'servicios';

const SVG = (paths: string): string =>
  `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
// Íconos de lucide (los mismos que usa Gavriel)
const ICONS = {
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

export function installMobileAccount(deps: MobileAccountDeps, win: Window = window): { mount: () => void } {
  const doc = win.document;
  const root = doc.documentElement;
  const mq = win.matchMedia(MOBILE_QUERY);
  const landscape = win.matchMedia('(orientation: landscape)');
  let bar: HTMLElement | null = null;
  let head: HTMLElement | null = null;
  let pane: HTMLElement | null = null;
  let headKey = '';
  let paneKey = '';
  let callBtn: HTMLButtonElement | null = null;
  let contactsOpen = false;
  let path = '';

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
  const onAccount = (): boolean => mq.matches && win.location.pathname.startsWith(ACCOUNT_PATH);
  const openCameras = (): void => {
    if (!deps.cameras()) press('Ver cámaras', 'Esta cuenta no tiene cámaras');
  };

  // ---- Lugar actual ----
  /** Pestaña de Gavriel activa (su botón de abajo, oculto, tiene el color «lavender»). */
  let cuentaSub: CuentaSub = 'datos';
  const gavrielPage = (): Page => {
    const active = [...doc.querySelectorAll<HTMLButtonElement>('nav.gv-scope button')].find((b) => /text-lavender/.test(b.className));
    const text = active?.textContent?.trim() ?? '';
    if (text === 'Cuenta') return cuentaSub;
    const hit = (Object.entries(GAVRIEL_TAB) as [Exclude<Page, 'contactos'>, string][]).find(([, label]) => label === text);
    return hit?.[0] ?? 'eventos';
  };
  const currentPage = (): Page => (contactsOpen ? 'contactos' : gavrielPage());
  /** Botón de las pestañas de la columna «Cuenta» de Gavriel con ese texto exacto (aunque su barra esté oculta por los chips). */
  const innerButton = (label: string): HTMLButtonElement | undefined =>
    [...doc.querySelectorAll<HTMLButtonElement>('.account-analysis-grid > :not(.hidden) button')].find((b) => b.textContent?.trim() === label);
  const tick = (): Promise<void> => new Promise((r) => win.setTimeout(r, 60));
  const go = async (page: Page): Promise<void> => {
    win.navigator.vibrate?.(8);
    if (page === 'contactos') {
      contactsOpen = true;
      return void win.requestAnimationFrame(mount);
    }
    contactsOpen = false;
    // Solo los botones de Gavriel (su barra de abajo, oculta): los del indicador propio tienen el mismo texto
    const tab = [...doc.querySelectorAll<HTMLButtonElement>('nav.gv-scope button')].find((b) => b.textContent?.trim() === GAVRIEL_TAB[page]);
    if (!/text-lavender/.test(tab?.className ?? '')) {
      if (!tab) return deps.toast(`${GAVRIEL_TAB[page]}: no está en esta pantalla`);
      tab.click();
      await tick();
    }
    if (isCuentaSub(page)) {
      cuentaSub = page;
      for (const label of INNER[page]) {
        const b = innerButton(label);
        if (b?.getAttribute('role') === 'tab') {
          // Pestañas de Radix: se activan al apretar (mousedown), no con click
          b.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }));
        } else b?.click();
        await tick();
      }
    }
    win.scrollTo({ top: 0 });
    mount();
  };

  // ---- Contactos (panel propio, a la izquierda) ----
  const buildPane = (): HTMLElement => {
    const box = el('section', 'gv-mpane');
    box.setAttribute('aria-label', 'Contactos');
    const id = deps.accountId();
    const list = orderedContacts(id ? deps.account(id) : undefined);
    if (deps.isCalling()) {
      const live = el('div', 'gv-mpane-live');
      const who = id ? deps.lastCalled?.(id) : null;
      live.append(el('span', 'gv-mpane-dot'), el('strong', '', who ? `En llamada con ${who}` : 'En llamada'));
      live.append(button('gv-mpane-hang', 'Cortar', ICONS.hangup, deps.hangUp));
      box.append(live);
    } else {
      const round = button('gv-mpane-round', 'Ronda: llamar al siguiente', ICONS.round, () => {
        deps.roundNext();
        void go('eventos');
      });
      box.append(round);
    }
    if (list.length === 0) {
      box.append(el('p', 'gv-mpane-empty', id && deps.account(id) ? 'Esta cuenta no tiene contactos cargados.' : 'Cargando contactos…'));
    }
    const ul = el('ul', 'gv-mpane-list');
    list.forEach((c, i) => {
      const li = el('li', 'gv-mpane-row');
      const text = el('div', 'gv-mpane-text');
      text.append(el('span', 'gv-mpane-name', `${i + 1}. ${c.name}`));
      if (c.description) text.append(el('span', 'gv-mpane-desc', c.description));
      li.append(text, button('gv-mpane-call', '', ICONS.call, () => deps.callContact(i + 1), `Llamar a ${c.name}`));
      ul.append(li);
    });
    box.append(ul);
    const tools = el('div', 'gv-mpane-tools');
    tools.append(
      button('gv-mpane-tool', 'Teléfono', ICONS.phone, () => press('Abrir softphone', 'Teléfono: no está en esta pantalla')),
      button('gv-mpane-tool', 'Otros contactos', ICONS.list, () => press('Elegir otro contacto', 'No hay otros contactos')),
    );
    box.append(tools);
    return box;
  };

  // ---- Barra de abajo: WhatsApp · CERRAR · Llamar ----
  const openOtherClose = (): void => press('Cerrar intervención', 'No hay una intervención abierta');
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
        ring.append(other);
      }
    });
    return b;
  };
  const paintCall = (calling: boolean): void => {
    if (!callBtn) return;
    callBtn.classList.toggle('is-hangup', calling);
    callBtn.innerHTML = calling ? ICONS.hangup : ICONS.call;
    callBtn.append(el('span', '', calling ? 'Cortar' : 'Llamar'));
    callBtn.setAttribute('aria-label', calling ? 'Cortar' : 'Llamar: ver contactos y ronda');
  };
  const buildBar = (): HTMLElement => {
    const nav = el('nav', 'gv-mbar');
    nav.setAttribute('aria-label', 'Acciones de la cuenta');
    callBtn = button('gv-mbar-btn is-call', '', '', () => (deps.isCalling() ? deps.hangUp() : void go(contactsOpen ? 'eventos' : 'contactos')));
    paintCall(false);
    nav.append(button('gv-mbar-btn', 'WhatsApp', ICONS.whatsapp, deps.whatsapp), buildClose(), callBtn);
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
    name.append(el('span', '', account?.name ?? ''));
    if (account?.accountNumber) name.append(el('span', 'gv-mhead-num', account.accountNumber));
    const where = [account?.address, account?.city].filter(Boolean).join(', ');
    info.append(name, el('div', 'gv-mhead-addr', where || (account ? 'Sin dirección cargada' : 'Cargando…')));
    top.append(
      info,
      button('gv-mhead-icon', '', ICONS.cameras, openCameras, 'Cámaras (o tirá hacia abajo el encabezado)'),
      button('gv-mhead-icon', '', ICONS.search, () => root.toggleAttribute(ATTR.mobileSearch), 'Buscar eventos'),
    );
    const tabs = el('div', 'gv-mtabs');
    tabs.setAttribute('role', 'tablist');
    for (const [page, label] of [['contactos', 'Contactos'], ['eventos', 'Eventos'], ['datos', 'Cuenta']] as const) {
      const t = el('button', 'gv-mtab', label);
      t.type = 'button';
      t.setAttribute('role', 'tab');
      t.dataset.page = page;
      t.addEventListener('click', () => void go(page === 'datos' ? cuentaSub : page));
      tabs.append(t);
    }
    const sub = el('div', 'gv-msub');
    for (const [page, label] of [['datos', 'Datos'], ['equipos', 'Equipos'], ['servicios', 'Servicios'], ['bitacoras', 'Bitácoras'], ['tickets', 'Tickets']] as const) {
      const t = el('button', 'gv-msub-chip', label);
      t.type = 'button';
      t.dataset.page = page;
      t.addEventListener('click', () => void go(page));
      sub.append(t);
    }
    box.append(top, tabs, sub);
    return box;
  };
  const paintTabs = (): void => {
    if (!head) return;
    const page = currentPage();
    const main = page === 'contactos' || page === 'eventos' ? page : 'datos';
    head.querySelectorAll<HTMLElement>('.gv-mtab').forEach((t) => {
      const on = t.dataset.page === main;
      if (t.getAttribute('aria-selected') !== String(on)) t.setAttribute('aria-selected', String(on));
    });
    head.querySelectorAll<HTMLElement>('.gv-msub-chip').forEach((t) => {
      const on = t.dataset.page === page;
      if (t.getAttribute('aria-pressed') !== String(on)) t.setAttribute('aria-pressed', String(on));
    });
    head.toggleAttribute('data-sub', main === 'datos');
    // Las barras de pestañas anidadas de Gavriel en «Cuenta» las reemplazan los chips (Gavriel las vuelve a dibujar: se marcan cada vez)
    for (const label of ['Datos Básicos', 'Servicios']) {
      const bar2 = innerButton(label)?.parentElement;
      if (bar2 && !bar2.hasAttribute(ATTR.mobileHide)) bar2.setAttribute(ATTR.mobileHide, '');
    }
  };

  // ---- Gestos ----
  let touch: { x: number; y: number; inHead: boolean } | null = null;
  doc.addEventListener('pointerdown', (e) => {
    if (!onAccount() || e.pointerType !== 'touch') return;
    const t = e.target instanceof Element ? e.target : null;
    // No en la barra, ni en rueda, WhatsApp, cámaras o campos (ahí el dedo hace otra cosa)
    if (!t || t.closest('.gv-mbar, .gv-wheel, .gv-wa, input, textarea, [contenteditable], [role="dialog"]')) return void (touch = null);
    touch = { x: e.clientX, y: e.clientY, inHead: !!t.closest('.gv-mhead') };
  });
  doc.addEventListener('pointerup', (e) => {
    if (!touch) return;
    const dx = e.clientX - touch.x;
    const dy = e.clientY - touch.y;
    const start = touch;
    touch = null;
    if (start.inHead && dy > 70 && dy > 2 * Math.abs(dx)) return openCameras(); // tirar el encabezado hacia abajo
    if (isSideSwipe(start.x, dx, dy, win.innerWidth)) {
      const next = nextPage(currentPage(), dx);
      if (next !== currentPage()) void go(next);
    }
  });
  doc.addEventListener('pointercancel', () => (touch = null));
  doc.addEventListener('keydown', (e) => {
    if (contactsOpen && e.key === 'Escape') {
      e.stopPropagation();
      void go('eventos');
    }
  }, true);

  const teardown = (): void => {
    bar?.remove();
    head?.remove();
    pane?.remove();
    bar = head = pane = callBtn = null;
    headKey = paneKey = '';
    contactsOpen = false;
    root.removeAttribute(ATTR.mobileSearch);
    root.removeAttribute(ATTR.mobileContacts);
  };

  const mount = (): void => {
    if (win.location.pathname + win.location.search !== path) {
      path = win.location.pathname + win.location.search;
      contactsOpen = false; // cada cuenta abre en Eventos
    }
    if (!onAccount()) return teardown();
    if (!bar?.isConnected) {
      bar = buildBar();
      doc.body.append(bar);
    }
    const calling = deps.isCalling();
    if (callBtn && callBtn.classList.contains('is-hangup') !== calling) paintCall(calling);
    const page = doc.querySelector('.account-analysis-page');
    const id = deps.accountId();
    if (!page || !id) return;
    const account = deps.account(id);
    const key = `${id}:${account?.name ?? ''}:${account?.address ?? ''}`;
    if (!(head?.isConnected && key === headKey && head.parentElement === page.parentElement)) {
      head?.remove();
      head = buildHead(account);
      headKey = key;
      page.before(head);
    }
    paintTabs();
    // Panel de contactos: se rehace si cambia la cuenta, sus contactos o si empieza/termina una llamada
    if (root.hasAttribute(ATTR.mobileContacts) !== contactsOpen) root.toggleAttribute(ATTR.mobileContacts, contactsOpen);
    const pKey = `${id}:${account?.contacts.length ?? -1}:${calling}:${id ? deps.lastCalled?.(id) ?? '' : ''}`;
    if (!contactsOpen) {
      pane?.remove();
      pane = null;
      paneKey = '';
    } else if (!pane?.isConnected || pKey !== paneKey) {
      pane?.remove();
      pane = buildPane();
      paneKey = pKey;
      page.before(pane);
    }
  };
  mq.addEventListener('change', mount);
  // Girar a lo ancho en la cuenta = ver las cámaras (en ese momento el ancho ya no es de celular: se mira la ruta)
  landscape.addEventListener('change', () => {
    if (landscape.matches && bar && win.location.pathname.startsWith(ACCOUNT_PATH) && win.innerHeight <= 640) openCameras();
  });
  return { mount };
}
