import { describe, expect, test } from 'bun:test';
import { type AccountEvent, accountEventsOf, parseAccountEvents, parseTappedEvents } from '../src/shared/account-events';
import { type TemplateId, WA_TEMPLATES, fillTemplate, sensorOf, suggest, templateForEvent, zonesOf } from '../src/shared/whatsapp-templates';
import { classifyKey } from '../src/shared/key-map';

const NOW = Date.parse('2026-12-10T12:00:00Z');
const ev = (type: string, code: string, extra: Partial<AccountEvent> = {}): AccountEvent => ({ id: '', interventionId: '', type, code, status: 'attending', zone: null, ref: '', user: '', device: '', at: NOW - 60_000, ...extra });
const data = (events: AccountEvent[]) => ({ name: 'FICTICIO JUAN', address: 'CALLE INVENTADA 200, RAFAELA', events });

describe('eventos de la cuenta (lo que cruza desde la página)', () => {
  test('solo la lista de eventos de una cuenta de Gavriel', () => {
    expect(accountEventsOf('/api/events?page=1&limit=20&accountId=abc123')).toBe('abc123');
    expect(accountEventsOf('https://app.gavriel.com.ar/api/events?accountId=abc')).toBe('abc');
    expect(accountEventsOf('/api/events?page=1')).toBeNull();
    expect(accountEventsOf('/api/events/accounts-with-pending-events')).toBeNull();
    expect(accountEventsOf('https://otro.com/api/events?accountId=abc')).toBeNull();
    expect(accountEventsOf('/api/events?accountId=a%22b')).toBeNull();
  });

  test('recorta: tipo, código, estado, zona y el número del final del mensaje SIA; nada más', () => {
    const body = {
      data: [
        { id: 'ev1', interventionId: 'cmficticio000000000000001', eventCode: 'E130', message: '599E 181657E13001006', currentStatus: 'attending', dateOccurrence: '2026-12-10T11:00:00Z', zone: { id: 'x', code: '6', name: 'Escalera (1 NV500)' }, connection: { name: 'Receptora' }, eventsCode: { code: 'E130', eventsType: { name: 'BUR', title: 'Robo' } } },
        { eventCode: 'E384', message: '599E 181657E38401003', currentStatus: 'pending', zone: null, eventsCode: { code: 'E384', eventsType: { name: 'BBZ' } } },
        { eventCode: 'NSR', message: 'No Signal Received', currentStatus: 'processed', eventsCode: { code: 'NSR', eventsType: { name: 'NSR' } } },
        'basura',
      ],
    };
    const parsed = parseAccountEvents(body);
    expect(parsed).toHaveLength(3);
    expect(parsed[0]).toEqual({ id: 'ev1', interventionId: 'cmficticio000000000000001', type: 'BUR', code: 'E130', status: 'attending', zone: { code: '6', name: 'Escalera (1 NV500)' }, ref: '6', user: '', device: '', label: '', at: Date.parse('2026-12-10T11:00:00Z') });
    expect(parsed[1]!.ref).toBe('3');
    expect(JSON.stringify(parsed)).not.toContain('Receptora');
    expect(JSON.stringify(parsed)).not.toContain('599E');
    expect(parseTappedEvents(JSON.parse(JSON.stringify(parsed)))).toEqual(parsed);
    expect(parseTappedEvents('nada')).toEqual([]);
  });
});

