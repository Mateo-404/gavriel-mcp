import { describe, expect, test } from 'bun:test';
import { fault, formatFaults, parseFaults } from '../../src/shared/fault';

describe('errores atajados: contados, no tragados', () => {
  test('cuenta por lugar en el atributo, sin el mensaje del error', () => {
    const doc = document.implementation.createHTMLDocument('x');
    const warn = console.warn;
    const seen: unknown[][] = [];
    console.warn = (...a: unknown[]) => void seen.push(a);
    try {
      fault('net-tap', new Error('dato de cliente 3425370985'), doc);
      fault('net-tap', new Error('otra'), doc);
      fault('sip', 'x', doc);
    } finally {
      console.warn = warn;
    }
    expect(doc.documentElement.getAttribute('data-gv-errors')).toBe('net-tap:2 sip:1');
    expect(JSON.stringify(seen)).not.toContain('3425370985'); // nunca el mensaje: podría traer datos
  });

  test('un nombre raro va a «otro» y el texto ajeno del atributo se ignora', () => {
    expect(formatFaults(parseFaults('a:1 <script>:9 b:x c:3'))).toBe('a:1 c:3');
    const doc = document.implementation.createHTMLDocument('x');
    const warn = console.warn;
    console.warn = () => {};
    try {
      fault('Hola Mundo!', null, doc);
    } finally {
      console.warn = warn;
    }
    expect(doc.documentElement.getAttribute('data-gv-errors')).toBe('otro:1');
  });
});
