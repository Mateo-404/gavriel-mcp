import { describe, expect, test } from 'bun:test';
import { parseWaLine } from '../src/shared/wa-format';
import { WA_TEMPLATES, fillTemplate } from '../src/shared/whatsapp-templates';

const show = (line: string): string => parseWaLine(line).map((s) => (s.styles.length ? `[${s.styles.join('')}:${s.text}]` : s.text)).join('');

describe('formato de WhatsApp en la vista previa', () => {
  test('negrita, cursiva y tachado como los muestra WhatsApp', () => {
    expect(show('Estimado/a cliente: *FICTICIO ADRIAN*')).toBe('Estimado/a cliente: [b:FICTICIO ADRIAN]');
    expect(show('_En caso de requerir más detalles._')).toBe('[i:En caso de requerir más detalles.]');
    expect(show('~viejo~ nuevo')).toBe('[s:viejo] nuevo');
    expect(show('registra un *corte en el suministro.* 🔌❌')).toBe('registra un [b:corte en el suministro.] 🔌❌');
    expect(show('• 🚔 *Policía/Pánico:* Botones [1] y [3]')).toBe('• 🚔 [b:Policía/Pánico:] Botones [1] y [3]');
    expect(show('*_ambos_*')).toBe('[bi:ambos]');
  });

  test('lo que no es formato queda igual: «**» del dato que falta, asteriscos sueltos, viñetas', () => {
    expect(show('Alarma de: **')).toBe('Alarma de: **');
    expect(show('* **')).toBe('* **');
    expect(show('* 🔐 Estado: *Desactivación inmediata*')).toBe('* 🔐 Estado: [b:Desactivación inmediata]');
    expect(show('5 * 3 = 15')).toBe('5 * 3 = 15');
    expect(show('mail_de_alguien y otra_cosa')).toBe('mail_de_alguien y otra_cosa');
  });

  test('nunca pierde texto: sin los símbolos de formato, cada línea de cada plantilla dice lo mismo', () => {
    for (const t of WA_TEMPLATES) {
      for (const filled of [fillTemplate(t.id, { name: 'JUAN PÉREZ', address: 'Calle 1, Rafaela', events: [] }), fillTemplate(t.id, { name: '', address: '', events: [] })]) {
        for (const line of filled.text.split('\n')) {
          const joined = parseWaLine(line).map((s) => s.text).join('');
          expect(joined.replace(/[*_~]/g, '')).toBe(line.replace(/[*_~]/g, ''));
        }
      }
    }
  });
});
