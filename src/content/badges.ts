/**
 * Indicadores de teclado («Alt+1», «Ctrl+Enter», «Esc») dentro de cada componente de Gavriel.
 * Dejan exactamente los que corresponden y no tocan el DOM si ya están bien. El texto va en un atributo y lo dibuja el CSS
 * (`::after`): así el botón que lo contiene conserva exactamente su texto y otras herramientas (macros con XPath, lectores) no
 * ven nada nuevo.
 */
import { ATTR } from '../shared/html-attrs';
import { HINT_ATTR } from './page';

const TEXT_ATTR = ATTR.text;

export interface BadgeSpec {
  text: string;
  /** 'before': hermano anterior del anfitrión; 'inside': hijo al final del anfitrión. */
  place: 'before' | 'inside';
  /** Solo se ve mientras se mantiene Alt. */
  altOnly: boolean;
  /** Se muestra en la esquina de abajo a la derecha del anfitrión (tarjetas de eventos). */
  corner?: boolean;
  /** Lo que muestra durante la tecla líder (p. ej. «2» en lugar de «Alt+2»). */
  lead?: string;
}

export function createBadges() {
  const shown = new Map<Element, HTMLElement>(); // anfitrión -> indicador
  const dialogHosts = new Map<Element, string>();

  const make = (spec: BadgeSpec): HTMLElement => {
    const badge = document.createElement('kbd');
    badge.className = spec.corner ? 'gv-kbd gv-kbd--corner' : 'gv-kbd';
    badge.setAttribute(HINT_ATTR, '');
    badge.setAttribute('aria-hidden', 'true');
    if (spec.altOnly) badge.setAttribute(ATTR.altOnly, '');
    badge.setAttribute(TEXT_ATTR, spec.text);
    if (spec.lead) badge.setAttribute(ATTR.lead, spec.lead);
    return badge;
  };

  const place = (host: Element, badge: HTMLElement, where: BadgeSpec['place']): void => {
    if (where === 'before') host.parentElement?.insertBefore(badge, host);
    else host.append(badge);
  };

  return {
    /** Con un diálogo abierto solo se mantienen los indicadores de sus botones: principal (Ctrl+Enter) y salir (Esc). */
    syncDialog(wantedNow: ReadonlyMap<Element, string>): void {
      for (const host of [...dialogHosts.keys()]) {
        if (wantedNow.get(host) === dialogHosts.get(host)) continue;
        shown.get(host)?.remove();
        shown.delete(host);
        dialogHosts.delete(host);
      }
      for (const [host, text] of wantedNow) {
        let badge = shown.get(host);
        if (!badge) {
          badge = make({ text, place: 'inside', altOnly: false });
          shown.set(host, badge);
        }
        if (!badge.isConnected) place(host, badge, 'inside');
        dialogHosts.set(host, text);
      }
    },

    /** Deja exactamente los indicadores pedidos. */
    sync(wanted: ReadonlyMap<Element, BadgeSpec>): void {
      for (const [host, badge] of shown) {
        if (!wanted.has(host)) {
          badge.remove();
          shown.delete(host);
        }
      }
      for (const [host, spec] of wanted) {
        let badge = shown.get(host);
        if (!badge) {
          badge = make(spec);
          shown.set(host, badge);
        } else if (badge.getAttribute(TEXT_ATTR) !== spec.text) {
          badge.setAttribute(TEXT_ATTR, spec.text);
          if (spec.lead) badge.setAttribute(ATTR.lead, spec.lead);
          else badge.removeAttribute(ATTR.lead);
        }
        if (!badge.isConnected) place(host, badge, spec.place); // React pudo haberlo descartado al re-renderizar
      }
    },
  };
}
