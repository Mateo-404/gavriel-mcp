/**
 * Datos de Gavriel que la página ya recibió, en el mundo aislado (ver net-tap.ts y
 * shared/gavriel-data.ts). Guarda las cuentas vistas, el historial de llamadas y las llamadas hechas
 * desde esta pestaña, y responde al instante lo que antes había que leer de la pantalla.
 */
import { TAP_EVENT, TAP_REPLAY_EVENT } from '../shared/constants';
import {
  type AccountData,
  type CallRecord,
  type LocalCall,
  formatAddress,
  lastCalledName,
  parseAccount,
  parseCalls,
} from '../shared/gavriel-data';
import { formatClientMessage } from '../shared/client-message';
import { type AccountEvent, parseTappedEvents } from '../shared/account-events';
import { type Alert, type PendingAccount, diffPending, sanitizePending } from '../shared/event-alerts';

const MAX_ACCOUNTS = 20;

export interface DataStore {
  account: (id: string) => AccountData | undefined;
  /** Registra una llamada que se acaba de iniciar desde esta pestaña. */
  recordLocalCall: (accountId: string, contactName: string) => void;
  /** Nombre del último contacto llamado en la cuenta, o null si no se sabe (hay que leer la pantalla). */
  lastCalledName: (accountId: string) => string | null;
  /** «Estimado/a cliente…» con la cuenta y la dirección, o null si la cuenta no llegó todavía. */
  clientMessage: (accountId: string) => string | null;
  /** Eventos de la cuenta que ya pidió la página (los más nuevos primero), recortados: ver shared/account-events.ts. */
  events: (accountId: string) => AccountEvent[];
  /** Avisa cada vez que llegan eventos de una cuenta (la página los volvió a pedir). Devuelve cómo dejar de escuchar. */
  onEvents: (fn: (accountId: string) => void) => () => void;
  /** Intervención de un evento (por su id) de cualquier cuenta ya vista, o null. */
  interventionOf: (eventId: string) => string | null;
}

export function createDataStore(onAlerts?: (alerts: Alert[]) => void): DataStore {
  const accounts = new Map<string, AccountData>();
  const local = new Map<string, LocalCall>();
  let calls: CallRecord[] = [];
  let pending: PendingAccount[] | null = null;
  const events = new Map<string, AccountEvent[]>();
  const eventListeners = new Set<(accountId: string) => void>();
  /** evento → intervención, para cada tarjeta de la lista sin recorrer todos los eventos (se rehace al llegar eventos). */
  let interventionByEvent = new Map<string, string>();
  const reindex = (): void => {
    interventionByEvent = new Map();
    for (const list of events.values()) for (const e of list) if (e.id && e.interventionId) interventionByEvent.set(e.id, e.interventionId);
  };

  const ingest = (raw: unknown): void => {
    if (typeof raw !== 'string' || raw.length > 2_000_000) return;
    try {
      const data = JSON.parse(raw) as { kind?: string; calls?: unknown; account?: unknown; pending?: unknown; accountId?: unknown; events?: unknown };
      if (data.kind === 'events' && typeof data.accountId === 'string') {
        // Cada página que pide Gavriel (la primera y las que trae al bajar) se suma; sin repetidos y los más nuevos primero
        const seen = new Set<string>();
        const merged = [...parseTappedEvents(data.events), ...(events.get(data.accountId) ?? [])]
          .filter((e) => {
            const key = e.id || `${e.at}|${e.code}|${e.zone?.code ?? ''}|${e.ref}`;
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
          })
          .sort((a, b) => b.at - a.at)
          .slice(0, 300);
        events.delete(data.accountId);
        events.set(data.accountId, merged);
        if (events.size > MAX_ACCOUNTS) events.delete(events.keys().next().value as string);
        reindex();
        for (const fn of eventListeners) fn(data.accountId);
      } else if (data.kind === 'calls') {
        calls = parseCalls(data.calls);
      } else if (data.kind === 'pending') {
        // La primera respuesta es la base; las siguientes se comparan con la anterior para detectar eventos nuevos
        const next = sanitizePending(data.pending);
        const alerts = diffPending(pending, next);
        pending = next;
        if (alerts.length > 0) onAlerts?.(alerts);
      } else if (data.kind === 'account') {
        const account = parseAccount(data.account);
        if (!account) return;
        accounts.delete(account.id);
        accounts.set(account.id, account);
        if (accounts.size > MAX_ACCOUNTS) accounts.delete(accounts.keys().next().value as string);
      }
    } catch {
      /* dato inválido: se ignora */
    }
  };

  document.addEventListener(TAP_EVENT, (event) => ingest((event as CustomEvent<unknown>).detail));
  document.dispatchEvent(new CustomEvent(TAP_REPLAY_EVENT)); // lo que llegó antes de que arrancáramos

  return {
    account: (id) => accounts.get(id),
    events: (id) => events.get(id) ?? [],
    onEvents: (fn) => {
      eventListeners.add(fn);
      return () => void eventListeners.delete(fn);
    },
    interventionOf: (eventId) => interventionByEvent.get(eventId) ?? null,
    recordLocalCall: (accountId, contactName) => local.set(accountId, { name: contactName, at: Date.now() }),
    lastCalledName: (accountId) => lastCalledName(accounts.get(accountId), calls, local.get(accountId)),
    clientMessage: (accountId) => {
      const account = accounts.get(accountId);
      return account ? formatClientMessage(account.name, formatAddress(account)) : null;
    },
  };
}
