/**
 * Panel de monitoreo en el celular (pantalla de 640 px o menos). Se respeta el diseño de Gavriel; solo se acomoda para el pulgar:
 *  - las pastillas Nuevo / En intervención / En observación de Gavriel pasan a ser una barra fija abajo (zona del pulgar) y funcionan
 *    como pestañas: se ve UNA columna a la vez, a todo el ancho, en vez de las tres apiladas una debajo de otra;
 *  - los contadores quedan en una sola fila y el resto lo hace el CSS (`html[data-gv-mobile]` en shortcuts.css).
 * La pestaña elegida se recuerda solo en esta pestaña del navegador (sessionStorage). En la PC (más de 640 px) no cambia nada.
 */
import { ATTR } from '../shared/html-attrs';

const KEY = 'gv-mobile-tab';
export const MOBILE_QUERY = '(max-width: 640px)';

/** Pestaña a mostrar: la guardada si existe, si no la primera. */
export function pickTab(saved: string | null, count: number): number {
  const n = Number(saved);
  return Number.isInteger(n) && n >= 0 && n < count ? n : 0;
}

export function installMobilePanel(win: Window = window): { mount: () => void } {
  const doc = win.document;
  const root = doc.documentElement;
  const mq = win.matchMedia(MOBILE_QUERY);
  let storage: Storage | null = null;
  try {
    storage = win.sessionStorage;
  } catch {
    /* sin almacenamiento: vuelve siempre a la primera */
  }
  const expanded = new Set<number>();

  const tabsBar = (): HTMLElement | null => doc.querySelector<HTMLElement>('.monitoring-panel > .sticky');
  const columns = (): HTMLElement[] => [...doc.querySelectorAll<HTMLElement>('.monitoring-panel-column-card')];

  const mount = (): void => {
    const on = mq.matches;
    if (root.hasAttribute(ATTR.mobile) !== on) root.toggleAttribute(ATTR.mobile, on);
    if (!on) return;
    const cols = columns();
    const bar = tabsBar();
    if (cols.length === 0 || !bar) return;
    const active = pickTab(storage?.getItem(KEY) ?? null, cols.length);
    cols.forEach((col, i) => {
      if (col.hasAttribute(ATTR.mobileOn) !== (i === active)) col.toggleAttribute(ATTR.mobileOn, i === active);
    });
    [...bar.children].forEach((btn, i) => {
      if (btn.hasAttribute(ATTR.mobileOn) !== (i === active)) btn.toggleAttribute(ATTR.mobileOn, i === active);
      if (btn instanceof HTMLElement && btn.getAttribute('aria-pressed') !== String(i === active)) btn.setAttribute('aria-pressed', String(i === active));
    });
    // Columna plegada en Gavriel (solo queda su encabezado): se despliega una vez, si no la pestaña se vería vacía.
    const col = cols[active];
    if (col && col.children.length < 2 && !expanded.has(active)) {
      expanded.add(active);
      col.querySelector<HTMLElement>(':scope > button')?.click();
    }
  };

  doc.addEventListener('click', (event) => {
    if (!mq.matches) return;
    const bar = tabsBar();
    const target = event.target instanceof Element ? event.target : null;
    const btn = target && bar ? [...bar.children].find((child) => child.contains(target)) : undefined;
    if (!bar || !btn) return;
    const index = [...bar.children].indexOf(btn);
    try {
      storage?.setItem(KEY, String(index));
    } catch {
      /* lleno o bloqueado: igual cambia en pantalla */
    }
    mount();
    win.requestAnimationFrame(() => win.scrollTo({ top: 0 })); // Gavriel desplaza hasta la columna; con una sola, arriba de todo
  }, true);
  mq.addEventListener('change', mount);
  return { mount };
}
