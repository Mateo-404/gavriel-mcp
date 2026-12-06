import type { GavrielClient } from "../gavrielClient.js";
import { ok, okTruncated, truncateSchema, selectFields, wrapReadOnly, fieldsSchema, idSchema, ensureOk } from "./shared.js";
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/server";
import { seg } from "./writeHelpers.js";
import type { Role } from "./roles.js";
import { defineRead, defineWrite } from "./registry.js";

export function registerServiceTools(server: McpServer, client: GavrielClient, role: Role): void {
  // A mano (get_service_panel, get_service_panel_summary, get_service): su schema
  // publicado no lleva el par truncate+fields que impone defineRead.
  server.registerTool(
    "get_service_panel",
    {
      title: "Obtener panel de servicios",
      description: "Usar cuando necesitás el panel completo de servicios (pendientes/agendados). Para solo totales ver get_service_panel_summary.",
      inputSchema: z.object({
              truncate: truncateSchema,
            }),
      annotations: { readOnlyHint: true },
    },
    wrapReadOnly(async (args) => {
      const res = await client.get("/services/panel");
      return okTruncated(ensureOk(res), args.truncate);
    }),
  );

  server.registerTool(
    "get_service_panel_summary",
    {
      title: "Obtener resumen del panel de servicios",
      description: "Usar cuando solo necesitás los totales del panel de servicios. Para el detalle ver get_service_panel.",
      inputSchema: z.object({
              truncate: truncateSchema,
            }),
      annotations: { readOnlyHint: true },
    },
    wrapReadOnly(async (args) => {
      const res = await client.get("/services/panel/summary");
      return okTruncated(ensureOk(res), args.truncate);
    }),
  );

  defineRead(server, client, {
    name: "list_technician_agenda",
    title: "Listar agenda de técnicos",
    description: "Usar cuando necesitás la agenda de un técnico en una fecha (YYYY-MM-DD) para ver disponibilidad o agendar con schedule_service.",
    shape: {
      userId: z.string(),
      date: z.iso.date().describe("Fecha (YYYY-MM-DD)"),
    },
    path: () => "/services/technician-agenda",
    params: ["userId", "date"],
  });

  server.registerTool(
    "get_service",
    {
      title: "Obtener servicio",
      description: "Usar cuando ya tenés el ID de un servicio y querés su detalle. No usar para el panel general (ver get_service_panel).",
      inputSchema: z.object({
              id: z.string(),
              fields: fieldsSchema,
            }),
      annotations: { readOnlyHint: true },
    },
    wrapReadOnly(async (args) => {
      const res = await client.get(`/services/${seg(args.id)}`);
      return ok(selectFields(ensureOk(res) as Record<string, unknown>, args.fields));
    }),
  );

  defineWrite(server, client, role, {
    name: "schedule_service",
    title: "Agendar servicio",
    description: "PATCH /services/{id}/schedule con fecha de agendado. Requiere confirm: true.",
    shape: {
      serviceId: idSchema,
      scheduledDate: z.string().describe("Fecha de agendado (ISO datetime)"),
      slotCount: z.number().int().optional().describe("Cantidad de slots"),
      assignedUserId: idSchema.optional().describe("Técnico asignado"),
    },
    method: "PATCH",
    path: (a) => `/services/${seg(a.serviceId)}/schedule`,
    body: { required: ["scheduledDate"], optional: ["slotCount", "assignedUserId"] },
  });

  defineWrite(server, client, role, {
    name: "update_service",
    title: "Actualizar servicio",
    description:
      "PATCH /services/{id} con los campos a modificar (solo envía los provistos). Requiere confirm: true.",
    shape: {
      serviceId: idSchema,
      accountId: idSchema.optional(),
      type: z.string().optional(),
      title: z.string().optional(),
      description: z.string().optional(),
      priority: z.string().optional(),
      assignedUserId: idSchema.optional(),
      categoryId: idSchema.optional(),
    },
    method: "PATCH",
    path: (a) => `/services/${seg(a.serviceId)}`,
    body: { optional: ["accountId", "type", "title", "description", "priority", "assignedUserId", "categoryId"] },
  });
}
