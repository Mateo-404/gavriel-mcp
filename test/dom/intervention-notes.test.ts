import { afterEach, describe, expect, test } from 'bun:test';
import { createInterventionNotes, NOTE_CLASS } from '../../src/content/intervention-notes';
import { ALLOWED_PATH } from '../../src/content/gavriel-api';
import { isBlankResolution, parseNote, trimIntervention } from '../../src/shared/intervention-note';
import { until } from '../until';

const ID_A = 'cmxc1ww2rwu85qk5oh0ql7jap';
const ID_B = 'cmxgz677e7n5nqk5of40jqln3';

/** La respuesta real de Gavriel trae la cuenta, sus zonas y los usuarios con correo: nada de eso debe cruzar. */
const full = (id: string, extra: Record<string, unknown> = {}): unknown => ({
  id,
  currentStatus: 'closed',
  resolution: 'nsr por apagado',
  account: { name: 'CLIENTE', address: 'CALLE 1', zones: [{ name: 'Cocina' }] },
  closedUser: { id: 'u1', username: 'Operadora Uno', email: 'op@x.com' },
  assignedUser: { id: 'u1', username: 'Operadora Uno', email: 'op@x.com' },
  category: { name: '99. No confirmada Resolución masiva', color: 'a020f0' },
  ...extra,
});

describe('resolución de la intervención (datos)', () => {
  test('el puente solo acepta una intervención por id', () => {
    expect(ALLOWED_PATH.test(`/api/interventions/${ID_A}`)).toBe(true);
    expect(ALLOWED_PATH.test('/api/interventions')).toBe(false);
    expect(ALLOWED_PATH.test(`/api/interventions/${ID_A}/close`)).toBe(false);
    expect(ALLOWED_PATH.test(`/api/interventions/account/${ID_A}`)).toBe(false);
    expect(ALLOWED_PATH.test('/api/interventions/../accounts')).toBe(false);
  });

  test('recorta la respuesta: sin cuenta, zonas, correos ni ids de usuarios', () => {
    const note = trimIntervention(full(ID_A));
    expect(note).toEqual({ closed: true, resolution: 'nsr por apagado', closedBy: 'Operadora Uno', category: '99. No confirmada Resolución masiva', color: '#a020f0' });
    expect(JSON.stringify(note)).not.toContain('@');
    expect(JSON.stringify(note)).not.toContain('CALLE');
    expect(parseNote(note)).toEqual(note);
    expect(trimIntervention({ nada: 1 })).toBeNull();
    expect(parseNote({ closed: true, color: 'red;background:url(x)' })?.color).toBeNull();
  });

  test('«.», «-» o vacía cuentan como sin resolución; «ok» no', () => {
    for (const r of ['', '.', '-', ' . ']) expect(isBlankResolution(r)).toBe(true);
    for (const r of ['ok', 'todo ok', 'nsr por apagado']) expect(isBlankResolution(r)).toBe(false);
  });
});

describe('resolución en los eventos de la cuenta', () => {
  afterEach(() => {
    history.replaceState(null, '', '/monitoring-panel'); // la ruta de los tests; no dejar la URL de la cuenta a los tests que siguen
    document.body.innerHTML = '';
  });

  test('agrega la línea debajo de cada intervención, una lectura por id, y se quita al apagarla', async () => {
    history.replaceState(null, '', '/monitoring-panel/account-analysis?accountId=acc1');
    document.body.innerHTML = `
      <div class="card"><div class="row"><span>Intervención</span> <span class="mono">[${ID_A}]</span></div><div>Categoría: 99</div></div>
      <div class="card"><div class="row"><span>Intervención</span> <span class="mono">[${ID_A}]</span></div></div>
      <div class="card"><div class="row"><span>Intervención</span> <span class="mono">[${ID_B}]</span></div></div>`;
    const asked: string[] = [];
    const notes = createInterventionNotes({
      request: async (path) => {
        asked.push(path);
        if (path.endsWith(ID_B)) return { status: 200, body: { closed: false, resolution: '', closedBy: '', category: '', color: null } };
        return { status: 200, body: trimIntervention(full(ID_A)) };
      },
    });
    notes.setEnabled(true);
    notes.scan();
    await until(() => [...document.querySelectorAll(`.${NOTE_CLASS}`)].every((b) => !b.textContent?.includes('…')));

    const boxes = [...document.querySelectorAll<HTMLElement>(`.${NOTE_CLASS}`)];
    expect(boxes).toHaveLength(3);
    expect(boxes[0]!.previousElementSibling?.className).toBe('row'); // justo debajo de «Intervención [id]»
    expect(boxes[0]!.querySelector('.gv-ivres-text')?.textContent).toBe('nsr por apagado');
    expect(boxes[0]!.textContent).toContain('99 · No confirmada Resolución masiva');
    expect(boxes[0]!.textContent).toContain('Operadora Uno');
    expect(boxes[2]!.textContent).toContain('todavía abierta');
    expect(boxes[2]!.classList.contains('is-muted')).toBe(true);
    expect(asked.filter((p) => p.endsWith(ID_A))).toHaveLength(1); // dos tarjetas de la misma intervención: un solo pedido

    notes.scan(); // otra pasada: la cerrada no se vuelve a pedir
    await new Promise((r) => setTimeout(r, 20));
    expect(asked.filter((p) => p.endsWith(ID_A))).toHaveLength(1);

    notes.setEnabled(false);
    expect(document.querySelectorAll(`.${NOTE_CLASS}`)).toHaveLength(0);
  });

  test('fuera de la cuenta no pide nada; un error se muestra sin reintentar en cada pasada', async () => {
    history.replaceState(null, '', '/monitoring-panel');
    document.body.innerHTML = `<div class="row"><span>[${ID_A}]</span></div>`;
    let asked = 0;
    const notes = createInterventionNotes({ request: async () => (asked++, { status: 401 }) });
    notes.setEnabled(true);
    notes.scan();
    await new Promise((r) => setTimeout(r, 20));
    expect(asked).toBe(0);

    history.replaceState(null, '', '/monitoring-panel/account-analysis?accountId=acc2');
    notes.scan();
    await until(() => document.querySelector(`.${NOTE_CLASS}`)?.textContent?.includes('no se pudo leer') === true);
    notes.scan();
    await new Promise((r) => setTimeout(r, 20));
    expect(asked).toBe(1);
    notes.setEnabled(false);
  });
});
