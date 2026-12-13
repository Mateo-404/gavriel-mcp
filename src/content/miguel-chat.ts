/**
 * «Mensajería» en el menú lateral de Gavriel (issue #42): la página real de mensajes de Miguel (`/mensajes`, con «Mi
 * bitácora» adentro) embebida en un panel sobre el área de trabajo, con la sesión de Miguel del propio operador.
 *
 * - El ítem del menú es un enlace con las mismas clases e iconos (PrimeIcons) que los de Gavriel; se marca `active` (el
 *   lila de Gavriel) solo con el panel abierto. Ctrl+clic o clic del medio abre Miguel en otra pestaña, como cualquier enlace.
 * - El cuadro se puede mostrar porque el fondo pone una regla de red que saca `X-Frame-Options` únicamente para los cuadros
 *   que pide Gavriel (miguel-server.ts, `frameRule`).
 * - Esc (con el foco fuera del cuadro), el botón «Cerrar» o ir a otra pantalla de Gavriel lo cierran.
 * - El ingreso de Miguel trae `frame-ancestors 'none'` en un CSP que sí bloquea, y no se toca (sacarlo dejaría el ingreso
 *   sin su protección contra inyección): sin sesión, el panel ofrece iniciarla en otra pestaña y «Recargar».
 */
import { ATTR } from '../shared/html-attrs';
import { DEFAULT_MIGUEL_URL, MESSAGES_PAGE, MIGUEL_KEY, MIGUEL_URL, normalizeBase } from '../shared/miguel';
import { guard, watchDom } from './runtime';

const NAV_CLASS = 'gv-mgc-nav';
const RAIL = 'nav[aria-label="Navegación principal"]';

interface Deps {
  configured: () => Promise<boolean>;
}

export interface MiguelChat {
  setEnabled: (on: boolean) => void;
  toggle: () => void;
  /** Para los tests. */
  scan: () => void;
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
};

async function baseUrl(): Promise<string> {
  const got = await chrome.storage.local.get(MIGUEL_URL).catch(() => ({}) as Record<string, unknown>);
  return normalizeBase((got as Record<string, unknown>)[MIGUEL_URL]) ?? DEFAULT_MIGUEL_URL;
}

export function createMiguelChat({ configured }: Deps): MiguelChat {
  let enabled = false;
  let stop: (() => void) | null = null;
  let panel: HTMLElement | null = null;
  let hasKey: boolean | null = null;
  let base = DEFAULT_MIGUEL_URL;
  let openedAt = '';
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && (MIGUEL_KEY in changes || MIGUEL_URL in changes)) hasKey = null; // se vuelve a mirar
  });

  const navItem = (): HTMLAnchorElement | null => document.querySelector<HTMLAnchorElement>(`.${NAV_CLASS}`);

  const onKey = (e: KeyboardEvent): void => {
    if (e.key === 'Escape' && panel) {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  };

  function close(): void {
    if (!panel) return;
    panel.remove();
    panel = null;
    document.removeEventListener('keydown', onKey, true);
    const item = navItem();
    item?.classList.remove('active');
    item?.setAttribute('aria-expanded', 'false');
    item?.focus({ preventScroll: true });
  }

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
    const title = el('h2', '', 'Mensajería');
    const sub = el('span', 'gv-mgc-sub', 'Miguel');
    const ext = el('a', 'gv-mgc-btn', 'Abrir en Miguel');
    ext.href = `${base}${MESSAGES_PAGE}`;
    ext.target = '_blank';
    ext.rel = 'noopener noreferrer';
    const x = el('button', 'gv-mgc-btn', 'Cerrar');
    x.type = 'button';
    x.title = 'Cerrar (Esc)';
    x.addEventListener('click', close);
    const reload = el('button', 'gv-mgc-btn', 'Recargar');
    reload.type = 'button';
    head.append(title, sub, reload, ext, x);
    // El ingreso de Miguel no se deja embeber (su CSP lo prohíbe, y está bien): sin sesión, se inicia en otra pestaña
    const hint = el('p', 'gv-mgc-hint');
    const login = el('a', '', 'iniciá sesión en Miguel');
    login.href = `${base}/`;
    login.target = '_blank';
    login.rel = 'noopener noreferrer';
    hint.append('Si no carga, ', login, ' (se abre en otra pestaña) y tocá «Recargar».');
    const frame = el('iframe', 'gv-mgc-frame');
    frame.src = `${base}${MESSAGES_PAGE}`;
    frame.title = 'Mensajería de Miguel';
    frame.referrerPolicy = 'strict-origin-when-cross-origin';
    frame.setAttribute('allow', 'clipboard-write');
    const loading = el('p', 'gv-mgc-loading', 'Cargando Miguel…');
    frame.addEventListener('load', () => loading.remove(), { once: true });
    reload.addEventListener('click', () => {
      frame.src = `${base}${MESSAGES_PAGE}`;
    });
    panel.append(head, hint, loading, frame);
    document.body.append(panel);
    document.addEventListener('keydown', onKey, true);
    openedAt = location.pathname;
    const item = navItem();
    item?.classList.add('active');
    item?.setAttribute('aria-expanded', 'true');
    x.focus({ preventScroll: true });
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
    item.href = `${base}${MESSAGES_PAGE}`;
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
    scan,
  };
}
