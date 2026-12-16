/**
 * Barra de acciones de la cuenta en el celular (≤640 px): una fila fija justo arriba de la barra Eventos / Bitácoras / Tickets /
 * Cuenta de Gavriel, en la zona del pulgar, con lo que se hace en cada intervención: Llamar, Cámaras, WhatsApp y Cerrar.
 * No hay ninguna acción nueva: cada botón hace lo mismo que su tecla de siempre (botón «Llamar» de Gavriel, F, «,» y «.»).
 * El botón flotante «Llamar» de Gavriel queda oculto (su «Elegir otro contacto» pasa a la flecha junto a Llamar) y el del softphone
 * sube para no tapar la barra (CSS en shortcuts.css).
 */
import { MOBILE_QUERY } from './mobile-panel';

const ACCOUNT_PATH = '/monitoring-panel/account-analysis';

export interface MobileAccountDeps {
  cameras: () => boolean;
  whatsapp: () => void;
  close: () => void;
  toast: (message: string) => void;
}

const SVG = (paths: string): string =>
  `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
// Íconos de lucide (los mismos que usa Gavriel): phone, chevron-up, video, message-circle, circle-check
const ICONS = {
  call: SVG('<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/>'),
  pick: SVG('<path d="m18 15-6-6-6 6"/>'),
  cameras: SVG('<path d="m16 13 5.2 3.5a.5.5 0 0 0 .8-.4V7.9a.5.5 0 0 0-.8-.4L16 11"/><rect x="2" y="6" width="14" height="12" rx="2"/>'),
  whatsapp: SVG('<path d="M7.9 20A9 9 0 1 0 4 16.1L2 22z"/>'),
  close: SVG('<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>'),
};

const gavrielButton = (doc: Document, label: string): HTMLButtonElement | undefined =>
  [...doc.querySelectorAll<HTMLButtonElement>('button')].find((b) => !b.disabled && (b.getAttribute('aria-label') === label || b.textContent?.trim() === label));

export function installMobileAccount(deps: MobileAccountDeps, win: Window = window): { mount: () => void } {
  const doc = win.document;
  const mq = win.matchMedia(MOBILE_QUERY);
  let bar: HTMLElement | null = null;

  const button = (cls: string, label: string, icon: string, onClick: () => void, ariaLabel = label): HTMLButtonElement => {
    const b = doc.createElement('button');
    b.type = 'button';
    b.className = `gv-mbar-btn ${cls}`;
    b.setAttribute('aria-label', ariaLabel);
    b.innerHTML = icon; // íconos fijos de este archivo, nunca texto de la página
    if (label) b.append(Object.assign(doc.createElement('span'), { textContent: label }));
    b.addEventListener('click', (event) => {
      event.preventDefault();
      onClick();
    });
    return b;
  };

  const press = (label: string, missing: string): void => {
    const target = gavrielButton(doc, label);
    if (target) target.click();
    else deps.toast(missing);
  };

  const build = (): HTMLElement => {
    const nav = doc.createElement('nav');
    nav.className = 'gv-mbar';
    nav.setAttribute('aria-label', 'Acciones de la cuenta');
    const call = doc.createElement('div');
    call.className = 'gv-mbar-call';
    call.append(
      button('is-call', 'Llamar', ICONS.call, () => press('Llamar', 'No hay contacto para llamar')),
      button('is-pick', '', ICONS.pick, () => press('Elegir otro contacto', 'No hay otros contactos'), 'Elegir otro contacto'),
    );
    nav.append(
      call,
      button('', 'Cámaras', ICONS.cameras, () => {
        if (!deps.cameras()) deps.toast('Cámaras: no están en esta pantalla');
      }),
      button('', 'WhatsApp', ICONS.whatsapp, deps.whatsapp),
      button('is-close', 'Cerrar', ICONS.close, deps.close),
    );
    return nav;
  };

  const mount = (): void => {
    const want = mq.matches && win.location.pathname.startsWith(ACCOUNT_PATH);
    if (want && !bar?.isConnected) {
      bar = build();
      doc.body.append(bar);
    } else if (!want && bar) {
      bar.remove();
      bar = null;
    }
  };
  mq.addEventListener('change', mount);
  return { mount };
}
