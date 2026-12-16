/**
 * La cuenta en el celular (≤640 px). Pocas cosas a la vista y cada gesto con un solo significado:
 *  - arriba: volver, el NOMBRE COMPLETO de la cuenta (nunca cortado), su número y la dirección; la lupa muestra el buscador;
 *  - abajo, una barra de 4: Llamar (abre la lista: Ronda, igual que Alt+Enter, y cada contacto;
 *    en llamada pasa a Cortar), WhatsApp, Cerrar y Más (Cámaras, Eventos, Bitácoras, Tickets, Cuenta y el teléfono);
 *  - girar el celular a lo ancho abre las cámaras.
 * Las barras y botones flotantes de Gavriel quedan ocultos (CSS en shortcuts.css). Ninguna acción nueva: todo hace lo mismo
 * que su tecla o su botón de siempre; llamar a un contacto usa el botón real de Gavriel (queda el registro «Teléfono»).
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
}

/** Contactos en orden de llamada (como los numera Gavriel: 1, 2, 3…). */
export const orderedContacts = (account: AccountData | undefined): AccountData['contacts'] =>
  [...(account?.contacts ?? [])].sort((a, b) => a.order - b.order);

const SVG = (paths: string): string =>
  `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
// Íconos de lucide (los mismos que usa Gavriel)
const ICONS = {
  call: SVG('<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/>'),
  hangup: SVG('<path d="M10.68 13.31a16 16 0 0 0 3.41 2.6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7 2 2 0 0 1 1.72 2v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.42 19.42 0 0 1-3.33-2.67m-2.67-3.34a19.79 19.79 0 0 1-3.07-8.63A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91"/><line x1="22" x2="2" y1="2" y2="22"/>'),
  whatsapp: SVG('<path d="M7.9 20A9 9 0 1 0 4 16.1L2 22z"/>'),
  close: SVG('<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>'),
  more: SVG('<circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>'),
  back: SVG('<path d="m15 18-6-6 6-6"/>'),
  search: SVG('<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>'),
  cameras: SVG('<path d="m16 13 5.2 3.5a.5.5 0 0 0 .8-.4V7.9a.5.5 0 0 0-.8-.4L16 11"/><rect x="2" y="6" width="14" height="12" rx="2"/>'),
  events: SVG('<path d="M3 3v16a2 2 0 0 0 2 2h16"/><path d="m19 9-5 5-4-4-3 3"/>'),
  logs: SVG('<path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20"/>'),
  tickets: SVG('<path d="M3 5h.01M3 12h.01M3 19h.01M8 5h13M8 12h13M8 19h13"/>'),
  account: SVG('<circle cx="12" cy="8" r="5"/><path d="M20 21a8 8 0 0 0-16 0"/>'),
  user: SVG('<circle cx="12" cy="8" r="4"/><path d="M6 21v-2a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v2"/>'),
  round: SVG('<path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/>'),
};

const findButton = (doc: Document, label: string): HTMLButtonElement | undefined =>
  [...doc.querySelectorAll<HTMLButtonElement>('button')].find(
    (b) => !b.disabled && (b.getAttribute('aria-label') === label || (b.textContent?.trim() ?? '').startsWith(label)),
  );

interface SheetItem {
  label: string;
  icon: string;
  hint?: string;
  run: () => void;
  primary?: boolean;
}

export function installMobileAccount(deps: MobileAccountDeps, win: Window = window): { mount: () => void } {
  const doc = win.document;
  const root = doc.documentElement;
  const mq = win.matchMedia(MOBILE_QUERY);
  const landscape = win.matchMedia('(orientation: landscape)');
  let bar: HTMLElement | null = null;
  let head: HTMLElement | null = null;
  let headKey = '';
  let callBtn: HTMLButtonElement | null = null;
  let sheet: HTMLElement | null = null;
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

  // ---- Hoja inferior (Más y la lista de contactos) ----
  const closeSheet = (): void => {
    sheet?.remove();
    sheet = null;
  };
  const openSheet = (title: string, items: SheetItem[], columns = 2): void => {
    closeSheet();
    const scrim = el('div', 'gv-msheet');
    scrim.addEventListener('click', (e) => {
      if (e.target === scrim) closeSheet();
    });
    const box = el('div', 'gv-msheet-box');
    box.style.setProperty('--gv-cols', String(columns));
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', title);
    box.append(el('div', 'gv-msheet-title', title));
    for (const it of items) {
      const b = el('button', `gv-msheet-item${it.primary ? ' is-primary' : ''}`);
      b.type = 'button';
      b.innerHTML = it.icon; // íconos fijos de este archivo
      b.append(el('span', '', it.label));
      if (it.hint) b.append(el('small', '', it.hint));
      b.addEventListener('click', () => {
        closeSheet();
        it.run();
      });
      box.append(b);
    }
    scrim.append(box);
    sheet = scrim;
    doc.body.append(scrim);
  };
  doc.addEventListener(
    'keydown',
    (e) => {
      if (sheet && e.key === 'Escape') {
        e.stopPropagation();
        closeSheet();
      }
    },
    true,
  );

  const openMore = (): void =>
    openSheet('Más', [
      {
        label: 'Cámaras',
        icon: ICONS.cameras,
        hint: 'También girando el celular',
        run: () => {
          if (!deps.cameras()) deps.toast('Cámaras: no están en esta pantalla');
        },
      },
      ...([
        ['Eventos', ICONS.events],
        ['Bitácoras', ICONS.logs],
        ['Tickets', ICONS.tickets],
        ['Cuenta', ICONS.account],
      ] as const).map(([tab, icon]) => ({ label: tab, icon, run: () => press(tab, `${tab}: no está en esta pantalla`) })),
      { label: 'Teléfono', icon: ICONS.call, run: () => press('Abrir softphone', 'Teléfono: no está en esta pantalla') },
    ]);

  const openContacts = (): void => {
    const id = deps.accountId();
    const list = orderedContacts(id ? deps.account(id) : undefined);
    if (list.length === 0) {
      // Los datos de la cuenta todavía no llegaron a la extensión: el menú de contactos de Gavriel sí los tiene
      const menu = findButton(doc, 'Elegir otro contacto');
      if (menu) menu.click();
      else deps.toast('Esta cuenta no tiene contactos cargados');
      return;
    }
    openSheet(
      'Llamar a',
      [
        { label: 'Ronda', icon: ICONS.round, hint: 'Llama al siguiente que falta', primary: true, run: deps.roundNext },
        ...list.map((c, i) => ({ label: `${i + 1}. ${c.name}`, icon: ICONS.user, ...(c.description ? { hint: c.description } : {}), run: () => deps.callContact(i + 1) })),
      ],
      1,
    );
  };

  /** Llamar: un toque abre «Llamar a» (Ronda y cada contacto); en llamada, corta. */
  const buildCall = (): HTMLButtonElement => {
    const b = el('button', 'gv-mbar-btn is-call');
    b.type = 'button';
    // Un toque abre la lista (Ronda primero y los contactos); en llamada, corta
    b.addEventListener('click', (e) => {
      e.preventDefault();
      if (deps.isCalling()) deps.hangUp();
      else openContacts();
    });
    return b;
  };
  const paintCall = (calling: boolean): void => {
    if (!callBtn) return;
    callBtn.classList.toggle('is-hangup', calling);
    callBtn.innerHTML = calling ? ICONS.hangup : ICONS.call;
    callBtn.append(el('span', '', calling ? 'Cortar' : 'Llamar'));
    callBtn.setAttribute('aria-label', calling ? 'Cortar' : 'Llamar: elegir contacto o ronda');
  };

  const buildBar = (): HTMLElement => {
    const nav = el('nav', 'gv-mbar');
    nav.setAttribute('aria-label', 'Acciones de la cuenta');
    callBtn = buildCall();
    paintCall(false);
    nav.append(
      callBtn,
      button('gv-mbar-btn', 'WhatsApp', ICONS.whatsapp, deps.whatsapp),
      button('gv-mbar-btn is-close', 'Cerrar', ICONS.close, () => {
        deps.close();
        // El «Cerrar intervención» de Gavriel (resolución escrita a mano) queda oculto: pasa al final de la hoja de cierre
        const ring = doc.querySelector('.gv-wheel-ring');
        const gavriel = findButton(doc, 'Cerrar intervención');
        if (ring && gavriel && !ring.querySelector('.gv-wheel-other')) {
          const other = el('button', 'gv-wheel-other', 'Otro cierre (escribir la resolución)');
          other.type = 'button';
          other.addEventListener('click', () => {
            doc.querySelector<HTMLElement>('.gv-wheel')?.click(); // cierra la hoja (clic en el fondo)
            gavriel.click();
          });
          ring.append(other);
        }
      }),
      button('gv-mbar-btn', 'Más', ICONS.more, openMore),
    );
    return nav;
  };

  const buildHead = (account: AccountData | undefined): HTMLElement => {
    const box = el('section', 'gv-mhead');
    box.setAttribute('aria-label', 'Cuenta');
    box.append(button('gv-mhead-icon', '', ICONS.back, () => press('Volver a panel', 'Volver: no está en esta pantalla'), 'Volver al panel'));
    const info = el('div', 'gv-mhead-info');
    // Nombre, número y (lo agrega miguel-lock.ts) el candado, en una fila que corta renglón si no entra
    const name = el('h2', 'gv-mhead-name');
    name.append(el('span', '', account?.name ?? ''));
    if (account?.accountNumber) name.append(el('span', 'gv-mhead-num', account.accountNumber));
    const where = [account?.address, account?.city].filter(Boolean).join(', ');
    info.append(name, el('div', 'gv-mhead-addr', where || (account ? 'Sin dirección cargada' : 'Cargando…')));
    box.append(info, button('gv-mhead-icon', '', ICONS.search, () => root.toggleAttribute(ATTR.mobileSearch), 'Buscar eventos'));
    return box;
  };

  const mount = (): void => {
    if (win.location.pathname !== path) {
      path = win.location.pathname;
      closeSheet(); // nunca queda una hoja abierta al cambiar de pantalla
    }
    if (!onAccount()) {
      bar?.remove();
      head?.remove();
      closeSheet();
      bar = head = callBtn = null;
      headKey = '';
      root.removeAttribute(ATTR.mobileSearch);
      return;
    }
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
    if (head?.isConnected && key === headKey && head.parentElement === page.parentElement) return;
    head?.remove();
    head = buildHead(account);
    headKey = key;
    page.before(head);
  };
  mq.addEventListener('change', mount);
  // Girar a lo ancho en la cuenta = ver las cámaras (en ese momento el ancho ya no es de celular: se mira la ruta)
  landscape.addEventListener('change', () => {
    if (landscape.matches && bar && win.location.pathname.startsWith(ACCOUNT_PATH) && win.innerHeight <= 640) {
      closeSheet();
      deps.cameras();
    }
  });
  return { mount };
}
