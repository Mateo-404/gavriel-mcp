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

/** «Todas»: las columnas una debajo de otra, en el orden de urgencia de Gavriel (Nuevo, En intervención, En observación). */
export const ALL_TABS = -1;

/** Pestaña a mostrar: la guardada si existe; si no, «Todas» (una sola lista para no tener que ir y venir). */
export function pickTab(saved: string | null, count: number): number {
  if (saved === null || saved === '') return ALL_TABS;
  const n = Number(saved);
  return Number.isInteger(n) && n >= 0 && n < count ? n : ALL_TABS;
}

/** Cuánto hay que arrastrar (fracción del ancho de la tarjeta) para que al soltar se abra la rueda de cierre. */
export const SWIPE_FRACTION = 0.33;

/**
 * ¿Esta tecla vino de un teclado físico (USB o Bluetooth)? El navegador no avisa cuándo se conecta uno, así que se deduce de
 * la tecla: el teclado en pantalla solo aparece con el foco en un campo y manda `Unidentified`/keyCode 229 al escribir.
 * Una tecla con nombre real fuera de un campo, o Alt/Ctrl/Tab/Esc/flechas/F1–F12 en cualquier lado, solo sale de un teclado.
 */
export const isHardwareKey = (event: Pick<KeyboardEvent, 'key' | 'keyCode' | 'altKey' | 'ctrlKey'>, inField: boolean): boolean => {
  if (event.key === 'Unidentified' || event.key === 'Process' || event.keyCode === 229) return false;
  if (event.altKey || event.ctrlKey) return true;
  if (/^(Tab|Escape|Arrow\w+|F\d{1,2}|Home|End|PageUp|PageDown)$/.test(event.key)) return true;
  return !inField;
};

/** Arrastre horizontal → qué pasa al soltar. Solo hacia la izquierda cierra; lo demás vuelve a su lugar. */
export const swipeOutcome = (dx: number, width: number): 'close' | 'none' => (width > 0 && dx <= -width * SWIPE_FRACTION ? 'close' : 'none');

/** Número de cuenta que muestra una tarjeta del panel (el gris junto al nombre), o null. */
export function cardNumber(card: Element): string | null {
  const text = card.querySelector('.monitoring-panel-card-title .text-muted-foreground')?.textContent?.trim() ?? '';
  return /^\d{1,8}$/.test(text) ? text : null;
}

export interface MobilePanelDeps {
  /** Tarjeta deslizada a la izquierda: abrir la rueda de cierre de esa cuenta. */
  onSwipeClose?: (card: HTMLElement) => void;
}

