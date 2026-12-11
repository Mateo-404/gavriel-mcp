import { describe, expect, test } from 'bun:test';
import { type PlanProbe, type PrimaryAction, planPrimary } from '../src/content/ctrl-enter';

/** Pantalla de mentira: todo apagado salvo lo que se pida; cuenta cuántas veces se consultó cada sonda. */
function screen(on: Partial<Record<keyof PlanProbe, boolean>> = {}) {
  const asked: string[] = [];
  const probe = Object.fromEntries(
    (['dialogPrimary', 'calling', 'answer', 'dialReady', 'panelActive', 'editing', 'modal', 'hasSelection', 'bulkButton', 'closeButton', 'pageButton'] as const).map((key) => [
      key,
      () => (asked.push(key), on[key] === true),
    ]),
  ) as unknown as PlanProbe;
  return { probe, asked };
}
const plan = (on: Partial<Record<keyof PlanProbe, boolean>>): PrimaryAction | null => planPrimary(screen(on).probe);

describe('Ctrl+Enter: qué hace según la pantalla', () => {
  test('sin nada que hacer no intercepta la tecla', () => {
    expect(plan({})).toBeNull();
  });

  test('un diálogo abierto manda sobre todo lo demás', () => {
    expect(plan({ dialogPrimary: true, calling: true, answer: true, dialReady: true, panelActive: true, hasSelection: true, bulkButton: true, closeButton: true })).toBe('confirm');
  });

  test('Ctrl+Enter nunca corta: en llamada cierra lo que haya (selección, masivo, intervención) y si no, solo avisa', () => {
    expect(plan({ calling: true, panelActive: true, hasSelection: true })).toBe('closeSelected');
    expect(plan({ calling: true, panelActive: true, bulkButton: true })).toBe('bulk');
    expect(plan({ calling: true, closeButton: true })).toBe('close');
    expect(plan({ calling: true, dialogPrimary: true })).toBe('confirm');
    // en llamada no atiende otra ni marca (dejaría la actual en espera)
    expect(plan({ calling: true, answer: true, dialReady: true })).toBe('hangupHint');
    expect(plan({ calling: true })).toBe('hangupHint');
    for (const on of [{}, { answer: true }, { closeButton: true }, { panelActive: true, hasSelection: true }, { editing: true }]) expect(plan({ calling: true, ...on })).not.toBe('hangup');
  });

  test('sin llamada: atender, después marcar', () => {
    expect(plan({ answer: true, dialReady: true, closeButton: true })).toBe('answer');
    expect(plan({ dialReady: true, closeButton: true })).toBe('dial');
  });

  test('en el panel: tarjetas seleccionadas (cierre rápido) antes que «Procesar masivo»', () => {
    expect(plan({ panelActive: true, hasSelection: true, bulkButton: true })).toBe('closeSelected');
    expect(plan({ panelActive: true, bulkButton: true })).toBe('bulk');
    expect(plan({ panelActive: true })).toBeNull();
  });

  test('escribiendo en un campo o con un menú abierto, el panel y «Cerrar intervención» no se tocan', () => {
    for (const block of [{ editing: true }, { modal: true }]) {
      expect(plan({ panelActive: true, hasSelection: true, ...block })).toBeNull();
      expect(plan({ panelActive: true, bulkButton: true, ...block })).toBeNull();
      expect(plan({ closeButton: true, ...block })).toBeNull();
    }
    // confirmar un diálogo vale aunque estés escribiendo; en llamada, escribiendo, solo el aviso
    expect(plan({ calling: true, editing: true })).toBe('hangupHint');
    expect(plan({ dialogPrimary: true, editing: true, modal: true })).toBe('confirm');
  });

  test('«Cerrar intervención» solo en una cuenta intervenida y sin diálogos ni campos de por medio', () => {
    expect(plan({ closeButton: true })).toBe('close');
    expect(plan({ closeButton: true, panelActive: false })).toBe('close');
    // en el panel con filtro activo gana «Procesar masivo», que es lo que se ve ahí
    expect(plan({ closeButton: true, panelActive: true, bulkButton: true })).toBe('bulk');
  });

  test('es perezosa: después de decidir no consulta las sondas caras que siguen (recorren todos los botones)', () => {
    const confirm = screen({ dialogPrimary: true });
    planPrimary(confirm.probe);
    expect(confirm.asked).toEqual(['dialogPrimary']);

    const answer = screen({ answer: true });
    planPrimary(answer.probe);
    expect(answer.asked).toEqual(['dialogPrimary', 'calling', 'answer']);

    // sin nada que hacer sí se consultan todas, una vez cada una como mucho en el camino del panel
    const idle = screen({});
    planPrimary(idle.probe);
    expect(idle.asked).toEqual(['dialogPrimary', 'calling', 'answer', 'dialReady', 'panelActive', 'editing', 'modal', 'closeButton', 'pageButton']);
  });
});

describe('Ctrl+Enter: botón principal de la pantalla', () => {
  const base = { dialogPrimary: () => false, calling: () => false, answer: () => false, dialReady: () => false, panelActive: () => false, editing: () => false, modal: () => false, hasSelection: () => false, bulkButton: () => false, closeButton: () => false };
  test('sin nada más, aprieta el botón principal (Nuevo Ticket, Buscar); en llamada también, sin cortar', () => {
    expect(planPrimary({ ...base, pageButton: () => true })).toBe('page');
    expect(planPrimary({ ...base, calling: () => true, pageButton: () => true })).toBe('page');
    expect(planPrimary({ ...base, pageButton: () => false })).toBeNull();
  });
  test('lo de siempre gana: diálogo, cerrar intervención; con un menú abierto, nada', () => {
    expect(planPrimary({ ...base, dialogPrimary: () => true, pageButton: () => true })).toBe('confirm');
    expect(planPrimary({ ...base, closeButton: () => true, pageButton: () => true })).toBe('close');
    expect(planPrimary({ ...base, modal: () => true, pageButton: () => true })).toBeNull();
  });
});
