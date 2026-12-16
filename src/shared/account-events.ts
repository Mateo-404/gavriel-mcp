/**
 * Eventos de la cuenta abierta, recortados a lo que usan los mensajes de WhatsApp (shared/whatsapp-templates.ts).
 * Salen de la propia respuesta de `GET /api/events?…accountId=<id>` que pide Gavriel en la pantalla de la cuenta (net-tap.ts la
 * lee sin cambiarla): ningún pedido nuevo. Se recorta en el mundo de la página: no cruzan mensajes crudos, conexiones ni ids.
 */
import { isRecord } from './schema';

export interface AccountEvent {
  /** Id del evento (la tarjeta de Gavriel lo lleva en `data-event-id`) y de su intervención, si tiene. */
  id: string;
  interventionId: string;
  /** Tipo de Gavriel (`eventsType.name`): BUR, NSR, APG… */
  type: string;
  /** Código (`eventsCode.code`): E130, R130, NSR… */
  code: string;
  /** pending | attending | processed | self-processed | cancelled | hidden */
  status: string;
  zone: { code: string; name: string } | null;
  /** Número de usuario o de zona que trae el evento (control remoto de un usuario, por ejemplo). */
  ref: string;
  /** Número de usuario SOLO si Gavriel lo asoció al evento (`account_user`): distingue el control de un usuario de una zona. */
  user: string;
  /** Datos del dispositivo de la zona que manda Gavriel además del nombre (modelo, descripción…), para reconocer el sensor. */
  device: string;
  /** Nombre legible del tipo («Alarma de robo»), para el aviso de la pared de cámaras. */
  label?: string;
  at: number;
}

const MAX_EVENTS = 200;
const text = (value: unknown, max = 120): string => (typeof value === 'string' || typeof value === 'number' ? String(value).replace(/\s+/g, ' ').trim().slice(0, max) : '');

/** Cuenta de un pedido de eventos de la pantalla de la cuenta, o null. */
export function accountEventsOf(url: string): string | null {
  try {
    const u = new URL(url, 'https://app.gavriel.com.ar');
    if (u.origin !== 'https://app.gavriel.com.ar' || u.pathname !== '/api/events') return null;
    const id = u.searchParams.get('accountId') ?? '';
    return /^[A-Za-z0-9_-]{1,64}$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

/** Usuario de la cuenta asociado al evento: Gavriel lo manda como `account_user` (así lo lee su tarjeta); `accountUser` por si cambia. */
function userOf(event: Record<string, unknown>): string {
  const user = isRecord(event.account_user) ? event.account_user : isRecord(event.accountUser) ? event.accountUser : null;
  return user ? text(user.code ?? user.number ?? user.userNumber, 10) : '';
}

/** Campos de la zona que pueden traer el modelo del sensor (lo que no sea id ni el nombre, que ya se usa aparte). */
const DEVICE_KEYS = ['model', 'deviceModel', 'device', 'deviceType', 'sensor', 'sensorType', 'type', 'description', 'detail', 'notes'];
function deviceOf(zone: unknown): string {
  if (!isRecord(zone)) return '';
  const parts: string[] = [];
  for (const key of DEVICE_KEYS) {
    const value = zone[key];
    const one = isRecord(value) ? text(value.name ?? value.model ?? value.code, 40) : text(value, 60);
    if (one) parts.push(one);
  }
  return parts.join(' ').slice(0, 120);
}

/** Número que trae un evento SIA/ContactID al final del mensaje («599E 181657E38401003» → «3»), o el del usuario de la cuenta. */
function refOf(event: Record<string, unknown>): string {
  const fromUser = userOf(event);
  if (fromUser) return fromUser;
  const fromField = text(event.zoneCode, 10);
  if (fromField) return fromField.replace(/^0+(?=\d)/, '');
  const sia = /[ER]\d{3}\d{2}(\d{3})\s*$/.exec(text(event.message, 200));
  return sia ? sia[1]!.replace(/^0+(?=\d)/, '') : '';
}

export function parseAccountEvents(body: unknown): AccountEvent[] {
  const list = isRecord(body) && Array.isArray(body.data) ? body.data : Array.isArray(body) ? body : [];
  const out: AccountEvent[] = [];
  for (const raw of list.slice(0, MAX_EVENTS)) {
    if (!isRecord(raw)) continue;
    const code = isRecord(raw.eventsCode) ? raw.eventsCode : {};
    const type = isRecord(code.eventsType) ? text(code.eventsType.name, 40) : '';
    // Como la tarjeta de Gavriel: `zone.code ?? zoneCode` (zona no cargada en la cuenta: solo viene el número)
    const zoneCode = text(raw.zoneCode, 10).replace(/^0+(?=\d)/, '');
    const zone = isRecord(raw.zone) ? { code: text(raw.zone.code, 10) || zoneCode, name: text(raw.zone.name, 80) } : zoneCode ? { code: zoneCode, name: '' } : null;
    const at = Date.parse(text(raw.dateOccurrence, 40) || text(raw.createdAt, 40));
    out.push({
      id: text(raw.id, 64),
      interventionId: /^c[a-z0-9]{20,32}$/.test(text(raw.interventionId, 40)) ? text(raw.interventionId, 40) : '',
      type,
      code: text(code.code, 40) || text(raw.eventCode, 40),
      status: text(raw.currentStatus, 20),
      zone: zone && (zone.code || zone.name) ? zone : null,
      ref: refOf(raw),
      user: userOf(raw),
      device: deviceOf(raw.zone),
      label: (isRecord(code.eventsType) ? text(code.eventsType.description, 60) : '') || text(code.description, 60) || text(raw.description, 60),
      at: Number.isFinite(at) ? at : 0,
    });
  }
  return out;
}

/** Valida lo que cruza desde el mundo de la página (la misma forma que arma `parseAccountEvents`). */
export function parseTappedEvents(value: unknown): AccountEvent[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, MAX_EVENTS).flatMap((e): AccountEvent[] => {
    if (!isRecord(e)) return [];
    const zone = isRecord(e.zone) ? { code: text(e.zone.code, 10), name: text(e.zone.name, 80) } : null;
    return [{ id: text(e.id, 64), interventionId: /^c[a-z0-9]{20,32}$/.test(text(e.interventionId, 40)) ? text(e.interventionId, 40) : '', type: text(e.type, 40), code: text(e.code, 40), status: text(e.status, 20), zone, ref: text(e.ref, 10), user: text(e.user, 10), device: text(e.device, 120), label: text(e.label, 60), at: typeof e.at === 'number' ? e.at : 0 }];
  });
}
