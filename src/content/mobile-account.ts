/**
 * La cuenta en el celular (≤640 px). Lo que se usa en cada intervención, a la vista y al alcance del pulgar:
 *  - arriba, un encabezado compacto con la dirección, quién atiende la intervención y los contactos: «▶ Ronda» y un botón por
 *    contacto (llama con el botón real de Gavriel, igual que Alt+N, así queda el registro «Teléfono» en el historial);
 *    reemplaza las filas de Gavriel (volver, número, estado, banner, «Cerrar intervención» y el buscador, que pasa a una lupa);
 *  - abajo, UNA sola barra: Llamar (Cortar durante una llamada), Cámaras, WhatsApp, Cerrar y Más (Eventos, Bitácoras, Tickets,
 *    Cuenta y el teléfono). La barra de Gavriel y su botón flotante del teléfono quedan ocultos (CSS en shortcuts.css).
 * No hay ninguna acción nueva: todo hace lo mismo que su tecla o su botón de siempre. Los datos salen de lo que la página ya pidió
 * (data-store); nunca se leen ni se muestran la clave ni la contraclave.
 */
import type { AccountData } from '../shared/gavriel-data';
import { ATTR } from '../shared/html-attrs';
import { MOBILE_QUERY } from './mobile-panel';

const ACCOUNT_PATH = '/monitoring-panel/account-analysis';
/** Botones de contacto en el encabezado: los primeros N (el resto, con «Elegir otro contacto» de Gavriel en Más). */
export const MAX_CONTACT_CHIPS = 6;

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

/** Primer nombre del contacto, para que entren varios botones en una fila («Juan Pérez» → «Juan»). */
export const shortName = (name: string): string => name.trim().split(/\s+/)[0]?.slice(0, 14) || 'Contacto';

/** Contactos en orden de llamada (como los numera Gavriel: 1, 2, 3…). */
export const orderedContacts = (account: AccountData | undefined): AccountData['contacts'] =>
  [...(account?.contacts ?? [])].sort((a, b) => a.order - b.order).slice(0, MAX_CONTACT_CHIPS);

