import { describe, expect, test } from 'bun:test';
import { AUTOSAVE_MS, type Draft, type SaveState, RETRY_MS, countWords, createLogSync, preferDraft } from '../src/shared/log-sync';

/** Reloj y timers falsos: se avanzan a mano, sin esperas reales. */
function harness(replies: { ok: boolean; status: number; error?: string; actualizado?: string }[] = []) {
  let clock = 1_000;
  const timers = new Map<number, { at: number; fn: () => void }>();
  let next = 1;
  const drafts = new Map<string, Draft>();
  const puts: { fecha: string; texto: string; base: string }[] = [];
  const states: SaveState[] = [];
  let release: (() => void) | null = null;
  let hold = false;
  const sync = createLogSync({
    put: async (fecha, texto, base) => {
      puts.push({ fecha, texto, base });
      if (hold) await new Promise<void>((r) => (release = r));
      return replies.shift() ?? { ok: true, status: 200, actualizado: `2026-12-13T10:00:${String(puts.length).padStart(2, '0')}Z` };
    },
    loadDraft: async (f) => drafts.get(f) ?? null,
    saveDraft: (f, d) => void drafts.set(f, d),
    dropDraft: (f) => void drafts.delete(f),
    now: () => new Date(clock).toISOString(),
    setTimer: (fn, ms) => {
      const id = next++;
      timers.set(id, { at: clock + ms, fn });
      return id;
    },
    clearTimer: (id) => void timers.delete(id as number),
    onState: (s) => void states.push(s),
  });
  const advance = async (ms: number) => {
    clock += ms;
    for (const [id, t] of [...timers]) if (t.at <= clock) (timers.delete(id), t.fn());
    await new Promise((r) => setTimeout(r, 0));
  };
  return { sync, drafts, puts, states, advance, hold: (v: boolean) => (hold = v), release: () => release?.() };
}

const HOJA = { fecha: '2026-12-13', texto: 'inicio', actualizado: '2026-12-13T09:00:00Z', trabadaPor: '' };

describe('bitácora: guardado sin perder nada (como Miguel)', () => {
  test('cada cambio queda en el navegador y se sube una sola vez a los 2 s; al subir se borra el borrador', async () => {
    const h = harness();
    await h.sync.open(HOJA);
    h.sync.write('inicio a');
    h.sync.write('inicio ab');
    expect(h.drafts.get(HOJA.fecha)?.texto).toBe('inicio ab');
    expect(h.puts).toHaveLength(0);
    await h.advance(AUTOSAVE_MS);
    expect(h.puts).toEqual([{ fecha: HOJA.fecha, texto: 'inicio ab', base: HOJA.actualizado }]);
    expect(h.drafts.has(HOJA.fecha)).toBe(false);
    expect(h.states.at(-1)?.kind).toBe('ok');
  });

  test('una sola subida a la vez: lo escrito mientras viaja se sube después, con la base nueva', async () => {
    const h = harness();
    await h.sync.open(HOJA);
    h.hold(true);
    h.sync.write('uno');
    const first = h.sync.flush();
    h.sync.write('uno dos');
    const second = h.sync.flush();
    expect(h.puts).toHaveLength(1);
    h.hold(false);
    h.release();
    await first;
    await second;
    expect(h.puts.map((p) => p.texto)).toEqual(['uno', 'uno dos']);
    expect(h.puts[1]!.base).toBe('2026-12-13T10:00:01Z');
  });

  test('sin conexión: queda local, avisa y reintenta cada 10 s hasta que sube', async () => {
    const h = harness([{ ok: false, status: 0, error: 'Miguel no responde.' }]);
    await h.sync.open(HOJA);
    h.sync.write('sin red');
    await h.sync.flush();
    expect(h.states.at(-1)?.kind).toBe('offline');
    expect(h.drafts.get(HOJA.fecha)?.texto).toBe('sin red');
    expect(h.sync.dirty()).toBe(true);
    await h.advance(RETRY_MS);
    expect(h.puts).toHaveLength(2);
    expect(h.states.at(-1)?.kind).toBe('ok');
    expect(h.drafts.has(HOJA.fecha)).toBe(false);
  });

  test('hoja trabada (409): no se insiste y el borrador queda', async () => {
    const h = harness([{ ok: false, status: 409, error: 'Hay que enviar la del 12' }]);
    await h.sync.open(HOJA);
    h.sync.write('nuevo');
    await h.sync.flush();
    expect(h.states.at(-1)).toEqual({ kind: 'locked', message: 'Hay que enviar la del 12' });
    h.sync.write('nuevo 2');
    await h.advance(RETRY_MS * 3);
    expect(h.puts).toHaveLength(1);
    expect(h.drafts.get(HOJA.fecha)?.texto).toBe('nuevo 2');
  });

  test('al abrir gana el borrador local si es distinto y más nuevo, y se sube solo', async () => {
    const h = harness();
    h.drafts.set(HOJA.fecha, { texto: 'escrito sin red', en: '2026-12-13T09:30:00Z' });
    const opened = await h.sync.open(HOJA);
    expect(opened).toEqual({ texto: 'escrito sin red', recovered: true });
    await h.advance(0);
    expect(h.puts.map((p) => p.texto)).toEqual(['escrito sin red']);
  });

  test('preferDraft: no gana un borrador viejo, igual o con la hoja trabada', () => {
    expect(preferDraft(HOJA, null)).toBe(false);
    expect(preferDraft(HOJA, { texto: 'x', en: '2026-12-13T08:00:00Z' })).toBe(false);
    expect(preferDraft(HOJA, { texto: 'inicio', en: '2026-12-13T10:00:00Z' })).toBe(false);
    expect(preferDraft({ ...HOJA, trabadaPor: '2026-12-12' }, { texto: 'x', en: '2026-12-13T10:00:00Z' })).toBe(false);
    expect(preferDraft({ ...HOJA, actualizado: '' }, { texto: 'x', en: '2026-12-13T08:00:00Z' })).toBe(true);
  });

  test('countWords cuenta palabras con acentos y números', () => {
    expect(countWords('Cuenta #0602 — Nicolás llamó 2 veces')).toBe(6);
    expect(countWords('')).toBe(0);
  });
});

describe('bitácora: datos de la hoja', () => {
  test('shiftOf, longDate, sheetState y splitTimes', async () => {
    const { shiftOf, longDate, sheetState, splitTimes } = await import('../src/shared/log-sync');
    expect([shiftOf('06:00'), shiftOf('13:59'), shiftOf('14:00'), shiftOf('22:00'), shiftOf('03:10')]).toEqual(['mañana', 'mañana', 'tarde', 'noche', 'noche']);
    expect(longDate('2026-12-13', new Date('2026-12-13T12:00:00Z'))).toBe('domingo 13 de diciembre');
    expect(longDate('2025-12-13', new Date('2026-12-13T12:00:00Z'))).toContain('2025');
    const base = { fecha: '2026-12-12', hoy: '2026-12-13', trabadaPor: '', enviada: false };
    expect(sheetState(base, 'algo')).toBe('late');
    expect(sheetState({ ...base, enviada: true }, 'algo')).toBe('sent');
    expect(sheetState({ ...base, trabadaPor: '2026-12-11' }, '')).toBe('locked');
    expect(sheetState({ ...base, fecha: '2026-12-13' }, ' ')).toBe('empty');
    expect(sheetState({ ...base, fecha: '2026-12-13' }, 'x')).toBe('draft');
    expect(splitTimes('22:10 — llamé a las 9:05')).toEqual([{ v: '22:10', time: true }, { v: ' — llamé a las ', time: false }, { v: '9:05', time: true }]);
  });
});
