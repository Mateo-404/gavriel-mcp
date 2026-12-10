import { describe, expect, test } from 'bun:test';
import { CLOSE_TEMPLATES, buildResolution, templateByNumber } from '../src/shared/close-templates';
import { MAX_RESOLUTION, parseCategories, pickCategoryByCode } from '../src/shared/intervention-actions';

/** Las categorías activas de Gavriel leídas el 6/12/2026 (id y nombre). */
const REAL = parseCategories([
  { id: 'c01', name: '01. Confirmación humana directa (AVISO A 911)' },
  { id: 'c09', name: '09. Confirmación nocturna por no contestación del titular del objetivo (AVISO A 911)' },
  { id: 'c10', name: '10. Confirmación por solicitud expresa del titular del objetivo (AVISO A 911)' },
  { id: 'c11', name: '11. Confirmación por imposibilidad de identificación del titular o contacto (AVISO A 911)' },
  { id: 'c21', name: '21.No confirmada (SIN AVISO A 911)' },
  { id: 'c22', name: '22.Falsa Alerta - Cancelada-Desactivada (SIN AVISO A 911)' },
  { id: 'c89', name: '89.No confirmada Prueba' },
  { id: 'c90', name: '90.No confirmada Falla Tecnica-usar con cautela-No Abusar' },
  { id: 'c91', name: '91. No confirmada FALLA DE COMUNICACIÓN' },
  { id: 'c99', name: '99. No confirmada Resolución masiva' },
]);

describe('plantillas de cierre', () => {
  test('son ocho, numeradas de 1 a 8, y la 1 es «Cliente todo ok»', () => {
    expect(CLOSE_TEMPLATES.map((t) => t.n)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(templateByNumber(1)).toMatchObject({ label: 'Cliente todo ok', code: '22', withName: true, text: 'Cliente indica que se encuentra Todo en Orden, otorgó la Clave de manera Correcta.' });
    expect(templateByNumber(6)?.label).toBe('Llama al titular');
    expect(templateByNumber(9)).toBeNull();
    expect(templateByNumber(0)).toBeNull();
  });

  test('los números de los atajos de Text Blaze se respetan: 1 todo ok, 2 «2 rondas», 3 «corroborar»', () => {
    expect(templateByNumber(2)?.label).toBe('2 rondas de llamados');
    expect(templateByNumber(3)?.label).toBe('Va a corroborar');
  });

  test('cada plantilla encuentra exactamente una categoría real', () => {
    const expected: Record<number, string> = { 1: 'c22', 2: 'c21', 3: 'c21', 4: 'c22', 5: 'c22', 6: 'c21', 7: 'c90', 8: 'c90' };
    for (const t of CLOSE_TEMPLATES) expect(pickCategoryByCode(REAL, t.code)?.id).toBe(expected[t.n]!);
  });

  test('con una categoría duplicada o ausente no se elige ninguna', () => {
    const doble = [...REAL, { id: 'x', name: '21. Otra' }];
    expect(pickCategoryByCode(doble, '21')).toBeNull();
    expect(pickCategoryByCode(REAL.filter((c) => !c.name.startsWith('22')), '22')).toBeNull();
  });

  test('las que llevan nombre: «NOMBRE → texto»; sin nombre no se arma', () => {
    const t6 = templateByNumber(3)!;
    expect(buildResolution(t6, 'JUAN  PÉREZ ')).toBe('JUAN PÉREZ → Cliente va a Corroborar. Otorga la Clave Bien.');
    expect(buildResolution(t6, null)).toBeNull();
    expect(buildResolution(t6, '   ')).toBeNull();
  });

  test('las que no llevan nombre salen igual con o sin él, y nunca lo usan', () => {
    const t3 = templateByNumber(7)!;
    expect(buildResolution(t3, null)).toBe('Se encuentra Todo en Orden en Receptora.');
    expect(buildResolution(t3, 'JUAN')).toBe('Se encuentra Todo en Orden en Receptora.');
  });

  test('el texto de la 7 está corregido y todas entran en el tope de Gavriel', () => {
    expect(templateByNumber(8)!.text).toBe('Dispositivo Restaura la Comunicación Correctamente.');
    for (const t of CLOSE_TEMPLATES) expect(buildResolution(t, 'NOMBRE DE CLIENTE BASTANTE LARGO')!.length).toBeLessThanOrEqual(MAX_RESOLUTION);
  });

  test('un nombre que hace pasar el tope no se recorta: no se cierra', () => {
    expect(buildResolution(templateByNumber(4)!, 'X'.repeat(MAX_RESOLUTION))).toBeNull();
  });
});