const SVG = (paths: string): string =>
  `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
// Íconos de lucide (los mismos que usa Gavriel)
const ICONS = {
  call: SVG('<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/>'),
  hangup: SVG('<path d="M10.68 13.31a16 16 0 0 0 3.41 2.6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7 2 2 0 0 1 1.72 2v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.42 19.42 0 0 1-3.33-2.67m-2.67-3.34a19.79 19.79 0 0 1-3.07-8.63A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91"/><line x1="22" x2="2" y1="2" y2="22"/>'),
  cameras: SVG('<path d="m16 13 5.2 3.5a.5.5 0 0 0 .8-.4V7.9a.5.5 0 0 0-.8-.4L16 11"/><rect x="2" y="6" width="14" height="12" rx="2"/>'),
  whatsapp: SVG('<path d="M7.9 20A9 9 0 1 0 4 16.1L2 22z"/>'),
  close: SVG('<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>'),
  more: SVG('<circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>'),
  back: SVG('<path d="m15 18-6-6 6-6"/>'),
  search: SVG('<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>'),
};

const findButton = (doc: Document, label: string): HTMLButtonElement | undefined =>
  [...doc.querySelectorAll<HTMLButtonElement>('button')].find(
    (b) => !b.disabled && (b.getAttribute('aria-label') === label || (b.textContent?.trim() ?? '').startsWith(label)),
  );

export function installMobileAccount(deps: MobileAccountDeps, win: Window = window): { mount: () => void } {
  const doc = win.document;
  const root = doc.documentElement;
  const mq = win.matchMedia(MOBILE_QUERY);
  let bar: HTMLElement | null = null;
  let head: HTMLElement | null = null;
  let headKey = '';
  let callBtn: HTMLButtonElement | null = null;
  let sheet: HTMLElement | null = null;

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

  // ---- Hoja «Más»: lo que se usa poco, a un toque de distancia ----
  const closeSheet = (): void => {
    sheet?.remove();
    sheet = null;
  };
  const openSheet = (): void => {
    if (sheet) return closeSheet();
    const scrim = el('div', 'gv-msheet');
    scrim.addEventListener('click', (e) => {
      if (e.target === scrim) closeSheet();
    });
    const box = el('div', 'gv-msheet-box');
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', 'Más acciones');
    const item = (label: string, run: () => void): void => {
      const b = el('button', 'gv-msheet-item', label);
      b.type = 'button';
      b.addEventListener('click', () => {
        closeSheet();
        run();
      });
      box.append(b);
    };
    for (const tab of ['Eventos', 'Bitácoras', 'Tickets', 'Cuenta']) item(tab, () => press(tab, `${tab}: no está en esta pantalla`));
    item('Elegir otro contacto', () => press('Elegir otro contacto', 'No hay otros contactos'));
    item('Teléfono (softphone)', () => press('Abrir softphone', 'Teléfono: no está en esta pantalla'));
    item('Volver al panel', () => press('Volver a panel', 'Volver: no está en esta pantalla'));
    scrim.append(box);
    sheet = scrim;
    doc.body.append(scrim);
  };

  const buildBar = (): HTMLElement => {
    const nav = el('nav', 'gv-mbar');
    nav.setAttribute('aria-label', 'Acciones de la cuenta');
    callBtn = button('gv-mbar-btn is-call', 'Llamar', ICONS.call, () => (deps.isCalling() ? deps.hangUp() : deps.roundNext()));
    nav.append(
      callBtn,
      button('gv-mbar-btn', 'Cámaras', ICONS.cameras, () => {
        if (!deps.cameras()) deps.toast('Cámaras: no están en esta pantalla');
      }),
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
      button('gv-mbar-btn', 'Más', ICONS.more, openSheet),
    );
    return nav;
  };

  const buildHead = (account: AccountData | undefined): HTMLElement => {
    const box = el('section', 'gv-mhead');
    box.setAttribute('aria-label', 'Cuenta');
    const top = el('div', 'gv-mhead-top');
    top.append(button('gv-mhead-icon', '', ICONS.back, () => press('Volver a panel', 'Volver: no está en esta pantalla'), 'Volver al panel'));
    const info = el('div', 'gv-mhead-info');
    const where = [account?.address, account?.city].filter(Boolean).join(', ');
    info.append(el('div', 'gv-mhead-addr', where || 'Sin dirección cargada'));
    // «En intervención: Nombre (hace 6 h)»: el mismo texto del banner de Gavriel, más chico
    const banner = [...doc.querySelectorAll('.account-analysis-page span')].find((s) => s.textContent?.trim().startsWith('En intervención'));
    if (banner?.textContent) info.append(el('div', 'gv-mhead-who', banner.textContent.trim()));
    top.append(
      info,
      button('gv-mhead-icon', '', ICONS.search, () => root.toggleAttribute(ATTR.mobileSearch), 'Buscar eventos'),
    );
    const contacts = el('div', 'gv-mhead-contacts');
    contacts.setAttribute('role', 'group');
    contacts.setAttribute('aria-label', 'Llamar');
    const round = el('button', 'gv-mhead-chip is-round', '▶ Ronda');
    round.type = 'button';
    round.addEventListener('click', () => deps.roundNext());
    contacts.append(round);
    const list = orderedContacts(account);
    if (account && list.length === 0) contacts.append(el('span', 'gv-mhead-none', 'Sin contactos cargados'));
    list.forEach((c, i) => {
      const chip = el('button', 'gv-mhead-chip');
      chip.type = 'button';
      chip.setAttribute('aria-label', `Llamar a ${c.name}${c.description ? ` (${c.description})` : ''}`);
      chip.append(el('b', '', String(i + 1)), doc.createTextNode(` ${shortName(c.name)}`));
      chip.addEventListener('click', () => deps.callContact(i + 1));
      contacts.append(chip);
    });
    box.append(top, contacts);
    return box;
  };

  const mount = (): void => {
    const want = mq.matches && win.location.pathname.startsWith(ACCOUNT_PATH);
    if (!want) {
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
    if (callBtn && callBtn.classList.contains('is-hangup') !== calling) {
      callBtn.classList.toggle('is-hangup', calling);
      callBtn.innerHTML = calling ? ICONS.hangup : ICONS.call;
      callBtn.append(el('span', '', calling ? 'Cortar' : 'Llamar'));
      callBtn.setAttribute('aria-label', calling ? 'Cortar' : 'Llamar');
    }
    const page = doc.querySelector('.account-analysis-page');
    const id = deps.accountId();
    if (!page || !id) return;
    const account = deps.account(id);
    // Se rehace solo si cambió la cuenta o llegaron sus datos (los contactos llegan después de abrirla)
    const key = `${id}:${account?.contacts.length ?? -1}:${account?.address ?? ''}`;
    if (head?.isConnected && key === headKey && head.parentElement === page.parentElement) return;
    head?.remove();
    head = buildHead(account);
    headKey = key;
    page.before(head);
  };
  mq.addEventListener('change', mount);
  return { mount };
}
