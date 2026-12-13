/**
 * Guardado de «Mi bitácora», con las mismas garantías que el de Miguel (src/mensajes2/useBitacora.js), porque acá se pierde
 * trabajo si falla:
 *   1. Cada cambio se guarda primero en este navegador (sobrevive a un corte de luz, de internet o a cerrar la pestaña).
 *   2. A los 2 s de dejar de escribir se sube; si Miguel no responde, se reintenta cada 10 s.
 *   3. Una sola subida a la vez: dos PUT cruzados podrían dejar en Miguel el texto viejo.
 *   4. Al abrir la hoja, si lo del navegador es distinto y más nuevo que lo de Miguel, gana el navegador (se escribió sin
 *      conexión) y se sube.
 *   5. Hoja trabada (hay una vieja sin enviar): no se sube nada; el borrador local queda para después.
 * Nunca se descarta texto local que Miguel no tenga. Sin DOM: el reloj, el almacén y el PUT se inyectan (tests).
 */

export type SaveState =
  | { kind: 'idle' }
  | { kind: 'saving' }
  | { kind: 'ok'; at: string }
  | { kind: 'offline' }
  | { kind: 'rejected'; message: string }
  | { kind: 'locked'; message: string };

export interface Draft {
  texto: string;
  en: string;
}

export interface LogSyncDeps {
  put: (fecha: string, texto: string, base: string) => Promise<{ ok: boolean; status: number; error?: string; actualizado?: string }>;
  loadDraft: (fecha: string) => Promise<Draft | null>;
  saveDraft: (fecha: string, draft: Draft) => void;
  dropDraft: (fecha: string) => void;
  now: () => string;
  setTimer: (fn: () => void, ms: number) => unknown;
  clearTimer: (id: unknown) => void;
  onState: (state: SaveState) => void;
}

export const AUTOSAVE_MS = 2000;
export const RETRY_MS = 10_000;

export interface HojaRemota {
  fecha: string;
  texto: string;
  actualizado: string;
  trabadaPor: string;
}

/** ¿Gana el borrador del navegador? Distinto, no trabada y más nuevo que lo guardado en Miguel (o Miguel sin guardar). */
export const preferDraft = (hoja: HojaRemota, draft: Draft | null): draft is Draft =>
  !!draft && !hoja.trabadaPor && draft.texto !== hoja.texto && (!hoja.actualizado || draft.en > hoja.actualizado);

export interface LogSync {
  /** Abre la hoja; devuelve el texto a mostrar (el borrador local si gana) y si se recuperó texto escrito sin conexión. */
  open: (hoja: HojaRemota) => Promise<{ texto: string; recovered: boolean }>;
  write: (texto: string) => void;
  /** Sube ya lo pendiente (Ctrl+S, al ocultar la pestaña o al cerrar). */
  flush: () => Promise<void>;
  dirty: () => boolean;
  text: () => string;
  stop: () => void;
}

export function createLogSync(deps: LogSyncDeps): LogSync {
  let fecha = '';
  let texto = '';
  let base = '';
  let locked = false;
  let dirty = false;
  let inflight: Promise<void> | null = null;
  let timer: unknown;
  let retry: unknown;
  let stopped = false;

  const schedule = (ms: number): void => {
    deps.clearTimer(timer);
    timer = deps.setTimer(() => void upload(), ms);
  };

  const upload = async (): Promise<void> => {
    if (inflight) {
      await inflight.catch(() => undefined);
      return dirty ? upload() : undefined;
    }
    if (!dirty || !fecha || locked || stopped) return;
    dirty = false;
    const sent = texto;
    deps.onState({ kind: 'saving' });
    inflight = (async () => {
      const r = await deps.put(fecha, sent, base);
      if (r.ok) {
        if (r.actualizado) base = r.actualizado;
        if (!dirty) {
          deps.dropDraft(fecha); // Miguel ya lo tiene
          deps.onState({ kind: 'ok', at: r.actualizado || deps.now() });
        }
        return;
      }
      dirty = true; // no se pierde: queda en el navegador y se reintenta
      if (r.status === 409) {
        locked = true;
        deps.onState({ kind: 'locked', message: r.error || 'La hoja está trabada o cambió en otro lado.' });
        return;
      }
      deps.onState(r.status === 0 || r.status >= 500 || r.status === 429 ? { kind: 'offline' } : { kind: 'rejected', message: r.error || `Miguel respondió ${r.status}.` });
      if (r.status === 0 || r.status >= 500 || r.status === 429) {
        deps.clearTimer(retry);
        retry = deps.setTimer(() => void upload(), RETRY_MS);
      }
    })().finally(() => {
      inflight = null;
    });
    return inflight;
  };

  return {
    async open(hoja) {
      fecha = hoja.fecha;
      base = hoja.actualizado;
      locked = !!hoja.trabadaPor;
      const draft = await deps.loadDraft(fecha).catch(() => null);
      if (preferDraft(hoja, draft)) {
        texto = draft.texto;
        dirty = true;
        void upload();
        return { texto, recovered: true };
      }
      texto = hoja.texto;
      dirty = false;
      deps.onState(hoja.actualizado ? { kind: 'ok', at: hoja.actualizado } : { kind: 'idle' });
      return { texto, recovered: false };
    },
    write(next) {
      if (!fecha || next === texto) return;
      texto = next;
      dirty = true;
      deps.saveDraft(fecha, { texto: next, en: deps.now() });
      if (locked) return;
      deps.onState({ kind: 'saving' });
      schedule(AUTOSAVE_MS);
    },
    flush: () => {
      deps.clearTimer(timer);
      return upload();
    },
    dirty: () => dirty,
    text: () => texto,
    stop() {
      stopped = true;
      deps.clearTimer(timer);
      deps.clearTimer(retry);
    },
  };
}

/** Palabras de la hoja (como el contador de Miguel). */
export const countWords = (t: string): number => (t.match(/[\p{L}\p{N}]+/gu) ?? []).length;