describe('qué mensaje corresponde a cada evento', () => {
  test('tipos de Gavriel → plantilla', () => {
    const cases: [string, string, Partial<AccountEvent>, TemplateId | null][] = [
      ['BUR', 'E130', {}, 'bur'],
      ['NSR', 'NSR', {}, 'nsr'],
      ['FDV', 'E700', {}, 'nsr'],
      ['POW', 'E301', {}, 'pow'],
      ['APG', 'E308', {}, 'powoff'],
      ['APG', 'EPFA', {}, null], // apagado de equipo GPS: no es este mensaje
      ['FSZ', 'E381', { zone: { code: '2', name: 'Cocina' } }, 'fsz'],
      ['BBZ', 'E384', { zone: { code: '2', name: 'Cocina' } }, 'bbz'],
      ['BBZ', 'E384', {}, 'bbz'], // sin zona cargada: sigue siendo batería baja en una zona (issue #39)
      ['BBZ', 'E384', { ref: '3' }, 'bbz'], // el número del final del mensaje SIA es el de la zona
      ['BBZ', 'E384', { user: '3', ref: '3' }, 'lowcontrol'], // Gavriel lo asoció a un usuario: es su control
      ['LOW', 'XT', {}, 'lowcontrol'],
      ['LOW', 'E302', {}, 'low'],
      ['BLT', 'E321', {}, 'siren'],
      ['RSR', 'R130', {}, null], // restauraciones: nunca
      ['PAN', 'E120', {}, null],
    ];
    for (const [type, code, extra, want] of cases) expect([type, code, templateForEvent(ev(type, code, extra))]).toEqual([type, code, want]);
  });

  test('sugiere por los eventos en atención; si no hay, los de las últimas 24 h; el más nuevo primero', () => {
    const events = [
      ev('POW', 'E301', { at: NOW - 5 * 60_000 }),
      ev('BUR', 'E130', { at: NOW - 60_000, zone: { code: '1', name: 'Ingreso' } }),
      ev('LOW', 'E302', { status: 'processed', at: NOW - 3_600_000 }),
    ];
    expect(suggest(events, NOW).ids).toEqual(['bur', 'pow']); // hay activos: el procesado no cuenta
    const none = events.map((e) => ({ ...e, status: 'processed' }));
    expect(suggest(none, NOW).ids).toEqual(['bur', 'pow', 'low']);
    expect(suggest(none.map((e) => ({ ...e, at: NOW - 2 * 86_400_000 })), NOW).ids).toEqual([]); // viejos: nada
  });

  test('zonas sin repetir y por número', () => {
    const z = zonesOf([ev('BUR', 'E130', { zone: { code: '10', name: 'Patio' } }), ev('BUR', 'E130', { zone: { code: '2', name: 'Cocina' } }), ev('BUR', 'E130', { zone: { code: '2', name: 'Cocina' } })]);
    expect(z.map((x) => x.code)).toEqual(['2', '10']);
  });

  test('sensor y pilas desde el nombre de la zona', () => {
    expect(sensorOf('Cocina (PMD85)')).toEqual({ model: 'PMD85', batteries: '3 Pilas AA' });
    expect(sensorOf('Puerta DCT10')).toEqual({ model: 'DCT10', batteries: '3 Pilas AAA' });
    expect(sensorOf('Escalera (1 NV500)')).toEqual({ model: 'NV500', batteries: null });
    expect(sensorOf('Escalera')).toBeNull();
    expect(sensorOf('Living (NV35MR)')!.batteries).toBe('2 Pilas AA');
  });
});

