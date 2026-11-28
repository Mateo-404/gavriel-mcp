import { describe, expect, test } from 'bun:test';
import { type PlanProbe, type PrimaryAction, planPrimary } from '../src/content/ctrl-enter';

/** Pantalla de mentira: todo apagado salvo lo que se pida; cuenta cuántas veces se consultó cada sonda. */
function screen(on: Partial<Record<keyof PlanProbe, boolean>> = {}) {
  const asked: string[] = [];
  const probe = Object.fromEntries(
    (['dialogPrimary', 'calling', 'answer', 'dialReady', 'panelActive', 'editing', 'modal', 'hasSelection', 'bulkButton', 'closeButton'] as const).map((key) => [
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

  test('prioridad entre llamadas: cortar, después atender, después marcar', () => {
    expect(plan({ calling: true, answer: true, dialReady: true })).toBe('hangup');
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
    // pero cortar, atender y confirmar un diálogo valen aunque estés escribiendo
    expect(plan({ calling: true, editing: true })).toBe('hangup');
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

    const hangup = screen({ calling: true });
    planPrimary(hangup.probe);
    expect(hangup.asked).toEqual(['dialogPrimary', 'calling']);

    // sin nada que hacer sí se consultan todas, una vez cada una como mucho en el camino del panel
    const idle = screen({});
    planPrimary(idle.probe);
    expect(idle.asked).toEqual(['dialogPrimary', 'calling', 'answer', 'dialReady', 'panelActive', 'editing', 'modal', 'closeButton']);
  });
});
