import type { GavrielClient } from "../gavrielClient.js";
import { paginationSchema, okTruncated, truncateSchema, selectFields, wrapReadOnly, forwardParams, fieldsSchema, idSchema, ensureOk } from "./shared.js";
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/server";
import { seg } from "./writeHelpers.js";
import { defineRead, defineWrite } from "./registry.js";
import type { Role } from "./roles.js";

const CACHE_TTL = 5 * 60_000;

export function registerOrgTools(server: McpServer, client: GavrielClient, role: Role): void {
  server.registerTool(
    "list_companies",
    {
      title: "Listar empresas",
      description: "Usar cuando necesitás listar empresas (paginado, búsqueda por nombre/código). No usar para técnicos de una empresa (ver list_company_technicians).",
      inputSchema: z.object({
              ...paginationSchema,
              search: z.string().optional().describe("Búsqueda libre (nombre/código)"),
              truncate: truncateSchema,
              fields: fieldsSchema,
            }),
      annotations: { readOnlyHint: true },
    },
    wrapReadOnly(async (args) => {
      // /companies no acepta `search` (400): filtra por name o code (AND si van juntos), así que se prueba name y luego code.
      const base = { page: args.page, limit: args.limit };
      let data = ensureOk<{ data?: unknown[] }>(await client.get("/companies", args.search ? { ...base, name: args.search } : base, { ttl: CACHE_TTL }), "/companies");
      if (args.search && Array.isArray(data?.data) && data.data.length === 0) data = ensureOk(await client.get("/companies", { ...base, code: args.search }, { ttl: CACHE_TTL }), "/companies");
      return okTruncated(selectFields(data as Record<string, unknown>, args.fields), args.truncate);
    }),
  );

  defineRead(server, client, {
    name: "list_company_technicians",
    title: "Listar técnicos de empresa",
    description: "Usar cuando necesitás los técnicos de una empresa por su ID (ver list_companies).",
    shape: { id: z.string() },
    path: (a) => `/companies/${seg(a.id)}/technicians`,
  });

  defineRead(server, client, {
    name: "list_users",
    title: "Listar usuarios",
    description: "Usar cuando necesitás el listado paginado de usuarios del sistema. No usar para ubicar uno por nombre/email con campos reducidos (ver search_users).",
    shape: {
      ...paginationSchema,
      search: z.string().optional().describe("Búsqueda libre (nombre/email)"),
    },
    path: () => "/users",
    params: (a) => ({ page: a.page, limit: a.limit, ...forwardParams(a, ["search"]) }),
  });

  server.registerTool(
    "list_roles",
    {
      title: "Listar roles",
      description: "Usar cuando necesitás los roles disponibles (p. ej. para asignar o filtrar usuarios).",
      inputSchema: z.object({
              truncate: truncateSchema,
            }),
      annotations: { readOnlyHint: true },
    },
    wrapReadOnly(async (args) => {
      const res = await client.get("/roles", undefined, { ttl: CACHE_TTL });
      return okTruncated(ensureOk(res), args.truncate);
    }),
  );

  defineRead(server, client, {
    name: "get_my_profile",
    title: "Obtener perfil propio",
    description: "Usar cuando necesitás saber quién es el usuario de la sesión (id, rol, permisos) antes de asignar o filtrar por él.",
    shape: {},
    raw: true,
    path: () => "/auth/profile",
  });

  defineWrite(server, client, role, {
    name: "add_technician_non_working_days",
    title: "Agregar días no laborales a técnico",
    description:
      "POST /users/{id}/non-working-days/range. Marca días no laborales del técnico. Requiere confirm: true.",
    shape: {
      userId: idSchema,
      from: z.iso.date().describe("Fecha de inicio (YYYY-MM-DD)"),
      to: z.iso.date().describe("Fecha de fin (YYYY-MM-DD)"),
      label: z.string().optional().describe("Etiqueta/razón opcional"),
    },
    method: "POST",
    path: (a) => `/users/${seg(a.userId)}/non-working-days/range`,
    body: { required: ["from", "to"], optional: ["label"] },
  });

  defineWrite(server, client, role, {
    name: "add_company_non_working_day",
    title: "Agregar día no laboral a empresa",
    description:
      "POST /companies/{id}/non-working-days. Marca un día no laboral de la empresa. Requiere confirm: true.",
    shape: {
      companyId: idSchema,
      date: z.iso.date().describe("Fecha (YYYY-MM-DD)"),
      label: z.string().optional().describe("Etiqueta/razón opcional"),
    },
    method: "POST",
    path: (a) => `/companies/${seg(a.companyId)}/non-working-days`,
    body: { required: ["date"], optional: ["label"] },
  });
}