describe('mensaje completo', () => {
  test('todas las plantillas llevan el nombre de la cuenta y (si corresponde) la dirección, sin «**» si hay datos', () => {
    const events = [ev('BUR', 'E130', { zone: { code: '1', name: 'Ingreso (PMD85)' }, ref: '4' })];
    for (const t of WA_TEMPLATES) {
      const { text, missing } = fillTemplate(t.id, data(events));
      expect(text).toContain('*FICTICIO JUAN*');
      if (t.id !== 'off' && t.id !== 'lowcontrol') expect(text).toContain('Alarma de: *CALLE INVENTADA 200, RAFAELA*');
      expect([t.id, missing]).toEqual([t.id, []]);
      expect([t.id, text.includes('**')]).toEqual([t.id, false]);
      expect(text).toContain('Queda usted notificado');
    }
  });

  test('bur lista las zonas; supervisión y bbz también; bbz con sus pilas', () => {
    const events = [ev('BUR', 'E130', { zone: { code: '6', name: 'Escalera (1 NV500)' } }), ev('BUR', 'E130', { zone: { code: '1', name: 'Ingreso (PMD85)' } })];
    const bur = fillTemplate('bur', data(events)).text;
    // zona sin cargar en Gavriel: viene solo `zoneCode` (la tarjeta muestra «5»)
    expect(parseAccountEvents({ data: [{ zone: null, zoneCode: '005', eventsCode: { code: 'E130', eventsType: { name: 'BUR' } } }] })[0]!.zone).toEqual({ code: '5', name: '' });
    expect(parseAccountEvents({ data: [{ account_user: { code: '12' }, message: 'x' }] })[0]!.ref).toBe('12');
    // zona sin cargar en Gavriel (caso real, 10/12): el número del evento igual va
    const bare = fillTemplate('bur', data([ev('BUR', 'E130', { ref: '5' })]));
    expect(bare.text).toContain('zona/s:\n\n* *Zona 5*\n');
    expect(bare.missing).toEqual([]);
    // una zona por línea; sin desarmado, sin la línea del estado
    expect(bur).toContain('zona/s:\n\n* *Zona 1: Ingreso (PMD85)*\n* *Zona 6: Escalera (1 NV500)*\n\nLe solicitamos');
    expect(bur).not.toContain('Desactivación');
    // desarmada después del disparo → «Estado: Desactivación inmediata»
    const opn = ev('OPN', 'E401', { at: NOW - 30_000 });
    const withOpn = fillTemplate('bur', { ...data(events), all: [...events, opn] }).text;
    expect(withOpn).toContain('* *Zona 6: Escalera (1 NV500)*\n\n* 🔐 Estado: *Desactivación inmediata*\n\nLe solicitamos');
    // un desarmado de ANTES del disparo, o de más de 2 h después, no cuenta
    expect(fillTemplate('bur', { ...data(events), all: [...events, ev('OPN', 'E401', { at: NOW - 10 * 60_000 })] }).text).not.toContain('Desactivación');
    expect(fillTemplate('bur', { ...data(events), all: [...events, ev('OPN', 'E401', { at: NOW + 3 * 3_600_000 })] }).text).not.toContain('Desactivación');
    expect(fillTemplate('fsz', data(events)).text).toContain('- *Zona 1: Ingreso (PMD85)* - U Pilas TT\n- *Zona 6: Escalera (1 NV500)* - U Pilas TT');
    const bbz = fillTemplate('bbz', data(events));
    expect(bbz.text).toContain('* *Zona 1: Ingreso* (PMD85) - (3 Pilas AA)');
    expect(bbz.text).toContain('* *Zona 6: Escalera* (NV500) - (PILAS)');
    expect(bbz.missing).toEqual(['pilas del sensor de zona 6 (NV500): no está en la tabla']);
    expect(bbz.text).toContain('5. *NV35MR* → *2 Pilas AA*'); // la tabla, con el asterisco de más corregido
  });

  test('lowcontrol pone el número de usuario', () => {
    expect(fillTemplate('lowcontrol', data([ev('BBZ', 'E384', { ref: '3' })])).text).toContain('control del Usuario N° *3*.');
  });

  test('lo que falta queda como «**» y se avisa (nunca un dato inventado)', () => {
    const r = fillTemplate('bur', { name: '', address: '', events: [] });
    expect(r.text.startsWith('Estimado/a cliente: **\nAlarma de: **')).toBe(true);
    expect(r.missing).toEqual(['nombre de la cuenta', 'dirección', 'zonas']);
    expect(fillTemplate('lowcontrol', data([])).missing).toEqual(['número de usuario del control']);
    // En todas: si se avisa que falta algo, el hueco «**» queda a la vista (una por cada dato que falta, como mínimo)
    for (const t of WA_TEMPLATES) {
      const empty = fillTemplate(t.id, { name: 'X', address: 'Y', events: [] });
      if (empty.missing.length > 0) expect(empty.text).toContain('**');
      const holes = fillTemplate(t.id, { name: '', address: '', events: [] });
      expect((holes.text.match(/\*\*/g) ?? []).length).toBeGreaterThanOrEqual(holes.missing.length);
    }
  });

  test('el texto de cada plantilla es el del usuario (fragmentos clave)', () => {
    const d = data([ev('BUR', 'E130', { zone: { code: '1', name: 'Ingreso' } })]);
    expect(fillTemplate('nsr', d).text).toContain('• 🔥 *Incendio:* Botones [7] y [9]');
    expect(fillTemplate('pow', d).text).toContain('(*térmica o disyuntor*) ⚡');
    expect(fillTemplate('low', d).text).toContain('$80.000 + IVA 💰');
    expect(fillTemplate('fsz', d).text).toContain('$35.000 + IVA');
    expect(fillTemplate('siren', d).text).toContain('Estamos disponibles 24 hs');
    expect(fillTemplate('powoff', d).text).toContain('Equipo de Monitoreo 🛡️');
  });
});

