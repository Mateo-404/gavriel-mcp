import type { GavrielClient } from "../gavrielClient.js";
import { itemsOf, normalizeAccountNumber } from "./shared.js";
import { TICKET_STATUSES, TICKET_PRIORITIES } from "./shared.js";
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/server";
import { defineRead } from "./registry.js";

// Mismos estados que events.ts.
const EVENT_STATUSES = ["pending", "attending", "processed", "self-processed", "cancelled", "hidden"] as const;

export function registerSearchTools(server: McpServer, client: GavrielClient): void {
  defineRead(server, client, {
    name: "search_accounts",
    title: "Buscar cuentas (resumen)",
    description:
      "Usar para ubicar rápido el ID de una cuenta por texto (devuelve solo id, accountNumber y name). " +
      "No usar si necesitás paginación/filtros por name o code (ver list_accounts) ni el detalle (ver get_account). Output: [{id, accountNumber, name}]",
    shape: {
      query: z.string().min(1).describe("Texto de búsqueda (nombre o código de cuenta)"),
      limit: z.number().int().min(1).max(25).default(10).describe("Máximo de resultados (default 10, máx 25)"),
      exact: z.boolean().optional().describe("true = solo cuentas cuyo accountNumber es exactamente query (acepta número sin ceros, se normaliza a 10 dígitos). Evita que 3150 devuelva 31501234…"),
    },
    raw: true,
    path: () => "/accounts",
    // La API no tiene filtro exacto (bundle: solo search/limit/page): se busca por el número
    // normalizado (padded, casi sin falsos positivos) y se filtra del lado cliente.
    params: (a) => ({ search: a.exact ? normalizeAccountNumber(a.query) : a.query, limit: a.limit }),
    transform: (data, a) => {
      let list = itemsOf(data);
      if (a.exact) {
        const q = normalizeAccountNumber(a.query);
        list = list.filter((r) => normalizeAccountNumber(String(r.accountNumber ?? "")) === q);
      }
      return list.map((r) => ({ id: r.id, accountNumber: r.accountNumber, name: r.name }));
    },
  });

  defineRead(server, client, {
    name: "search_tickets",
    title: "Buscar tickets (resumen)",
    description:
      "Usar para un vistazo rápido de tickets con campos reducidos. " +
      "No usar si necesitás todos los campos, paginación o más filtros (ver list_tickets) ni un ticket puntual (ver get_ticket). Output: [{id, title, status, priority, accountId, createdAt}]",
    shape: {
      status: z.enum(TICKET_STATUSES).optional().describe("Filtrar por estado"),
      priority: z.enum(TICKET_PRIORITIES).optional().describe("Filtrar por prioridad"),
      accountId: z.string().optional().describe("Filtrar por ID de cuenta"),
      accountSearch: z.string().optional().describe("Buscar tickets de una cuenta por nombre/número"),
      limit: z.number().int().min(1).max(50).default(15).describe("Máximo de resultados (default 15, máx 50)"),
    },
    raw: true,
    path: () => "/tickets",
    params: (a) => {
      const params: Record<string, unknown> = {
        page: 1, limit: a.limit, sortBy: "createdAt", sortDirection: "desc",
      };
      if (a.status) params.status = a.status;
      if (a.priority) params.priority = a.priority;
      if (a.accountId) params.accountId = a.accountId;
      if (a.accountSearch) params.accountSearch = a.accountSearch;
      return params;
    },
    transform: (data) =>
      itemsOf(data).map((r) => ({ id: r.id, title: r.title, status: r.status, priority: r.priority, accountId: r.accountId, createdAt: r.createdAt })),
  });

  defineRead(server, client, {
    name: "search_events",
    title: "Buscar eventos (resumen)",
    description:
      "Usar para un vistazo rápido de eventos con campos reducidos (backend lento: siempre filtrar por accountId y/o fechas). " +
      "No usar si necesitás puerto/código/bridge o todos los campos (ver list_events) ni un evento puntual (ver get_event). Output: [{id, type, accountName, port, status, createdAt}]",
    shape: {
      accountId: z.string().describe("ID de cuenta (requerido para evitar queries lentas)"),
      status: z.enum(EVENT_STATUSES).optional().describe("Estado del evento"),
      dateFrom: z.string().optional().describe("Fecha inicio ISO datetime"),
      dateTo: z.string().optional().describe("Fecha fin ISO datetime"),
      limit: z.number().int().min(1).max(50).default(15).describe("Máximo de resultados (default 15, máx 50)"),
    },
    raw: true,
    path: () => "/events",
    params: (a) => {
      const params: Record<string, unknown> = {
        page: 1, limit: a.limit, sortBy: "createdAt", sortDirection: "desc",
        accountId: a.accountId,
      };
      if (a.status === "pending") params.pending = true;
      else if (a.status) params.status = a.status;
      if (a.dateFrom) params.dateFrom = a.dateFrom;
      if (a.dateTo) params.dateTo = a.dateTo;
      return params;
    },
    transform: (data) =>
      itemsOf(data).map((r) => {
        const account = r.account as Record<string, unknown> | undefined;
        const eventsType = r.eventsType as Record<string, unknown> | undefined;
        return {
          id: r.id,
          type: eventsType?.name ?? r.eventTypeName ?? null,
          accountName: account?.name ?? null,
          port: r.port ?? null,
          status: r.status,
          createdAt: r.createdAt,
        };
      }),
  });

  defineRead(server, client, {
    name: "search_users",
    title: "Buscar usuarios (resumen)",
    description:
      "Usar para ubicar usuarios por nombre o email con campos reducidos. " +
      "No usar para el listado completo/paginado de usuarios (ver list_users). " +
      "Output: [{id, name, email, role}]",
    shape: {
      query: z.string().optional().describe("Texto de búsqueda (nombre o email)"),
      limit: z.number().int().min(1).max(25).default(10).describe("Máximo de resultados (default 10, máx 25)"),
    },
    raw: true,
    path: () => "/users",
    params: (a) => {
      const params: Record<string, unknown> = { page: 1, limit: a.limit };
      if (a.query) params.search = a.query;
      return params;
    },
    transform: (data) => itemsOf(data).map((r) => ({ id: r.id, name: r.name, email: r.email, role: r.role })),
  });
}
