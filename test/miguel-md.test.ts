import { describe, expect, test } from 'bun:test';
import { chipText, parseBlocks, parseInline } from '../src/shared/miguel-md';

describe('Markdown de Miguel', () => {
  test('negrita, tachado, chips y los <span> de color del editor (solo queda el texto)', () => {
    expect(parseInline('- [[etiqueta:7950]] <span style="color:#f7f7f7">GRUPO FICTICIO</span> **ok** ~~no~~')).toEqual([
      { t: 'text', v: '- ' },
      { t: 'chip', tipo: 'etiqueta', v: '7950' },
      { t: 'text', v: ' GRUPO FICTICIO ' },
      { t: 'b', v: 'ok' },
      { t: 'text', v: ' ' },
      { t: 's', v: 'no' },
    ]);
    expect(parseInline('[[raro:x]]')).toEqual([{ t: 'text', v: '[[raro:x]]' }]);
    expect(parseInline('<img src=x onerror=alert(1)>')).toEqual([{ t: 'text', v: '<img src=x onerror=alert(1)>' }]); // nunca HTML: se ve como texto
  });

  test('bloques: títulos, ítems, tareas; «-» vacío y líneas vacías repetidas no ocupan lugar', () => {
    const b = parseBlocks('## RDS\n\n**MONITOREO**\n- uno\n-\n- [x] hecho\n\n\n\nfin\n');
    expect(b.map((x) => x.t)).toEqual(['h', 'gap', 'p', 'li', 'li', 'gap', 'p']);
    expect(b[4]).toMatchObject({ tarea: true, hecha: true });
  });

  test('texto de los chips', () => {
    expect([chipText('persona', 'ana'), chipText('etiqueta', '7950'), chipText('cuenta', '12'), chipText('estado', 'en-curso')]).toEqual(['@ana', '#7950', 'Cuenta 12', 'en curso']);
  });
});