describe('tecla', () => {
  const k = (key: string, code: string, mods: Partial<{ altKey: boolean; ctrlKey: boolean; shiftKey: boolean }> = {}) =>
    classifyKey({ key, code, altKey: false, ctrlKey: false, shiftKey: false, metaKey: false, isComposing: false, altGraph: false, ...mods });
  test('«,» abre los mensajes; la coma del teclado numérico sigue siendo la rueda; con modificadores no', () => {
    expect(k(',', 'Comma')?.kind).toBe('whatsapp');
    expect(k(',', 'NumpadDecimal')?.kind).toBe('closeWheel');
    expect(k(',', 'Comma', { ctrlKey: true })).toBeNull();
  });
});

describe('batería baja en zona (issue #39, casos reales anonimizados)', () => {
  const raw = (extra: Record<string, unknown>) => ({
    eventCode: 'E384',
    currentStatus: 'attending',
    dateOccurrence: '2026-12-10T11:50:00Z',
    eventsCode: { code: 'E384', eventsType: { name: 'BBZ', title: 'Bateria Baja en Zona' } },
    ...extra,
  });

  test('zona sin cargar en Gavriel (solo el número del mensaje SIA): mensaje de ZONA, no del control', () => {
    const events = parseAccountEvents({ data: [raw({ zone: null, message: '599E 181657E38401078' })] });
    const { ids } = suggest(events, NOW);
    expect(ids).toEqual(['bbz']);
    const filled = fillTemplate('bbz', data(events));
    expect(filled.text).toContain('*Zona 78: Zona 78*');
    expect(filled.missing.join(' ')).toContain('pilas del sensor de zona 78');
  });

  test('zona cargada con el modelo en el nombre: sensor y pilas correctos', () => {
    const events = parseAccountEvents({ data: [raw({ zone: { id: 'z', code: '78', name: 'EXTERIOR ZONA DE PRUEBA (PMD85 000000)' }, message: '599E 181657E38401078' })] });
    const filled = fillTemplate('bbz', data(events));
    expect(filled.text).toContain('*Zona 78: EXTERIOR ZONA DE PRUEBA* (PMD85) - (3 Pilas AA)');
    expect(filled.missing).toEqual([]);
  });

  test('el modelo viene en los datos del dispositivo de la zona y no en el nombre', () => {
    const events = parseAccountEvents({ data: [raw({ zone: { id: 'z', code: '4', name: 'Puerta cocina', model: 'DCT10', description: 'magnético' } })] });
    expect(events[0]!.device).toContain('DCT10');
    expect(fillTemplate('bbz', data(events)).text).toContain('*Zona 4: Puerta cocina* (DCT10) - (3 Pilas AAA)');
  });

  test('sensor que no está en la tabla: se nombra el modelo y se avisa antes de copiar', () => {
    const events = parseAccountEvents({ data: [raw({ zone: { id: 'z', code: '10', name: 'Pasillo (NV500)' } })] });
    const filled = fillTemplate('bbz', data(events));
    expect(filled.text).toContain('(NV500) - (PILAS)');
    expect(filled.missing).toEqual(['pilas del sensor de zona 10 (NV500): no está en la tabla']);
  });

  test('control de un usuario (Gavriel lo asocia a un usuario, sin zona): mensaje del control', () => {
    const events = parseAccountEvents({ data: [raw({ zone: null, account_user: { code: '3' }, message: '599E 181657E38401003' })] });
    expect(suggest(events, NOW).ids).toEqual(['lowcontrol']);
    expect(fillTemplate('lowcontrol', data(events)).text).toContain('control del Usuario N° *3*.');
  });

  test('sensorOf también mira los datos del dispositivo', () => {
    expect(sensorOf('Living', 'Sensor PMD2P')).toEqual({ model: 'PMD2P', batteries: '3 Pilas AAA' });
    expect(sensorOf('Living', 'XYZ123')).toEqual({ model: 'XYZ123', batteries: null });
    expect(sensorOf('Living')).toBeNull();
  });
});
