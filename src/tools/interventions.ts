import type { GavrielClient } from "../gavrielClient.js";
import { idSchema } from "./shared.js";
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/server";
import { seg } from "./writeHelpers.js";
import type { Role } from "./roles.js";
import { defineRead, defineWrite } from "./registry.js";

const INTERVENTION_STATUSES = [
  "in_progress",
  "waiting",
  "transferred",
  "closed",
  "observation",
] as const;

export function registerInterventionTools(server: McpServer, client: GavrielClient, role: Role): void {
  defineRead(server, client, {
    name: "list_interventions",
    title: "Intervenciones de cuenta",
    description: "Usar cuando necesitás las intervenciones de una cuenta (todas o solo las abiertas). No usar para crearlas/cerrarlas (ver create_intervention / close_intervention).",
    shape: {
      id: z.string().describe("ID de la cuenta"),
      openOnly: z.boolean().default(false).describe("Solo intervenciones abiertas"),
    },
    path: (a) => (a.openOnly ? `/interventions/account/${seg(a.id)}/open` : `/interventions/account/${seg(a.id)}`),
    transform: (data) => (Array.isArray(data) ? data : data ? [data] : []),
  });

  defineWrite(server, client, role, {
    name: "create_intervention",
    title: "Crear intervención",
    description: "Usar para abrir una intervención sobre una cuenta (POST /interventions). No usar para varias cuentas (ver create_bulk_interventions).",
    min: "lite",
    shape: {
      accountId: idSchema.describe("ID de la cuenta a intervenir"),
      assignedUserId: idSchema.optional().describe(
        "Usuario asignado. Si se omite, la API puede requerirlo — el frontend siempre lo envía.",
      ),
      currentStatus: z
        .enum(INTERVENTION_STATUSES)
        .default("in_progress")
        .describe("Estado inicial de la intervención"),
    },
    method: "POST",
    path: () => "/interventions",
    // Función (no BodySpec): conserva el orden de claves y el chequeo truthy de assignedUserId.
    body: (a) => ({
      accountId: a.accountId,
      ...(a.assignedUserId ? { assignedUserId: a.assignedUserId } : {}),
      currentStatus: a.currentStatus,
    }),
  });

  defineWrite(server, client, role, {
    name: "create_bulk_interventions",
    title: "Intervenciones masivas",
    description: "Usar para abrir la misma intervención sobre varias cuentas (máx 50; POST /interventions/bulk). Destructiva: pide aprobación humana.",
    shape: {
      accountIds: z.array(idSchema).min(1).max(50).describe("IDs de cuentas"),
      assignedUserId: idSchema.describe("Usuario asignado"),
      reason: z.string().min(1).describe("Motivo de la intervención"),
      eventTypeId: idSchema.optional().describe("ID del tipo de evento a procesar"),
    },
    method: "POST",
    path: () => "/interventions/bulk",
    body: (a) => {
      const body: Record<string, unknown> = { accountIds: a.accountIds, assignedUserId: a.assignedUserId, reason: a.reason };
      if (a.eventTypeId) body.eventTypeId = a.eventTypeId;
      return body;
    },
  });

  defineWrite(server, client, role, {
    name: "close_intervention",
    title: "Cerrar intervención",
    description: "Usar para dar por terminada una intervención (currentStatus=closed, con categoría/resolución opcionales). No usar para dejarla en observación (ver set_intervention_observation).",
    min: "lite",
    shape: {
      interventionId: idSchema,
      categoryId: idSchema.optional().describe("Categoría de cierre"),
      resolution: z.string().optional().describe("Resolución / motivo del cierre"),
    },
    method: "PATCH",
    path: (a) => `/interventions/${seg(a.interventionId)}`,
    body: (a) => {
      const body: Record<string, unknown> = { currentStatus: "closed" };
      if (a.categoryId) body.categoryId = a.categoryId;
      if (a.resolution) body.resolution = a.resolution;
      return body;
    },
  });

  defineWrite(server, client, role, {
    name: "set_intervention_observation",
    title: "Observación",
    description: "Usar para pasar una intervención a observación (currentStatus=observation) sin cerrarla, con comentario opcional. No usar para cerrarla (ver close_intervention).",
    min: "lite",
    shape: {
      interventionId: idSchema,
      observationComment: z.string().optional(),
    },
    method: "PATCH",
    path: (a) => `/interventions/${seg(a.interventionId)}`,
    body: (a) => {
      const body: Record<string, unknown> = { currentStatus: "observation" };
      if (a.observationComment) body.observationComment = a.observationComment;
      return body;
    },
  });
}
