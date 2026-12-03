/**
 * Botón flotante «Volver a <cuenta>»: mientras hay una ronda de llamadas en curso y el operador está en otra pantalla (panel,
 * otra cuenta, Tickets…), queda abajo a la izquierda para volver a la cuenta de la ronda sin perderse.
 *
 * Volver NO recarga la página (recargar cortaría una llamada en curso): se navega dentro de la aplicación con el historial
 * (`pushState` + `popstate`, lo que escucha el enrutador de Gavriel). Solo si eso no llevó a la cuenta y NO hay llamada, se
 * abre la dirección de la cuenta de la forma común. La «×» deja de mostrarlo (los conteos de la ronda no se tocan).
 */
import { accountUrl } from '../shared/notification';

export interface RoundReturnDeps {
  /** Ronda en curso: cuenta y texto «Ronda 1 de 2 · 2/4 llamados». */
  active: () => { id: string; label: string } | null;
  currentAccountId: () => string | null;
  accountName: (id: string) => string | undefined;
  isCalling: () => boolean;
  dismiss: () => void;
  /** ¿Se ve la pantalla de una cuenta? (para saber si la navegación sin recargar funcionó). */
  arrived: () => boolean;
  say: (message: string) => void;
  /** Navega dentro de la aplicación, sin recargar. */
  navigate?: (url: string) => void;
  /** Recarga completa (solo sin llamada). */
  assign?: (url: string) => void;
  /** Cuánto esperar a que la aplicación muestre la cuenta antes del respaldo (ms). */
  settleMs?: number;
}

export interface RoundReturn {
  update: () => void;
  /** Para pruebas: vuelve a la cuenta de la ronda. */
  goBack: () => Promise<void>;
}

/** Navegación dentro de la aplicación: lo mismo que hace el enrutador al tocar un enlace, sin recargar. */
export function spaNavigate(url: string): void {
  const prev = history.state as { idx?: unknown } | null;
  const state = typeof prev?.idx === 'number' ? { usr: null, key: Math.random().toString(36).slice(2, 10), idx: prev.idx + 1 } : null;
  history.pushState(state, '', url);
  window.dispatchEvent(new PopStateEvent('popstate', { state }));
}

export function createRoundReturn(deps: RoundReturnDeps): RoundReturn {
  const navigate = deps.navigate ?? spaNavigate;
  const assign = deps.assign ?? ((url: string) => location.assign(url));
  let el: HTMLDivElement | undefined;
  let target: string | null = null;

  const goBack = async (): Promise<void> => {
    const id = target;
    if (!id) return;
    const url = accountUrl(id);
    navigate(url);
    await new Promise((resolve) => setTimeout(resolve, deps.settleMs ?? 1500));
    // Si la aplicación no tomó la navegación (la URL cambió pero la pantalla no), se abre de la forma común, solo sin llamada
    if (deps.currentAccountId() === id && deps.arrived()) return;
    if (deps.isCalling()) return deps.say('No pude volver sin recargar: terminá la llamada y tocá de nuevo');
    assign(url);
  };

  const build = (): HTMLDivElement => {
    const box = document.createElement('div');
    box.className = 'gv-round-return';
    box.setAttribute('data-gv-hint', '');
    box.hidden = true;
    const go = document.createElement('button');
    go.type = 'button';
    go.className = 'gv-round-return-go';
    const title = document.createElement('strong');
    title.className = 'gv-round-return-name';
    const sub = document.createElement('span');
    sub.className = 'gv-round-return-sub';
    go.append(title, sub);
    go.addEventListener('click', () => void goBack());
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'gv-round-return-x';
    close.textContent = '×';
    close.title = 'Dejar de mostrar (la ronda se conserva)';
    close.setAttribute('aria-label', 'Dejar de mostrar el botón de volver a la ronda');
    close.addEventListener('click', () => deps.dismiss());
    box.append(go, close);
    return box;
  };

  const update = (): void => {
    const round = deps.active();
    const away = round && deps.currentAccountId() !== round.id;
    if (!round || !away) {
      target = null;
      if (el) el.hidden = true;
      return;
    }
    target = round.id;
    el ??= build();
    if (!el.isConnected) document.body.append(el); // React pudo limpiar el body
    const name = deps.accountName(round.id) ?? 'la cuenta de la ronda';
    const title = `↩ Volver a ${name}`;
    const sub = `${round.label}${deps.isCalling() ? ' · llamada en curso' : ''}`;
    const go = el.querySelector<HTMLButtonElement>('.gv-round-return-go')!;
    const t = go.querySelector('.gv-round-return-name')!;
    const s = go.querySelector('.gv-round-return-sub')!;
    if (t.textContent !== title) t.textContent = title;
    if (s.textContent !== sub) s.textContent = sub;
    go.title = `Volver a la ronda de llamadas de ${name}`;
    if (el.hidden) el.hidden = false;
  };

  return { update, goBack };
}
