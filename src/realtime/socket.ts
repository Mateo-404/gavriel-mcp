// Cliente Socket.IO de Gavriel (protocolo extraído del bundle del frontend,
// ver docs/reverse-engineering.md):
//   io(origen, { auth: cb => cb({ token: jwt }), transports: ["websocket","polling"] })
//   emit join-monitoring  → recibe new-event, pending-events-update, events-update,
//   event-status-update, intervention-update, account-update, connection-update,
//   bridge-update, emergency:summary-changed.
// Usos en el MCP:
//  1. invalidar el cache del cliente HTTP por evento (en vez de esperar el TTL);
//  2. disparar el poller de pendientes solo cuando hay novedad (en vez de cada N s).
// Opt-in (GAVRIEL_REALTIME=1): abre una conexión persistente por proceso MCP.
import { io, type Socket } from "socket.io-client";
import type { GavrielClient } from "../gavrielClient.js";

export const SOCKET_ALIVE_MS = 35_000; // el server manda ping ~25 s

// Evento → prefijos de path cacheables que deja viejos.
const INVALIDATES: Record<string, (accountId: string | null) => string[]> = {
  "new-event": () => ["/events"],
  "pending-events-update": () => ["/events"],
  "events-update": (a) => ["/events", ...(a ? [`/interventions/account/${a}`] : [])],
  "event-status-update": () => ["/events"],
  "intervention-update": (a) => (a ? [`/interventions/account/${a}`, "/interventions?"] : ["/interventions"]),
  "account-update": (a) => (a ? [`/accounts/${a}`] : ["/accounts"]),
  "connection-update": () => ["/connections", "/monitoring"],
  "bridge-update": () => ["/bridges", "/monitoring"],
  "emergency:summary-changed": () => ["/events"],
};
export const MONITORING_EVENTS = Object.keys(INVALIDATES);

const str = (v: unknown): string | null => (typeof v === "string" && v.length > 0 && v.length < 100 && /^[\w-]+$/.test(v) ? v : null);
const rec = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

/** Cuenta a la que se refiere un aviso, solo si lo dice sin ambigüedad (adaptado de gavriel-extension). */
export function accountOf(payload: unknown): string | null {
  const p = rec(payload);
  if (!p) return null;
  const top = str(p.accountId);
  const inner = str(rec(p.event)?.accountId) ?? str(rec(p.account)?.id) ?? str(rec(p.intervention)?.accountId);
  if (top && inner && top !== inner) return null; // dos cuentas distintas: no confiar en ninguna
  return top ?? inner;
}

export function prefixesFor(event: string, payload: unknown): string[] {
  return INVALIDATES[event]?.(accountOf(payload)) ?? [];
}

export interface RealtimeHandle {
  isAlive(): boolean;
  onPendingChange(fn: () => void): void;
  stop(): void;
  stats(): { connected: boolean; lastFrameAgoMs: number | null; events: number };
}

export function startRealtime(client: GavrielClient, apiBase: string): RealtimeHandle {
  // Origen de la API (https→wss lo resuelve socket.io): mismo host que el bearer.
  const origin = new URL(apiBase).origin;
  let lastFrameAt = 0;
  let events = 0;
  let everConnected = false;
  const listeners: Array<() => void> = [];
  const socket: Socket = io(origin, {
    transports: ["websocket", "polling"],
    reconnection: true,
    reconnectionDelay: 1_000,
    reconnectionDelayMax: 30_000,
    // El callback se reevalúa en cada (re)conexión: siempre el JWT vigente.
    auth: (cb: (data: { token?: string }) => void) => {
      client.currentToken().then((token) => cb({ token }), (err) => {
        console.error(`[realtime] sin token: ${(err as Error).message}`);
        cb({});
      });
    },
  });
  const touch = () => { lastFrameAt = Date.now(); };
  socket.io.engine?.on?.("packet", touch);
  socket.io.on("open", () => socket.io.engine.on("packet", touch));

  socket.on("connect", () => {
    touch();
    socket.emit("join-monitoring");
    // Tras reconectar pudieron perderse avisos: lo cacheado deja de ser confiable.
    if (everConnected) client.clearCache();
    everConnected = true;
    console.error("[realtime] conectado a Gavriel (join-monitoring)");
  });
  socket.on("connect_error", (err: Error) => console.error(`[realtime] connect_error: ${err.message}`));
  socket.on("disconnect", (reason: string) => console.error(`[realtime] desconectado: ${reason}`));

  for (const ev of MONITORING_EVENTS) {
    socket.on(ev, (payload: unknown) => {
      touch();
      events++;
      client.invalidatePrefixes(prefixesFor(ev, payload));
      if (ev === "new-event" || ev === "pending-events-update") for (const fn of listeners) fn();
    });
  }

  return {
    isAlive: () => socket.connected && Date.now() - lastFrameAt < SOCKET_ALIVE_MS,
    onPendingChange: (fn) => { listeners.push(fn); },
    stop: () => { socket.removeAllListeners(); socket.disconnect(); },
    stats: () => ({ connected: socket.connected, lastFrameAgoMs: lastFrameAt ? Date.now() - lastFrameAt : null, events }),
  };
}