export function installMobilePanel(win: Window = window, deps: MobilePanelDeps = {}): { mount: () => void } {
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
  /** Pestañas de Gavriel (sin el «Todas» propio, que va primero en la misma barra). */
  const gavrielTabs = (bar: HTMLElement): Element[] => [...bar.children].filter((c) => !c.classList.contains('gv-mtab-all'));

  // Pantalla siempre encendida mientras el panel está a la vista en el celular (se suelta sola al ocultar la pestaña)
  let wake: { release: () => Promise<void> } | null = null;
  const keepAwake = (): void => {
    const nav = win.navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void>; addEventListener: (t: string, f: () => void) => void }> } };
    if (wake || !nav.wakeLock || doc.visibilityState !== 'visible') return;
    nav.wakeLock.request('screen').then(
      (lock) => {
        wake = lock;
        lock.addEventListener('release', () => (wake = null));
      },
      () => {
        /* sin permiso o sin batería: sigue sin bloquear */
      },
    );
  };
  doc.addEventListener('visibilitychange', () => {
    if (mq.matches && doc.querySelector('.monitoring-panel')) keepAwake();
  });

  const mount = (): void => {
    const on = mq.matches;
    if (root.hasAttribute(ATTR.mobile) !== on) root.toggleAttribute(ATTR.mobile, on);
    if (!on) return;
    const cols = columns();
    const bar = tabsBar();
    if (cols.length === 0 || !bar) {
      if (wake) void wake.release().catch(() => {});
      return;
    }
    keepAwake();
    if (!bar.querySelector(':scope > .gv-mtab-all')) {
      const all = doc.createElement('button');
      all.type = 'button';
      all.className = 'gv-mtab-all';
      all.textContent = 'Todas';
      bar.prepend(all);
    }
    const active = pickTab(storage?.getItem(KEY) ?? null, cols.length);
    const isAll = active === ALL_TABS;
    if (root.hasAttribute(ATTR.mobileAll) !== isAll) root.toggleAttribute(ATTR.mobileAll, isAll);
    cols.forEach((col, i) => {
      const show = isAll || i === active;
      if (col.hasAttribute(ATTR.mobileOn) !== show) col.toggleAttribute(ATTR.mobileOn, show);
      // Columna plegada en Gavriel (solo queda su encabezado): se despliega una vez, si no se vería vacía
      if (show && col.children.length < 2 && !expanded.has(i)) {
        expanded.add(i);
        col.querySelector<HTMLElement>(':scope > button')?.click();
      }
    });
    const allBtn = bar.querySelector(':scope > .gv-mtab-all');
    const tabs: [Element | null, boolean][] = [[allBtn, isAll], ...gavrielTabs(bar).map((b, i): [Element, boolean] => [b, i === active])];
    for (const [btn, on2] of tabs) {
      if (!btn) continue;
      if (btn.hasAttribute(ATTR.mobileOn) !== on2) btn.toggleAttribute(ATTR.mobileOn, on2);
      if (btn.getAttribute('aria-pressed') !== String(on2)) btn.setAttribute('aria-pressed', String(on2));
      // Tira deslizable: la pestaña activa siempre a la vista (solo si quedó tapada, para no mover la tira a cada vuelta)
      if (on2 && btn instanceof HTMLElement && bar.scrollWidth > bar.clientWidth) {
        const left = btn.offsetLeft - bar.scrollLeft;
        if (left < 0 || left + btn.offsetWidth > bar.clientWidth) btn.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
      }
    }
  };

  doc.addEventListener('click', (event) => {
    if (!mq.matches) return;
    const bar = tabsBar();
    const target = event.target instanceof Element ? event.target : null;
    const btn = target && bar ? [...bar.children].find((child) => child.contains(target)) : undefined;
    if (!bar || !btn) return;
    const index = btn.classList.contains('gv-mtab-all') ? ALL_TABS : gavrielTabs(bar).indexOf(btn);
    try {
      storage?.setItem(KEY, String(index));
    } catch {
      /* lleno o bloqueado: igual cambia en pantalla */
    }
    mount();
    win.requestAnimationFrame(() => win.scrollTo({ top: 0 })); // Gavriel desplaza hasta la columna; con una sola, arriba de todo
  }, true);
  mq.addEventListener('change', mount);

  // ---- Deslizar una tarjeta a la izquierda = cerrar (abre la rueda con las plantillas; nada se cierra sin elegir una) ----
  // Solo con el dedo (pointerType touch): con el mouse sigue siendo un clic. El desplazamiento vertical lo sigue haciendo la página
  // (touch-action: pan-y en el CSS); si el dedo arranca más vertical que horizontal, no es un deslizamiento.
  let drag: { card: HTMLElement; id: number; x: number; y: number; dx: number; locked: boolean; armed: boolean } | null = null;
  const reset = (card: HTMLElement): void => {
    card.style.transition = 'transform 0.18s ease-out';
    card.style.transform = '';
    card.parentElement?.removeAttribute(ATTR.swipe);
    win.setTimeout(() => (card.style.transition = ''), 200);
  };
  doc.addEventListener('pointerdown', (event) => {
    if (!mq.matches || event.pointerType !== 'touch' || !deps.onSwipeClose) return;
    const card = event.target instanceof Element ? event.target.closest<HTMLElement>('.monitoring-panel-event-card') : null;
    if (card) drag = { card, id: event.pointerId, x: event.clientX, y: event.clientY, dx: 0, locked: false, armed: false };
  });
  doc.addEventListener('pointermove', (event) => {
    if (!drag || event.pointerId !== drag.id) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    if (!drag.locked) {
      if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) return void (drag = null); // es scroll
      if (Math.abs(dx) < 10) return;
      drag.locked = true;
    }
    drag.dx = Math.min(0, dx); // solo hacia la izquierda
    drag.card.style.transform = `translateX(${drag.dx}px)`;
    const armed = swipeOutcome(drag.dx, drag.card.offsetWidth) === 'close';
    if (armed !== drag.armed) {
      drag.armed = armed;
      if (armed) win.navigator.vibrate?.(12); // marca táctil al pasar el umbral
    }
    drag.card.parentElement?.setAttribute(ATTR.swipe, armed ? 'ready' : 'close');
  }, { passive: true });
  const end = (event: PointerEvent): void => {
    if (!drag || event.pointerId !== drag.id) return;
    const { card, armed, locked } = drag;
    drag = null;
    if (!locked) return;
    // El clic que el navegador pueda mandar al soltar no tiene que abrir la cuenta; si no llega enseguida, se deja de esperar
    // (si no, se comería el próximo toque, que puede ser elegir la plantilla)
    const swallow = (e: Event): void => {
      e.preventDefault();
      e.stopPropagation();
    };
    doc.addEventListener('click', swallow, { capture: true, once: true });
    win.setTimeout(() => doc.removeEventListener('click', swallow, { capture: true }), 400);
    win.setTimeout(() => reset(card), armed ? 120 : 0);
    if (armed && event.type === 'pointerup') deps.onSwipeClose?.(card);
  };
  doc.addEventListener('pointerup', end);
  doc.addEventListener('pointercancel', end);
  return { mount };
}
