/**
 * Resolución de la intervención en cada evento de la cuenta: debajo de la fila «Intervención [id]» de la tarjeta aparece
 * «Resolución: <texto>» en negrita, con la categoría (con su color) y quién la cerró, para leer rápido qué hicieron otros
 * operadores sin ir a «Editar cuenta › Intervenciones».
 *
 * Gavriel no manda la resolución con los eventos: sale de `GET /api/interventions/<id>` por el puente de lectura
 * (gavriel-api.ts, que la recorta). Solo lectura. Las cerradas no cambian y se piden una vez por pestaña; las abiertas se vuelven
 * a mirar al minuto. Como mucho 2 pedidos a la vez y 30 intervenciones por cuenta abierta.
 */
import { type InterventionNote, INTERVENTION_ID_TEXT, interventionPath, isBlankResolution, parseNote } from '../shared/intervention-note';
import { accountIdFromLocation } from '../shared/routes';
import { guard, watchDom } from './runtime';

export const NOTE_CLASS = 'gv-ivres';
const OPEN_RETRY_MS = 60_000;
const PARALLEL = 2;
const PER_ACCOUNT = 30;

type Request = (path: string) => Promise<{ status: number; body?: unknown } | null>;

interface Entry {
  at: number;
  note: InterventionNote | null;
  /** El pedido falló (red, 401…): se reintenta en la próxima visita a la cuenta, no en cada pasada. */
  failed?: boolean;
}

export interface InterventionNotes {
  setEnabled: (on: boolean) => void;
  /** Para los tests: una pasada ya. */
  scan: () => void;
}

export function createInterventionNotes({ request, doc = document, now = Date.now }: { request: Request; doc?: Document; now?: () => number }): InterventionNotes {
  let enabled = false;
  let stop: (() => void) | null = null;
  let account: string | null = null;
  let asked = new Set<string>();
  const cache = new Map<string, Entry>();
  const queue: string[] = [];
  const inflight = new Set<string>();

  /** Filas «Intervención [id]»: el id se muestra solo, entre corchetes, en su propio elemento. */
  const idRows = (): { id: string; idEl: Element; row: Element }[] => {
    const out: { id: string; idEl: Element; row: Element }[] = [];
    const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const value = node.nodeValue ?? '';
      if (value.length > 40 || !value.includes('[c')) continue;
      const idEl = node.parentElement;
      const id = idEl && INTERVENTION_ID_TEXT.exec((idEl.textContent ?? '').trim())?.[1];
      const row = idEl?.parentElement;
      if (id && row && !idEl.closest(`.${NOTE_CLASS}`)) out.push({ id, idEl, row });
    }
    return out;
  };

  const paint = (box: HTMLElement, entry: Entry | undefined): void => {
    const note = entry?.note;
    const state = !entry ? 'cargando' : note ? (isBlankResolution(note.resolution) ? 'vacia' : 'ok') : 'error';
    const key = `${state}|${note?.resolution ?? ''}|${note?.closedBy ?? ''}|${note?.category ?? ''}|${note?.closed ?? ''}`;
    if (box.dataset.key === key) return; // sin cambios: no tocar el DOM (no despierta al observador de Gavriel)
    box.dataset.key = key;
    box.replaceChildren();
    const label = doc.createElement('span');
    label.className = 'gv-ivres-label';
    label.textContent = 'Resolución';
    const body = doc.createElement('span');
    body.className = 'gv-ivres-text';
    if (state === 'cargando') body.textContent = '…';
    else if (state === 'error') body.textContent = 'no se pudo leer';
    else if (state === 'vacia') body.textContent = note!.closed ? 'sin resolución' : 'todavía abierta';
    else body.textContent = note!.resolution;
    box.classList.toggle('is-muted', state !== 'ok');
    box.append(label, body);
    if (note && (note.closedBy || note.category)) {
      const meta = doc.createElement('span');
      meta.className = 'gv-ivres-meta';
      if (note.category) {
        const dot = doc.createElement('i');
        dot.className = 'gv-ivres-dot';
        if (note.color) dot.style.background = note.color;
        meta.append(dot, note.category.replace(/\s*-\s*.*$/, '').replace(/^(\d+)\.\s*/, '$1 · '));
      }
      if (note.closedBy) meta.append(`${note.category ? ' — ' : ''}${note.closedBy}`);
      box.append(meta);
    }
  };

  const pump = (): void => {
    while (inflight.size < PARALLEL && queue.length > 0) {
      const id = queue.shift()!;
      inflight.add(id);
      void request(interventionPath(id))
        .then((reply) => {
          const note = reply && reply.status === 200 ? parseNote(reply.body) : null;
          cache.set(id, { at: now(), note, ...(note ? {} : { failed: true }) });
        })
        .catch(() => cache.set(id, { at: now(), note: null, failed: true }))
        .finally(() => {
          inflight.delete(id);
          scan();
          pump();
        });
    }
  };

  const fresh = (entry: Entry | undefined): boolean => !!entry && (entry.failed || entry.note?.closed === true || now() - entry.at < OPEN_RETRY_MS);

  const scan = guard('resoluciones', (): void => {
    if (!enabled) return;
    const here = accountIdFromLocation(location.pathname, location.search);
    if (here !== account) {
      account = here;
      asked = new Set();
      for (const [id, entry] of cache) if (entry.failed) cache.delete(id); // reintento en la próxima visita
    }
    if (!here) return;
    for (const { id, row } of idRows()) {
      let box = row.nextElementSibling instanceof HTMLElement && row.nextElementSibling.classList.contains(NOTE_CLASS) ? row.nextElementSibling : null;
      if (box && box.dataset.id !== id) {
        box.remove();
        box = null;
      }
      if (!box) {
        box = doc.createElement('div');
        box.className = NOTE_CLASS;
        box.dataset.id = id;
        row.after(box);
      }
      const entry = cache.get(id);
      if (!fresh(entry) && !queue.includes(id) && !inflight.has(id) && (asked.has(id) || asked.size < PER_ACCOUNT)) {
        asked.add(id);
        queue.push(id);
      }
      paint(box, entry);
    }
    pump();
  });

  return {
    scan,
    setEnabled(on) {
      enabled = on;
      if (on && !stop) stop = watchDom(scan, { delayMs: 300, fallbackMs: 3000, routes: /^\/monitoring-panel\/account-analysis\/?$/, name: 'resoluciones' });
      if (!on) {
        stop?.();
        stop = null;
        for (const box of doc.querySelectorAll(`.${NOTE_CLASS}`)) box.remove();
      }
    },
  };
}
