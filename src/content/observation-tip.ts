/**
 * Cartelito del motivo por el que un evento está «En observación»: al dejar el mouse un instante sobre una tarjeta de esa columna
 * muestra quién la pasó a observación, hace cuánto y qué escribió como motivo.
 *
 * Sale de la misma lectura liviana del cierre rápido (`GET /interventions/account/<id>/open`, ≈5 KB): la intervención abierta trae
 * `assignedUser` y `interventionActions` (cada acción con su descripción, que es lo que se escribe al mandar a observación).
 * Solo lectura. Un pedido por cuenta cada 45 s como mucho (caché corta y pedidos repetidos unidos), y nunca antes de que el mouse
 * se haya quedado quieto sobre la tarjeta.
 */
import { type ObservationInfo, accountOpenPath, parseObservation } from '../shared/intervention-actions';
import type { ActionCall } from './close-selected';
import { guard } from './runtime';

const CARD = '.monitoring-panel-event-card';
const COLUMN = '.monitoring-panel-column-card';
export const TIP_CLASS = 'gv-obstip';
const CACHE_MS = 45_000;
const HOVER_MS = 400;

const clean = (text: string | null | undefined): string => (text ?? '').replace(/\s+/g, ' ').trim();
const fold = (text: string): string => text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** «hace 5 min», «hace 2 h», «hace 3 d». */
export function ago(fromIso: string | null, now: number): string {
  const t = fromIso ? Date.parse(fromIso) : NaN;
  if (!Number.isFinite(t)) return '';
  const min = Math.max(0, Math.round((now - t) / 60_000));
  if (min < 1) return 'hace menos de 1 min';
  if (min < 60) return `hace ${min} min`;
  const h = Math.round(min / 60);
  return h < 48 ? `hace ${h} h` : `hace ${Math.round(h / 24)} d`;
}

export interface ObservationTip {
  setEnabled: (on: boolean) => void;
}

interface Deps {
  call: ActionCall;
  byNumber: (number: string) => { id: string; name: string } | null;
  doc?: Document;
  now?: () => number;
  hoverMs?: number;
}

export function createObservationTip({ call, byNumber, doc = document, now = Date.now, hoverMs = HOVER_MS }: Deps): ObservationTip {
  let enabled = false;
  let tip: HTMLElement | null = null;
  let hovered: Element | null = null;
  let timer: number | undefined;
  const cache = new Map<string, { at: number; info: ObservationInfo | null }>();
  const inflight = new Map<string, Promise<ObservationInfo | null>>();

  /** La columna se reconoce por su encabezado (el primer hijo: «EN OBSERVACIÓN 4»). */
  const inObservation = (card: Element): boolean => fold(clean(card.closest(COLUMN)?.firstElementChild?.textContent)).includes('observacion');

  const accountOf = (card: Element): { id: string } | null => {
    const title = card.querySelector('.monitoring-panel-card-title');
    const name = clean([...(title?.childNodes ?? [])].filter((n) => n.nodeType === 3).map((n) => n.textContent).join(' '));
    const number = clean(title?.querySelector('span.font-normal')?.textContent);
    const found = number ? byNumber(number) : null;
    return found && fold(clean(found.name)) === fold(name) ? { id: found.id } : null;
  };

  const load = (id: string): Promise<ObservationInfo | null> => {
    const hit = cache.get(id);
    if (hit && now() - hit.at < CACHE_MS) return Promise.resolve(hit.info);
    const pending = inflight.get(id);
    if (pending) return pending;
    const p = call({ method: 'GET', path: accountOpenPath(id) })
      .then((reply) => {
        const info = reply && reply.status >= 200 && reply.status < 300 ? parseObservation(reply.body) : null;
        if (reply && reply.status >= 200 && reply.status < 300) {
          cache.set(id, { at: now(), info });
          if (cache.size > 200) cache.delete(cache.keys().next().value as string); // turnos de 12 h: no crece sin límite
        }
        return info;
      })
      .catch(() => null)
      .finally(() => inflight.delete(id));
    inflight.set(id, p);
    return p;
  };

  const hide = (): void => {
    clearTimeout(timer);
    timer = undefined;
    hovered = null;
    tip?.remove();
    tip = null;
  };

  const place = (card: Element): void => {
    if (!tip) return;
    const r = card.getBoundingClientRect();
    const h = tip.offsetHeight || 80;
    const below = r.bottom + 6 + h <= innerHeight;
    tip.style.left = `${Math.max(8, Math.round(r.left + 12))}px`;
    tip.style.top = `${Math.round(below ? r.bottom + 6 : Math.max(8, r.top - h - 6))}px`;
  };

  const show = (card: Element, lines: { title: string; text: string; muted?: boolean }): void => {
    if (!tip) {
      tip = doc.createElement('div');
      tip.className = TIP_CLASS;
      tip.setAttribute('role', 'tooltip');
      doc.body.append(tip);
    }
    const head = doc.createElement('div');
    head.className = 'gv-obstip-title';
    head.textContent = lines.title;
    const body = doc.createElement('div');
    body.className = lines.muted ? 'gv-obstip-text gv-obstip-muted' : 'gv-obstip-text';
    body.textContent = lines.text;
    tip.replaceChildren(head, body);
    place(card);
  };

  const open = async (card: Element): Promise<void> => {
    const account = accountOf(card);
    if (!account) return; // sin cuenta segura en el índice no se adivina
    show(card, { title: 'En observación', text: 'Buscando el motivo…', muted: true });
    const info = await load(account.id);
    if (hovered !== card || !card.isConnected) return; // el mouse ya se fue
    if (!info) return show(card, { title: 'En observación', text: 'No se pudo leer el motivo.', muted: true });
    const who = info.by ? `por ${info.by}` : '';
    const when = ago(info.since, now());
    show(card, {
      title: ['En observación', who, when].filter(Boolean).join(' · '),
      text: info.reason ?? 'Sin motivo escrito.',
      muted: !info.reason,
    });
  };

  const onOver = guard('motivo de observación', (event: Event) => {
    if (!enabled) return;
    const target = event.target instanceof Element ? event.target : null;
    const card = target?.closest(CARD) ?? null;
    if (card === hovered) return;
    hide();
    if (!card || !inObservation(card)) return;
    hovered = card;
    timer = window.setTimeout(() => void open(card), hoverMs);
  });
  const onOut = guard('motivo de observación (salir)', (event: Event) => {
    if (!hovered) return;
    const to = (event as MouseEvent).relatedTarget;
    if (to instanceof Node && hovered.contains(to)) return;
    hide();
  });
  const onKey = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') hide();
  };

  return {
    setEnabled(on) {
      if (on === enabled) return;
      enabled = on;
      if (on) {
        doc.addEventListener('mouseover', onOver, { passive: true });
        doc.addEventListener('mouseout', onOut, { passive: true });
        doc.addEventListener('keydown', onKey, true);
        doc.addEventListener('scroll', hide, { capture: true, passive: true });
      } else {
        doc.removeEventListener('mouseover', onOver);
        doc.removeEventListener('mouseout', onOut);
        doc.removeEventListener('keydown', onKey, true);
        doc.removeEventListener('scroll', hide, true);
        hide();
        cache.clear();
      }
    },
  };
}
