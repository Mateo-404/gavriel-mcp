import { describe, expect, test } from 'bun:test';
import { mergeUsage, sanitizeUsage } from '../src/shared/shortcut-usage';
import { usageRows } from '../src/shared/shortcut-usage-labels';

describe('uso de atajos (solo números, en esta PC)', () => {
  test('suma lo nuevo a lo guardado y descarta basura', () => {
    expect(mergeUsage({ hangup: 2 }, { hangup: 1, whatsapp: 3 })).toEqual({ hangup: 3, whatsapp: 3 });
    expect(sanitizeUsage({ ok: 1, malo: -1, raro: 1.5, texto: 'x', 'con espacio': 1, ['x'.repeat(50)]: 1 })).toEqual({ ok: 1 });
    expect(sanitizeUsage(null)).toEqual({});
  });

  test('filas con nombre legible, de más a menos usado', () => {
    expect(usageRows({ hangup: 1, 'leader:copyLastContact': 5, nuevo: 2 })).toEqual([
      { label: 'Espacio N', count: 5 },
      { label: 'nuevo', count: 2 },
      { label: 'Alt+Q (cortar)', count: 1 },
    ]);
  });
});
