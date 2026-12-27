/**
 * Qué cuadros se ven en pantalla (IntersectionObserver): el navegador avisa sin medir el diseño en cada pasada. `visible()` empieza
 * a mirar el elemento la primera vez que se pregunta por él y contesta que no hasta el primer aviso (el cuadro siguiente).
 * El margen adelanta un poco los que están por entrar. Lo que ya no está en la página se deja de mirar.
 */
const MARGIN = '150px';

export interface Visibility {
  visible: (el: Element) => boolean;
  stop: () => void;
}

export function createVisibility(onChange: () => void): Visibility {
  const state = new Map<Element, boolean>();
  let io: IntersectionObserver | null = null;
  return {
    visible(el) {
      if (typeof IntersectionObserver !== 'function') return true;
      io ??= new IntersectionObserver(
        (entries) => {
          let changed = false;
          for (const e of entries) {
            if (!e.target.isConnected) {
              io?.unobserve(e.target);
              state.delete(e.target);
              continue;
            }
            if (state.get(e.target) !== e.isIntersecting) changed = true;
            state.set(e.target, e.isIntersecting);
          }
          if (changed) onChange();
        },
        { rootMargin: MARGIN },
      );
      const known = state.get(el);
      if (known === undefined) {
        state.set(el, false);
        io.observe(el);
      }
      return known === true;
    },
    stop() {
      io?.disconnect();
      io = null;
      state.clear();
    },
  };
}
