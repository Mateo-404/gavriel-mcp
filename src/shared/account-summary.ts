/**
 * Resumen de una cuenta para la página única «Cuenta» del celular, armado con lo que Gavriel YA descargó en su caché
 * (TanStack Query, en el mundo de la página): la cuenta (`["account", id]`), sus equipos (`["account-devices", id]`) y sus
 * servicios (`["account-services", id]`). Nunca se lee `account-secrets` ni nada de claves: este archivo solo copia campos de
 * una lista cerrada y los recorta. Lo usan las dos puntas del puente: la página arma el resumen y el mundo aislado lo vuelve
 * a pasar por `asSummary` (lo que cruza de mundo se valida).
 */
import { asRecord, isRecord } from './schema';

export interface SummaryDevice {
  name: string;
  serial: string;
  zone: string;
  active: boolean;
}
export interface SummaryZone {
  code: string;
  name: string;
}
export interface SummaryNote {
  date: string;
  author: string;
  text: string;
}
export interface SummaryService {
  title: string;
  date: string;
  status: string;
}
export interface AccountSummary {
  phone: string;
  installer: string;
  monitoring: string;
  jurisdiction: string;
  note: string;
  /** Coordenadas del pin de la cuenta en Gavriel (null si no tiene o no son válidas). */
  lat: number | null;
  lng: number | null;
  devices: SummaryDevice[];
  zones: SummaryZone[];
  notes: SummaryNote[];
  services: SummaryService[];
}

const MAX_LIST = 40;
const MAX_TEXT = 600;

const str = (v: unknown, max = 120): string => (typeof v === 'string' ? v.trim().slice(0, max) : typeof v === 'number' ? String(v) : '');
/** Número finito dentro de ±max y distinto de 0 (Gavriel guarda 0 cuando no hay ubicación). */
export const coord = (v: unknown, max: number): number | null => (typeof v === 'number' && Number.isFinite(v) && v !== 0 && Math.abs(v) <= max ? v : null);
const nameOf = (v: unknown): string => str(asRecord(v)?.name);
const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter(isRecord).slice(0, MAX_LIST) : []);
/** «2026-07-28T05:25:00Z» → «28/07/2026» (sin hora: alcanza para ubicarse). */
export const shortDate = (v: unknown): string => {
  const s = str(v, 40);
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
};

/** Arma el resumen (mundo de la página) a partir de lo que hay en el caché. */
export function summarize(account: unknown, devices: unknown, services: unknown): AccountSummary | null {
  const a = asRecord(account);
  if (!a) return null;
  const zones = list(a.zones);
  const zoneName = new Map(zones.map((z) => [str(z.id, 60), str(z.name) || str(z.code, 20)]));
  return {
    phone: str(a.phone, 40),
    installer: nameOf(a.companyTechnical),
    monitoring: nameOf(a.companyMonitoring),
    jurisdiction: nameOf(a.jurisdiction),
    note: str(a.note, MAX_TEXT),
    lat: coord(a.latitude, 90),
    lng: coord(a.longitude, 180),
    devices: list(devices).map((d) => ({
      name: [nameOf(d.deviceBrand), nameOf(d.deviceModel)].filter(Boolean).join(' ') || str(d.moduleModel) || 'Equipo',
      serial: str(d.serialNumber, 40),
      zone: nameOf(d.zone) || (zoneName.get(str(d.zoneId, 60)) ?? ''),
      active: d.status === 'active' || d.status === 'ACTIVE' || d.status === true || d.status === 'Activo',
    })),
    zones: zones.map((z) => ({ code: str(z.code, 20), name: str(z.name) })),
    notes: list(a.accountNotes)
      .map((n) => ({
        date: shortDate(n.validFrom) || shortDate(n.createdAt),
        author: str(asRecord(n.createdUser)?.username) || nameOf(n.createdUser),
        text: str(n.content, MAX_TEXT),
        at: str(n.createdAt, 40),
      }))
      .sort((x, y) => (x.at < y.at ? 1 : -1))
      .map(({ date, author, text }) => ({ date, author, text })),
    services: list(services).map((s) => ({
      title: str(s.title) || str(s.name) || str(s.description) || nameOf(s.serviceType) || 'Servicio',
      date: shortDate(s.scheduledAt) || shortDate(s.date) || shortDate(s.createdAt),
      status: str(s.status, 30),
    })),
  };
}

/** Valida lo que llega del otro mundo: solo textos y listas con la forma esperada (lo demás se descarta). */
export function asSummary(v: unknown): AccountSummary | null {
  const r = asRecord(v);
  if (!r) return null;
  const s = (x: unknown, max = MAX_TEXT): string => (typeof x === 'string' ? x.slice(0, max) : '');
  const rows = <T>(x: unknown, f: (o: Record<string, unknown>) => T): T[] => (Array.isArray(x) ? x.filter(isRecord).slice(0, MAX_LIST).map(f) : []);
  return {
    phone: s(r.phone, 40),
    installer: s(r.installer, 120),
    monitoring: s(r.monitoring, 120),
    jurisdiction: s(r.jurisdiction, 120),
    note: s(r.note),
    lat: coord(r.lat, 90),
    lng: coord(r.lng, 180),
    devices: rows(r.devices, (d) => ({ name: s(d.name, 120), serial: s(d.serial, 40), zone: s(d.zone, 120), active: d.active === true })),
    zones: rows(r.zones, (z) => ({ code: s(z.code, 20), name: s(z.name, 120) })),
    notes: rows(r.notes, (n) => ({ date: s(n.date, 20), author: s(n.author, 120), text: s(n.text) })),
    services: rows(r.services, (x) => ({ title: s(x.title, 120), date: s(x.date, 20), status: s(x.status, 30) })),
  };
}
