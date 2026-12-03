import { describe, expect, test } from 'bun:test';
import { parseObservation } from '../src/shared/intervention-actions';
import { ago, createObservationTip } from '../src/content/observation-tip';

const open = (over: Record<string, unknown> = {}): unknown => ({
  openIntervention: {
    id: 'i1',
    currentStatus: 'observation',
    updatedAt: '2026-12-03T02:56:31.512Z',
    assignedUser: { username: 'Operadora Uno' },
    interventionActions: [{ action: 'en observación', description: 'Cliente avisó que corta la luz por obra', createdAt: '2026-12-03T02:56:31.528Z' }],
    ...over,
  },
  pendingEventsCount: 0,
});

describe('parseObservation', () => {
  test('toma quién, cuándo y el motivo de la última acción «en observación»', () => {
    expect(parseObservation(open())).toEqual({ by: 'Operadora Uno', since: '2026-12-03T02:56:31.528Z', reason: 'Cliente avisó que corta la luz por obra' });
    const two = open({
      interventionActions: [
        { action: 'en observación', description: 'viejo', createdAt: '2026-12-03T01:00:00Z' },
        { action: 'llamada', description: 'otra cosa', createdAt: '2026-12-03T03:00:00Z' },
        { action: 'en observación', description: 'nuevo', createdAt: '2026-12-03T02:00:00Z' },
      ],
    });
    expect(parseObservation(two)?.reason).toBe('nuevo');
  });

  test('un motivo vacío o de solo un punto queda en null', () => {
    for (const description of ['', '.', ' . ', '-', '...']) {
      expect(parseObservation(open({ interventionActions: [{ action: 'en observación', description, createdAt: 'x' }] }))?.reason).toBeNull();
    }
  });

  test('si no está en observación, o la forma no es la esperada, no devuelve nada', () => {
    expect(parseObservation(open({ currentStatus: 'in_progress' }))).toBeNull();
    expect(parseObservation({ openIntervention: null })).toBeNull();
    expect(parseObservation('nada')).toBeNull();
    expect(parseObservation(null)).toBeNull();
  });

  test('sin acciones usa la fecha de la intervención y no inventa motivo', () => {
    expect(parseObservation(open({ interventionActions: [] }))).toEqual({ by: 'Operadora Uno', since: '2026-12-03T02:56:31.512Z', reason: null });
  });
});

describe('ago', () => {
  const now = Date.parse('2026-12-03T12:00:00Z');
  test('minutos, horas y días', () => {
    expect(ago('2026-12-03T11:59:40Z', now)).toBe('hace menos de 1 min');
    expect(ago('2026-12-03T11:45:00Z', now)).toBe('hace 15 min');
    expect(ago('2026-12-03T09:00:00Z', now)).toBe('hace 3 h');
    expect(ago('2026-11-28T12:00:00Z', now)).toBe('hace 5 d');
    expect(ago(null, now)).toBe('');
  });
});

/** Tarjeta de Gavriel dentro de una columna con su encabezado. */
function mount(column: string): { card: HTMLElement; doc: Document } {
  const doc = document.implementation.createHTMLDocument('t');
  doc.body.innerHTML = `<div class="monitoring-panel-column-card"><button>${column} 1</button><div class="monitoring-panel-event-card"><span class="monitoring-panel-card-title">CLIENTE DE PRUEBA <span class="font-normal">1234</span></span></div></div>`;
  return { card: doc.querySelector<HTMLElement>('.monitoring-panel-event-card')!, doc };
}
const hover = (card: Element): void => void card.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

describe('cartelito de observación', () => {
  test('tras un instante sobre la tarjeta de «En observación» pide el motivo una vez y lo muestra; al salir se va', async () => {
    const { card, doc } = mount('EN OBSERVACIÓN');
    const paths: string[] = [];
    const tip = createObservationTip({
      call: async (request) => {
        paths.push(String(request.path));
        return { status: 200, body: open() };
      },
      byNumber: (n) => (n === '1234' ? { id: 'acc9', name: 'CLIENTE DE PRUEBA' } : null),
      doc,
      hoverMs: 0,
    });
    tip.setEnabled(true);
    hover(card);
    await wait(30);
    const box = doc.querySelector('.gv-obstip')!;
    expect(box.textContent).toContain('En observación · por Operadora Uno');
    expect(box.textContent).toContain('Cliente avisó que corta la luz por obra');
    expect(paths).toEqual(['/api/interventions/account/acc9/open']);

    card.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: doc.body }));
    expect(doc.querySelector('.gv-obstip')).toBeNull();
    hover(card);
    await wait(30);
    expect(paths).toHaveLength(1); // la caché corta evita repetir el pedido
    tip.setEnabled(false);
    expect(doc.querySelector('.gv-obstip')).toBeNull();
  });

  test('sin motivo escrito lo dice; en otra columna, o con la cuenta fuera del índice, no hace nada', async () => {
    const a = mount('EN OBSERVACIÓN');
    const tipA = createObservationTip({ call: async () => ({ status: 200, body: open({ interventionActions: [{ action: 'en observación', description: '.', createdAt: 'x' }] }) }), byNumber: () => ({ id: 'a', name: 'CLIENTE DE PRUEBA' }), doc: a.doc, hoverMs: 0 });
    tipA.setEnabled(true);
    hover(a.card);
    await wait(30);
    expect(a.doc.querySelector('.gv-obstip')!.textContent).toContain('Sin motivo escrito.');
    tipA.setEnabled(false);

    const b = mount('NUEVO');
    let calls = 0;
    const tipB = createObservationTip({ call: async () => (calls++, null), byNumber: () => ({ id: 'a', name: 'CLIENTE DE PRUEBA' }), doc: b.doc, hoverMs: 0 });
    tipB.setEnabled(true);
    hover(b.card);
    await wait(30);
    expect(calls).toBe(0);
    expect(b.doc.querySelector('.gv-obstip')).toBeNull();
    tipB.setEnabled(false);

    const c = mount('EN OBSERVACIÓN');
    const tipC = createObservationTip({ call: async () => (calls++, null), byNumber: () => null, doc: c.doc, hoverMs: 0 });
    tipC.setEnabled(true);
    hover(c.card);
    await wait(30);
    expect(calls).toBe(0);
    tipC.setEnabled(false);
  });

  test('si el pedido falla muestra que no se pudo leer; el nombre distinto del índice no se acepta', async () => {
    const { card, doc } = mount('EN OBSERVACIÓN');
    const tip = createObservationTip({ call: async () => ({ status: 500 }), byNumber: () => ({ id: 'a', name: 'CLIENTE DE PRUEBA' }), doc, hoverMs: 0 });
    tip.setEnabled(true);
    hover(card);
    await wait(30);
    expect(doc.querySelector('.gv-obstip')!.textContent).toContain('No se pudo leer el motivo.');
    tip.setEnabled(false);

    const other = mount('EN OBSERVACIÓN');
    let calls = 0;
    const tip2 = createObservationTip({ call: async () => (calls++, null), byNumber: () => ({ id: 'a', name: 'OTRA CUENTA' }), doc: other.doc, hoverMs: 0 });
    tip2.setEnabled(true);
    hover(other.card);
    await wait(30);
    expect(calls).toBe(0);
    tip2.setEnabled(false);
  });
});
