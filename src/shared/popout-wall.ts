/**
 * «Abrir en otra ventana» de las cámaras de Gavriel → la ventana nueva abre directo la pared de Miguel.
 *
 * Gavriel abre `/video?kiosk=1&equipos=<id>:<canal>,…` con `window.open` (ids suyos, sin el número de cuenta). Al apretar
 * el botón, la pestaña de la cuenta anota el número en localStorage (mismo origen, lo ve la ventana nueva) y la ventana
 * nueva lo toma una sola vez si es reciente. Solo el número de cuenta: nada de clientes ni de claves.
 */
export const POPOUT_KEY = 'gv-wall-popout';
export const POPOUT_MAX_AGE_MS = 15_000;

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export function markPopout(store: Store, account: string, now: number): void {
  if (!/^\d{1,6}$/.test(account)) return;
  store.setItem(POPOUT_KEY, JSON.stringify({ n: account, at: now }));
}

/** El número anotado si esta página es la ventana de cámaras de Gavriel y la nota es reciente; la consume siempre. */
export function takePopout(store: Store, now: number, path: string, search: string): string | null {
  if (!/^\/video\/?$/.test(path) || new URLSearchParams(search).get('kiosk') !== '1') return null;
  const raw = store.getItem(POPOUT_KEY);
  if (raw === null) return null;
  store.removeItem(POPOUT_KEY);
  try {
    const v = JSON.parse(raw) as { n?: unknown; at?: unknown };
    const fresh = typeof v.at === 'number' && now - v.at >= 0 && now - v.at <= POPOUT_MAX_AGE_MS;
    return fresh && typeof v.n === 'string' && /^\d{1,6}$/.test(v.n) ? v.n : null;
  } catch {
    return null;
  }
}

/** ¿El clic fue en «Abrir en otra ventana» de un cuadro de cámaras? */
export const isPopoutButton = (el: Element | null): boolean => {
  const b = el?.closest('button');
  if (!b) return false;
  return [b.getAttribute('aria-label'), b.getAttribute('title'), b.textContent].some((t) => t?.trim() === 'Abrir en otra ventana');
};
