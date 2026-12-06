// Lecturas descubiertas por ingeniería inversa del bundle del frontend
// (docs/reverse-engineering.md). Cada path/params está citado del bundle; nada inventado.
// Consolidadas por dominio (una tool con `view`) para no inflar tools/list.
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { GavrielClient } from "../gavrielClient.js";
import { idSchema } from "./shared.js";
import { seg } from "./writeHelpers.js";
import type { Role } from "./roles.js";
import { defineRead } from "./registry.js";

const ACCESS_VIEWS = ["matrix", "history", "user", "explain", "group-users"] as const;

export function registerDiscoveredTools(server: McpServer, client: GavrielClient, _role: Role): void {
  defineRead(server, client, {
    name: "get_my_scope",
    title: "Mi alcance (permisos, cuentas, empresas)",
    description:
      "Usar cuando necesites saber qué puede ver/hacer el usuario autenticado: access = permisos efectivos (GET /me/access), " +
      "accounts = cuentas visibles con búsqueda (GET /me/accounts), companies = empresas técnicas propias (GET /me/companies?type=technical). " +
      "No usar para otro usuario (ver get_access_admin view=user).",
    shape: {
      view: z.enum(["access", "accounts", "companies"]).describe("Qué leer"),
      search: z.string().max(100).optional().describe("Solo accounts: texto a buscar"),
      page: z.number().int().min(1).default(1).describe("Solo accounts"),
      limit: z.number().int().min(1).max(100).default(25).describe("Solo accounts"),
    },
    path: (a) => `/me/${a.view}`,
    params: (a) =>
      a.view === "accounts" ? { search: a.search, page: a.page, limit: a.limit }
      : a.view === "companies" ? { type: "technical" }
      : undefined,
  });

  defineRead(server, client, {
    name: "get_access_admin",
    title: "Administración de accesos (lectura)",
    description:
      "Usar cuando haya que auditar permisos: matrix = matriz grupos×permisos con su version; history = cambios de permisos (paginado); " +
      "user = accesos efectivos de un usuario (userId); explain = por qué un usuario ve una cuenta (userId + accountId); " +
      "group-users = usuarios de un grupo (groupId). Solo lectura; requiere rol admin en Gavriel (403 si no).",
    shape: {
      view: z.enum(ACCESS_VIEWS).describe("Vista"),
      userId: idSchema.optional().describe("user / explain"),
      accountId: idSchema.optional().describe("explain"),
      groupId: idSchema.optional().describe("group-users"),
      page: z.number().int().min(1).default(1).describe("history"),
      limit: z.number().int().min(1).max(100).default(25).describe("history"),
    },
    path: (a) => {
      const need = (k: string) => {
        if (!a[k]) throw new Error(`view=${a.view} requiere ${k}`);
        return seg(a[k]);
      };
      switch (a.view as (typeof ACCESS_VIEWS)[number]) {
        case "matrix": return "/access-admin/matrix";
        case "history": return "/access-admin/history";
        case "user": return `/access-admin/users/${need("userId")}/access`;
        case "explain": return `/access-admin/users/${need("userId")}/accounts/${need("accountId")}/explanation`;
        case "group-users": return `/access-admin/groups/${need("groupId")}/users`;
      }
    },
    params: (a) => (a.view === "history" ? { page: a.page, limit: a.limit } : undefined),
  });

  defineRead(server, client, {
    name: "get_account_community",
    title: "Configuración de comunidad de una cuenta",
    description:
      "GET /accounts/{id}/community. Usar cuando necesites saber si una cuenta es barrio/comunidad, qué botones de alerta tiene habilitados " +
      "(robbery, suspicious, accident, …) y sus dueños. No usar para notificar al barrio (ver notify_barrio).",
    shape: { accountId: idSchema.describe("ID de la cuenta") },
    path: (a) => `/accounts/${seg(a.accountId)}/community`,
    raw: true,
  });
}
