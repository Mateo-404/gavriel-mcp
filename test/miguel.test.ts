import { describe, expect, test } from 'bun:test';
import {
  allowedRequest,
  channelCount,
  isMiguelKey,
  normalizeBase,
  panelsOf,
  parseArming,
  sameAccount,
  videoPath,
  videoRecorders,
} from '../src/shared/miguel';
import { splitJpegs } from '../src/miguel-server';

const UUID = '5267906e-8a85-42d8-82b9-ead8dfec1a23';

describe('lista cerrada de pedidos a Miguel', () => {
  test('lecturas permitidas', () => {
    for (const p of ['/api/me', '/api/paneles', '/api/asistente/ficha/0100', '/api/dispositivos/cuenta/3344', '/api/hpp/panel/Q14709273'])
      expect(allowedRequest('GET', p)).toBe(true);
  });

  test('ninguna escritura: la clave es solo para leer (la mensajería usa la web de Miguel)', () => {
    expect(allowedRequest('POST', `/api/mensajes/${UUID}`)).toBe(false);
    expect(allowedRequest('PUT', '/api/mensajes/bitacora/hoja/2026-12-13')).toBe(false);
    expect(allowedRequest('GET', `/api/mensajes/${UUID}`)).toBe(false);
  });

  test('regla del cuadro: solo cuadros que pide Gavriel (o Miguel adentro), solo X-Frame-Options y el CSP de reporte', async () => {
    const { frameRule } = await import('../src/shared/miguel');
    const r = frameRule('https://miguel.tumonitoreo.com.ar');
    expect(r.condition.requestDomains).toEqual(['miguel.tumonitoreo.com.ar']);
    expect(r.condition.initiatorDomains).toEqual(['app.gavriel.com.ar', 'miguel.tumonitoreo.com.ar']);
    expect(r.condition.resourceTypes).toEqual(['sub_frame']);
    expect(r.action.responseHeaders!.map((h) => h.header)).toEqual(['x-frame-options', 'content-security-policy-report-only']);
  });

  test('nunca armar, desarmar, anular, borrar ni tocar claves; nada fuera de la lista', () => {
    for (const [m, p] of [
      ['POST', '/api/hpp/panel/Q14709273/disarm'],
      ['POST', '/api/citymesh/cuenta/0100/armar'],
      ['POST', '/api/dc09/armar'],
      ['DELETE', `/api/mensajes/${UUID}/x`],
      ['GET', '/api/me/tokens'],
      ['GET', '/api/me/sip'],
      ['GET', '/api/paneles/../me/tokens'],
      ['GET', '/api/asistente/ficha/0100?x=1'],
      ['PUT', `/api/mensajes/${UUID}`],
      ['GET', 'https://otro.com/api/me'],
      ['PATCH', '/api/me'],
    ] as const)
      expect(allowedRequest(m, p)).toBe(false);
  });

  test('video: solo grabador y canal válidos', () => {
    expect(videoPath('DS7108ABC123', 3)).toBe('/api/hpp/mjpeg/DS7108ABC123/3');
    expect(videoPath('../me', 1)).toBeNull();
    expect(videoPath('ABCD1234', 0)).toBeNull();
    expect(videoPath('ABCD1234', 99)).toBeNull();
  });
});

describe('configuración', () => {
  test('dirección: https y del dominio de Miguel', () => {
    expect(normalizeBase('https://miguel.tumonitoreo.com.ar/')).toBe('https://miguel.tumonitoreo.com.ar');
    expect(normalizeBase('http://miguel.tumonitoreo.com.ar')).toBeNull();
    expect(normalizeBase('https://tumonitoreo.com.ar.evil.com')).toBeNull();
    expect(normalizeBase('nada')).toBeNull();
  });

  test('forma de la clave', () => {
    expect(isMiguelKey('mgl_' + 'a'.repeat(40))).toBe(true);
    expect(isMiguelKey('mgl_ con espacio y largo suficiente')).toBe(false);
    expect(isMiguelKey('Bearer abc')).toBe(false);
  });
});

describe('vínculo con Gavriel y datos', () => {
  test('la cuenta 100, 0100 y #0100 es la misma', () => {
    expect(sameAccount('0100', '100')).toBe(true);
    expect(sameAccount('#0100', '0100')).toBe(true);
    expect(sameAccount('0100', '1000')).toBe(false);
    expect(sameAccount('', '')).toBe(false);
  });

  test('paneles de una cuenta', () => {
    const raw = { paneles: [{ marca: 'hpp', id: 'Q1', cuenta: '0100', nombre: 'A', modelo: 'AX' }, { marca: 'netio', id: '2', cuenta: '0200', nombre: 'B', modelo: 'DSC' }] };
    expect(panelsOf(raw, '100').map((p) => p.id)).toEqual(['Q1']);
    expect(panelsOf(null, '100')).toEqual([]);
  });

  test('estado de armado: particiones, zonas en alarma, anuladas, batería y 220 V', () => {
    const a = parseArming({
      host: { ACConnect: false, faultNum: 2 },
      areas: [{ id: 1, name: 'Casa', arming: 'away', alarm: false, enabled: true }, { id: 2, arming: 'disarm', enabled: false }],
      zones: [
        { id: 1, name: 'Puerta', alarm: true },
        { id: 2, name: 'Garage', bypassed: true },
        { id: 3, name: 'Patio', charge: 'lowPower' },
      ],
    });
    expect(a.areas).toEqual([{ name: 'Casa', arming: 'away', alarm: false }]);
    expect(a.alarmZones).toEqual(['Puerta']);
    expect(a.bypassed).toEqual(['Garage']);
    expect(a.lowBattery).toEqual(['Patio']);
    expect(a.acPower).toBe(false);
    expect(a.faults).toBe(2);
  });

  test('canales del modelo de grabador Hikvision', () => {
    expect(channelCount('DS-7108HGHI-F1')).toBe(8);
    expect(channelCount('DS-7216HQHI-K1')).toBe(16);
    expect(channelCount('DS-7604NI-K1')).toBe(4);
    expect(channelCount('raro')).toBe(4);
  });

  test('grabadores con video en vivo: Hik en Hik-Partner Pro', () => {
    const eq = [
      { serial: 'A', nombre: '', modelo: '', tipo: 'video', online: true, marca: 'Hikvision', nubes: ['Hik-Partner Pro'] },
      { serial: 'B', nombre: '', modelo: '', tipo: 'video', online: true, marca: 'Ajax', nubes: ['Ajax'] },
      { serial: 'C', nombre: '', modelo: '', tipo: 'panel', online: true, marca: 'Hikvision', nubes: ['Hik-Partner Pro'] },
    ];
    expect(videoRecorders(eq).map((e) => e.serial)).toEqual(['A']);
  });

});

describe('video MJPEG', () => {
  test('separa los cuadros JPEG y guarda el que quedó a medias', () => {
    const buf = new Uint8Array([1, 0xff, 0xd8, 9, 9, 0xff, 0xd9, 2, 0xff, 0xd8, 7]);
    const { frames, rest } = splitJpegs(buf);
    expect(frames.map((f) => [...f])).toEqual([[0xff, 0xd8, 9, 9, 0xff, 0xd9]]);
    expect([...rest]).toEqual([0xff, 0xd8, 7]);
  });
});
