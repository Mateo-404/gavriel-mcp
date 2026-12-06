/**
 * Llamar al siguiente contacto de la ronda desde cualquier pantalla (sin estar en la cuenta). Lógica pura.
 *
 * El botón «Llamar» de un contacto de Gavriel hace dos cosas (verificado en su código, componente del botón):
 *   1. `POST /api/accounts/<id>/contact` con `{ contactType: 'phone', phoneNumber: <solo dígitos>, contactName }`: deja
 *      «Teléfono · Contacto teléfono» en el historial de la cuenta. Si falla, Gavriel solo lo anota en la consola y llama igual.
 *   2. `softphone.call(<dígitos>, { accountId })`.
 * La extensión repite exactamente eso (content/round-dial.ts, mundo MAIN), con estos límites:
 *   - solo cuentas y contactos de la ronda (cuenta, posición y nombre tienen que coincidir);
 *   - nunca Jurisdicción ni 911;
 *   - la única escritura es la de arriba, con `contactType: 'phone'` (autorizada por el usuario el 5/12/2026).
 */
import { ATTR } from './html-attrs';
import { type Infer, asRecord, int, match, object, str } from './schema';


export interface DialContact {
  name: string;
  phone: string;
  order: number | null;
}

const ACCOUNT_ID = /^[A-Za-z0-9_-]{1,64}$/;
/** Nunca se llama a la policía ni a la jurisdicción desde la ronda. */
const NEVER = /jurisdicci|\b911\b/i;
/** ¿Es la jurisdicción, la policía o un contacto útil de la jurisdicción? Nunca cuenta como contacto de la ronda. */
export const isForbiddenContact = (name: string): boolean => NEVER.test(name);
const MAX_ROWS = 20;

/**
 * El pedido del mundo aislado: cuenta, fila de la ronda (0 = primer contacto, ordenados por `order`) y el nombre que muestra
 * la fila (tiene que coincidir con el del contacto). Tipo y validación salen del mismo esquema.
 */
const dialRequest = object({ accountId: match(ACCOUNT_ID, 64), index: int(0, MAX_ROWS - 1), name: str(120) });
export type RoundDialRequest = Infer<typeof dialRequest>;

export function validateDialRequest(payload: unknown): RoundDialRequest | null {
  const req = dialRequest(payload);
  return req && req.name.trim() !== '' ? req : null;
}

/** «José  PÉREZ» y «jose perez» son el mismo nombre. */
export const normalizeName = (name: string): string =>
  name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

const record = asRecord;
const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : typeof value === 'number' ? String(value) : '');

/**
 * Contactos de una cuenta, de lo que haya: la cuenta del caché de la página (`accountContacts[]`) o la respuesta de
 * `/api/account-contacts?accountId=` (lista suelta o dentro de `data`). Solo nombre, teléfono y orden.
 */
export function parseDialContacts(body: unknown): DialContact[] {
  const root = record(body);
  const inner = record(root?.data);
  const list = Array.isArray(body)
    ? body
    : Array.isArray(root?.accountContacts)
      ? (root.accountContacts as unknown[])
      : Array.isArray(root?.data)
        ? (root.data as unknown[])
        : Array.isArray(inner?.data)
          ? (inner.data as unknown[])
          : Array.isArray(inner?.accountContacts)
            ? (inner.accountContacts as unknown[])
            : [];
  const out: DialContact[] = [];
  for (const item of list.slice(0, 200)) {
    const c = record(item);
    const name = text(c?.name);
    if (!c || !name) continue;
    const order = Number(c.order);
    out.push({ name, phone: text(c.phone), order: Number.isFinite(order) ? order : null });
  }
  return out;
}

export type DialPick = { name: string; digits: string } | { error: 'no-contact' | 'mismatch' | 'no-phone' | 'forbidden' };

/**
 * El contacto de la fila `index` de la ronda: la lista se ordena por `order` como la muestra Gavriel y el nombre tiene que
 * coincidir. Si en esa posición hay otro nombre (la lista cambió), vale el único contacto con ese nombre; si hay varios o
 * ninguno, no se llama.
 */
export function pickDialContact(contacts: readonly DialContact[], index: number, name: string): DialPick {
  if (contacts.length === 0) return { error: 'no-contact' };
  const sorted = contacts
    .map((c, i) => ({ c, i }))
    .sort((a, b) => (a.c.order ?? Number.MAX_SAFE_INTEGER) - (b.c.order ?? Number.MAX_SAFE_INTEGER) || a.i - b.i)
    .map(({ c }) => c);
  const wanted = normalizeName(name);
  let found = sorted[index];
  if (!found || normalizeName(found.name) !== wanted) {
    const same = sorted.filter((c) => normalizeName(c.name) === wanted);
    if (same.length !== 1) return { error: 'mismatch' };
    found = same[0]!;
  }
  if (NEVER.test(found.name)) return { error: 'forbidden' };
  const digits = found.phone.replace(/\D/g, '');
  if (digits.length < 6) return { error: 'no-phone' };
  return { name: found.name, digits };
}

/** El único pedido de escritura de esta función: el mismo registro que deja el botón «Llamar» de Gavriel. */
export function contactAuditRequest(accountId: string, digits: string, contactName: string): { path: string; body: { contactType: 'phone'; phoneNumber: string; contactName: string } } | null {
  if (!ACCOUNT_ID.test(accountId) || !/^\d{6,20}$/.test(digits)) return null;
  return { path: `/api/accounts/${accountId}/contact`, body: { contactType: 'phone', phoneNumber: digits, contactName: contactName.slice(0, 120) } };
}

/** Texto para el aviso cuando no se pudo llamar. */
export function dialErrorMessage(error: string): string {
  switch (error) {
    case 'mismatch':
    case 'no-contact':
      return 'No encontré ese contacto en la cuenta de la ronda: abrí la cuenta y seguí desde ahí';
    case 'no-phone':
      return 'Ese contacto no tiene teléfono';
    case 'forbidden':
      return 'La ronda no llama a Jurisdicción ni al 911';
    case 'busy':
      return 'Hay una llamada en curso: ronda detenida';
    case 'no-sip':
      return 'No encontré el softphone de Gavriel (¿está conectado?)';
    case 'off':
      return 'La ronda de llamadas está apagada';
    case 'sin-sesion':
      return 'No pude leer los contactos (sesión de Gavriel)';
    default:
      return 'No se pudo llamar al siguiente contacto';
  }
}

/** Atributo de <html> que pone el mundo aislado mientras la ronda está prendida: sin él, el puente no hace nada. */
export const ROUND_DIAL_ATTR = ATTR.roundDial;
