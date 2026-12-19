/**
 * «Cargar más eventos» de la pantalla de la cuenta sin botón: el botón de Gavriel queda oculto (sigue en el DOM, React no se
 * entera) y en su lugar se ve un indicador que gira. Cuando ese lugar se acerca a la pantalla (a menos de `MARGIN_PX`), la
 * extensión aprieta el botón real: es el mismo pedido de lectura que haría el operador con un clic.
 *
 * Freno: como mucho un clic cada `MIN_GAP_MS` y nunca mientras el botón está deshabilitado (Gavriel lo deshabilita mientras
 * carga). Si el botón desaparece (no hay más eventos) el indicador se va con él.
 */
import { ATTR } from '../shared/html-attrs';
import { accountIdFromLocation } from '../shared/routes';
import { watchDom } from './runtime';

export const MORE_TEXT = 'Cargar más eventos';
export const MARGIN_PX = 800;
export const MIN_GAP_MS = 1200;

interface Deps {
  doc?: Document;
  now?: () => number;
  /** Para los tests: si es null se usa IntersectionObserver de verdad. */
  observe?: ((el: Element, onChange: (isNear: boolean) => void) => () => void) | null;
}

export interface AutoMore {
  /** Una pasada ya (también la usan los tests). */
  scan: () => void;
  stop: () => void;
}

const realObserve = (el: Element, onChange: (isNear: boolean) => void): (() => void) => {
  const io = new IntersectionObserver((entries) => onChange(entries.some((e) => e.isIntersecting)), { rootMargin: `${MARGIN_PX}px 0px` });
  io.observe(el);
  return () => io.disconnect();
};

export function createAutoMore({ doc = document, now = Date.now, observe = null }: Deps = {}): AutoMore {
  const watch = observe ?? realObserve;
  let host: Element | null = null;
  let unobserve: (() => void) | null = null;
  let lastClick = -Infinity;
  let near = false;

  const button = (): HTMLButtonElement | null => {
    for (const b of doc.querySelectorAll<HTMLButtonElement>('main button, button')) if (b.textContent?.trim() === MORE_TEXT) return b;
    return null;
  };

  const release = (): void => {
    unobserve?.();
    unobserve = null;
    host?.removeAttribute(ATTR.autoMore);
    host = null;
    near = false;
  };

  const tryLoad = (): void => {
    const b = button();
    if (!b || b.disabled || !near || now() - lastClick < MIN_GAP_MS) return;
    lastClick = now();
    b.click();
  };

  const scan = (): void => {
    const onAccount = !!accountIdFromLocation(doc.defaultView?.location.pathname ?? '', doc.defaultView?.location.search ?? '');
    const b = onAccount ? button() : null;
    const parent = b?.parentElement ?? null;
    if (parent !== host) {
      release();
      if (parent) {
        host = parent;
        host.setAttribute(ATTR.autoMore, '');
        unobserve = watch(host, (isNear) => {
          near = isNear;
          tryLoad();
        });
      }
    }
    // Sigue cerca después de cargar (pocos eventos o pantalla alta): se vuelve a pedir en la próxima pasada
    if (host) tryLoad();
  };

  const stopWatch = watchDom(scan, { delayMs: 200, fallbackMs: 1500, name: 'cargar-mas' });
  return {
    scan,
    stop: () => {
      stopWatch();
      release();
    },
  };
}
