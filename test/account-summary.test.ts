import { describe, expect, test } from 'bun:test';
import { asSummary, coord, shortDate, summarize } from '../src/shared/account-summary';

const account = {
  phone: '437811',
  companyTechnical: { name: 'Marinozzi', code: 'X' },
  companyMonitoring: { name: 'Marinozzi' },
  jurisdiction: { name: 'Rafaela y zona', usefulContacts: [{ phone: 'no copiar' }] },
  note: '',
  zones: [{ id: 'z1', code: '1', name: 'Puerta' }, { id: 'z2', code: '2', name: 'Living' }],
  accountNotes: [
    { content: 'vieja', createdAt: '2025-01-01T00:00:00Z', createdUser: { username: 'ana' } },
    { content: 'nueva', createdAt: '2026-07-28T05:25:00Z', createdUser: { username: 'nico' } },
  ],
  hasPassword: true,
  canReadSecrets: true,
};
const devices = [
  { deviceBrand: { name: 'PARADOX' }, deviceModel: { name: 'SP4000' }, serialNumber: '310AB7D6', status: 'active', zone: null, rtspUsername: 'admin' },
  { deviceBrand: { name: 'Hik' }, deviceModel: null, serialNumber: 'S2', status: 'inactive', zoneId: 'z1' },
];

describe('resumen de la cuenta (caché de la página)', () => {
  test('copia solo la lista cerrada de campos, sin nada de claves ni usuarios RTSP', () => {
    const s = summarize(account, devices, [])!;
    expect(s.installer).toBe('Marinozzi');
    expect(s.jurisdiction).toBe('Rafaela y zona');
    expect(s.devices[0]).toEqual({ name: 'PARADOX SP4000', serial: '310AB7D6', zone: '', active: true });
    expect(s.devices[1]).toEqual({ name: 'Hik', serial: 'S2', zone: 'Puerta', active: false });
    const text = JSON.stringify(s);
    expect(text).not.toContain('admin');
    expect(text).not.toContain('no copiar');
    expect(text).not.toMatch(/password|secret/i);
  });
  test('bitácoras de la más nueva a la más vieja, con fecha corta y autor', () => {
    const s = summarize(account, [], [])!;
    expect(s.notes.map((n) => n.text)).toEqual(['nueva', 'vieja']);
    expect(s.notes[0]).toMatchObject({ date: '28/07/2026', author: 'nico' });
  });
  test('sin cuenta en el caché no hay resumen; listas ausentes quedan vacías', () => {
    expect(summarize(undefined, [], [])).toBeNull();
    expect(summarize({}, undefined, 'x')!.devices).toEqual([]);
    expect(shortDate('basura')).toBe('');
  });
  test('lo que cruza de mundo se valida: tipos raros se descartan', () => {
    const s = asSummary({ phone: 5, devices: [{ name: 'A', active: 'si' }, 'x'], notes: null })!;
    expect(s.phone).toBe('');
    expect(s.devices).toEqual([{ name: 'A', serial: '', zone: '', active: false }]);
    expect(s.notes).toEqual([]);
    expect(asSummary('x')).toBeNull();
  });
});

describe('coordenadas', () => {
  test('pasa solo números válidos (0 = sin ubicación)', () => {
    expect(summarize({ latitude: -31.6, longitude: -60.7 }, [], [])).toMatchObject({ lat: -31.6, lng: -60.7 });
    expect(summarize({ latitude: 0, longitude: '1' }, [], [])).toMatchObject({ lat: null, lng: null });
    expect(coord(95, 90)).toBeNull();
    expect(asSummary({ lat: 'x', lng: Infinity })).toMatchObject({ lat: null, lng: null });
  });
});
