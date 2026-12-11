import { describe, expect, test } from 'bun:test';
import { CATEGORY_COLOR, CLOSE_TEMPLATES, buildResolution, templateByKey, templateByNumber } from '../src/shared/close-templates';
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

/** Luminancia relativa y contraste según WCAG 2.x. */
const channel = (v: number): number => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const luminance = (hex: string): number => {
  const [r, g, b] = [1, 3, 5].map((i) => channel(Number.parseInt(hex.slice(i, i + 2), 16) / 255)) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string): number => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};

describe('colores de las categorías', () => {
  test('cada categoría tiene su propio color (antes 21 y 22 eran el mismo azul)', () => {
    expect(new Set(Object.values(CATEGORY_COLOR)).size).toBe(3);
  });

  test('sobre la tarjeta oscura (#171717) pasan el contraste 4,5:1 de WCAG, y con texto negro encima (porción elegida) también', () => {
    for (const color of Object.values(CATEGORY_COLOR)) {
      expect(contrast(color, '#171717')).toBeGreaterThanOrEqual(4.5);
      expect(contrast(color, '#000000')).toBeGreaterThanOrEqual(4.5);
    }
  });

  test('cada plantilla lleva el color de su categoría', () => {
    for (const t of CLOSE_TEMPLATES) expect(t.color).toBe(CATEGORY_COLOR[t.code]);
  });
});

describe('plantillas de cierre', () => {
  test('las letras de los atajos de Text Blaze (e, w, b, r, s) y los números abren la misma plantilla, sin importar mayúsculas', () => {
    expect(templateByKey('e')?.label).toBe('Error de cliente');
    expect(templateByKey('E')?.label).toBe('Error de cliente');
    expect(templateByKey('w')?.n).toBe(10); // .w de Text Blaze = «Notificado»
    expect(templateByKey('m')?.n).toBe(5);
    expect(templateByKey('v')?.n).toBe(9);
    expect(templateByKey('0')?.n).toBe(10);
    expect(templateByKey('b')?.n).toBe(6);
    expect(templateByKey('r')?.n).toBe(7);
    expect(templateByKey('s')?.n).toBe(8);
    expect(templateByKey('2')?.label).toBe('2 rondas de llamados');
    expect(templateByKey('z')).toBeNull();
  });

  test('no hay dos plantillas con la misma letra, y ninguna letra es un número', () => {
    const keys = CLOSE_TEMPLATES.map((t) => t.key).filter(Boolean);
    expect(new Set(keys).size).toBe(keys.length);
    for (const k of keys) expect(k).toMatch(/^[a-z]$/);
  });

  test('son diez, numeradas de 1 a 10 (la 10 con 0), y la 1 es «Cliente todo ok»', () => {
    expect(CLOSE_TEMPLATES.map((t) => t.n)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(templateByNumber(1)).toMatchObject({ label: 'Cliente todo ok', code: '22', withName: true, text: 'Cliente indica que se encuentra Todo en Orden, otorgó la Clave de manera Correcta.' });
    expect(templateByNumber(6)?.label).toBe('Llama al titular');
    expect(templateByNumber(9)).toMatchObject({ code: '22', withName: false, text: 'No se detectaron anomalías durante el proceso de verificación de video.' });
    expect(templateByNumber(0)).toMatchObject({ n: 10, code: '21', withName: false, text: 'Cliente Notificado mediante WhatsApp.' });
    expect(templateByNumber(11)).toBeNull();
  });

  test('los números de los atajos de Text Blaze se respetan: 1 todo ok, 2 «2 rondas», 3 «corroborar»', () => {
    expect(templateByNumber(2)?.label).toBe('2 rondas de llamados');
    expect(templateByNumber(3)?.label).toBe('Va a corroborar');
  });

  test('cada plantilla encuentra exactamente una categoría real', () => {
    const expected: Record<number, string> = { 1: 'c22', 2: 'c21', 3: 'c21', 4: 'c22', 5: 'c22', 6: 'c21', 7: 'c90', 8: 'c90', 9: 'c22', 10: 'c21' };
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
