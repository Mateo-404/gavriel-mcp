import type { GavrielClient } from "../gavrielClient.js";
import { ok, err, ensureOk, paginationSchema, okStructured, okTruncated, truncateSchema, selectFields, normalizeAccountNumber, buildBody, wrapReadOnly, forwardParams, fieldsSchema, idSchema, isoDateTime, totalOf } from "./shared.js";
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/server";
import { requireConfirm, confirmSchema, runBatch, destructiveGuard, okOrInput, seg } from "./writeHelpers.js";
import { registerTool, type Role } from "./roles.js";

const ACCOUNT_FIELDS = [
  "accountNumber", "name", "description", "note", "address", "city", "state",
  "phone", "email", "latitude", "longitude", "serviceDate",
  "companyTechnicalId", "companyMonitoringId", "jurisdictionId",
] as const;

const asArray = (d: unknown): unknown[] =>
  Array.isArray(d) ? d : Array.isArray((d as { data?: unknown })?.data) ? (d as { data: unknown[] }).data : [];

// Claves escalares útiles de un dispositivo; los objetos anidados se reducen a {id,name}.
const DEVICE_LEAN_KEYS = [
  "id", "serialNumber", "deviceBrandId", "deviceModelId", "deviceKindId", "deviceConnectionTypeId", "deviceTaxonomyId",
  "zoneId", "chip1", "chip2", "imei", "alertType", "ownershipType", "cloudDeviceId", "cloudChannelNo", "status",
] as const;
const DEVICE_NESTED = ["deviceBrand", "deviceModel", "deviceKind", "deviceConnectionType", "zone"] as const;

export function leanDevice(d: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of DEVICE_LEAN_KEYS) if (d[k] !== undefined) out[k] = d[k];
  for (const k of DEVICE_NESTED) {
    const n = d[k] as Record<string, unknown> | null | undefined;
    if (n && typeof n === "object") out[k] = { id: n.id, name: n.name ?? n.code };
  }
  return out;
}

/**
 * Planifica PATCHs de `order` sin colisiones transitorias (unique constraint).
 * Simula rondas: un contacto se mueve cuando ningún otro pendiente ocupa su
 * destino. `safeOrder` es la secuencia a ejecutar; si queda un ciclo,
 * `needsTempSweep` indica que hay que pasar todo a valores temporales primero.
 * ponytail: O(n²) por ronda — n = contactos de una cuenta, sobra.
 */
export function planContactMoves(
  current: Array<{ id: string; order: number | null }>,
  finals: Map<string, number>,
  moving: string[],
): { safeOrder: string[]; needsTempSweep: boolean } {
  const state = new Map(current.map((c) => [c.id, c.order ?? Number.MAX_SAFE_INTEGER]));
  const pending = new Set(moving);
  const safeOrder: string[] = [];
  while (pending.size > 0) {
    // Destino libre = ningún otro contacto tiene hoy ese order.
    const ready = [...pending].filter((id) => ![...state].some(([other, o]) => other !== id && o === finals.get(id)));
    if (ready.length === 0) return { safeOrder, needsTempSweep: true };
    for (const id of ready) { state.set(id, finals.get(id)!); pending.delete(id); safeOrder.push(id); }
  }
  return { safeOrder, needsTempSweep: false };
}

export function registerAccountTools(server: McpServer, client: GavrielClient, role: Role): void {
  server.registerTool(
    "get_account",
    {
      title: "Obtener cuenta",
      description:
        "Usar cuando ya tenés una cuenta puntual y querés su ficha: por defecto devuelve un resumen compacto " +
        "(sin zonas/contactos/usuarios/intervenciones/dispositivos); pedí secciones con include o include:[\"all\"]. " +
        "Acepta ID interno o número de cuenta (se resuelve solo). " +
        "No usar para buscar por nombre (ver search_accounts / list_accounts) ni para el panorama operativo completo (ver get_account_dashboard).",
      inputSchema: z.object({
              id: z.string().describe("ID interno de la cuenta, o número de cuenta (hasta 10 dígitos; se resuelve al ID interno)"),
              include: z.array(z.enum(["all", "zones", "contacts", "users", "interventions", "devices"]))
                .optional()
                .describe("Secciones a incluir. Default: ninguna (resumen compacto). \"all\" = todas."),
              fields: fieldsSchema,
            }),
      annotations: { readOnlyHint: true },
    },
    async (args, ctx) => {
      const looksLikeAccountNumber = /^\d{1,10}$/.test(args.id);
      let id = args.id;
      if (looksLikeAccountNumber) {
        try {
          const res = await client.get("/accounts", { search: id, limit: 5 }, { signal: ctx.mcpReq.signal });
          const list = Array.isArray(res.data) ? res.data : (res.data as { data?: unknown[] } | null)?.data ?? [];
          const exact = list.find((a) => String((a as { accountNumber?: unknown }).accountNumber) === args.id);
          if (exact) id = (exact as { id: string }).id;
        } catch { /* fallthrough */ }
      }
      try {
        const res = await client.get(`/accounts/${seg(id)}`, undefined, { signal: ctx.mcpReq.signal });
        if (res.status >= 400) {
          const detail = (res.data as { message?: unknown })?.message ?? JSON.stringify(res.data);
          if (looksLikeAccountNumber) {
            return err(
              `No se encontró la cuenta "${seg(args.id)}" (se intentó como número y como ID interno). ` +
                `Verificá con search_accounts o list_accounts (search: "${seg(args.id)}"). Detalle: ${String(detail).slice(0, 200)}`,
            );
          }
          return err(`GET /accounts/${seg(id)} -> ${res.status}: ${String(detail).slice(0, 200)}`);
        }
        // Filtrar secciones si se pidió `include`
        const include = args.include as string[] | undefined;
        let data: unknown;
        {
          const d = res.data as Record<string, unknown>;
          const SECTION_KEYS: Record<string, string[]> = {
            zones: ["accountZones", "zones"],
            contacts: ["accountContacts", "contacts"],
            users: ["accountUsers", "users"],
            interventions: ["interventions"],
            devices: ["devices"],
          };
          const filtered = { ...d };
          for (const [section, keys] of Object.entries(SECTION_KEYS)) {
            if (!include?.includes("all") && !include?.includes(section)) {
              for (const k of keys) delete filtered[k];
            }
          }
          data = filtered;
        }
        if (args.fields) data = selectFields(data as Record<string, unknown>, args.fields as string[]);
        return okStructured(data);
      } catch (e) {
        if (looksLikeAccountNumber) {
          return err(
            `No se pudo resolver la cuenta "${seg(args.id)}" (se intentó como número y como ID interno). ` +
              `Verificá con search_accounts o list_accounts (search: "${seg(args.id)}"). Detalle: ${(e as Error).message}`,
          );
        }
        return err((e as Error).message);
      }
    },
  );

  server.registerTool(
    "list_accounts",
    {
      title: "Listar cuentas",
      description:
        "Usar cuando necesitás una página de cuentas con filtros (search/name/code) y paginación. " +
        "No usar para una búsqueda rápida y liviana de ID por texto (ver search_accounts) ni para el detalle de una cuenta (ver get_account).",
      inputSchema: z.object({
              ...paginationSchema,
              search: z.string().optional().describe("Búsqueda libre (nombre/código)"),
              name: z.string().optional().describe("Filtro por nombre de cuenta"),
              code: z.string().optional().describe("Filtro por código de cuenta"),
              exact: z.boolean().optional().describe("true = deja solo cuentas cuyo accountNumber es exactamente code (o search si no hay code); acepta número sin ceros"),
              truncate: truncateSchema,
              fields: fieldsSchema,
            }),
      annotations: { readOnlyHint: true },
    },
    async (args, ctx) => {
      const params: Record<string, unknown> = { page: args.page, limit: args.limit, ...forwardParams(args as Record<string, unknown>, ["search", "name", "code"]) };
      const res = await client.get("/accounts", params, { signal: ctx.mcpReq.signal });
      let data = ensureOk(res);
      const target = args.code ?? args.search;
      if (args.exact && target) {
        const want = normalizeAccountNumber(target);
        const hit = (a: unknown) => normalizeAccountNumber(String((a as { accountNumber?: unknown }).accountNumber ?? "")) === want;
        data = Array.isArray(data) ? data.filter(hit) : { ...(data as object), data: asArray(data).filter(hit) };
      }
      if (args.fields && Array.isArray(data)) {
        data = data.map((item) => selectFields(item as Record<string, unknown>, args.fields as string[]));
      }
      return okTruncated(data, args.truncate);
    },
  );

  registerTool(
    server, role, "full", "update_account",
    {
      title: "Actualizar cuenta",
      description:
        "PATCH /accounts/{id} (solo envía los provistos). Campos confirmados. Requiere confirm: true.",
      inputSchema: {
        id: idSchema,
        ...Object.fromEntries(
          ACCOUNT_FIELDS.map((f) => [f, z.string().nullish()]),
        ),
        confirm: confirmSchema,
      },
    },
    async (args) => {
      const body = buildBody(args as Record<string, unknown>, { optional: ACCOUNT_FIELDS });
      return requireConfirm(
        args.confirm,
        { tool: "update_account", method: "PATCH", path: `/accounts/${seg(args.id)}`, params: body },
        client,
        () => client.patch(`/accounts/${seg(args.id)}`, body),
      ).then(ok);
    },
  );

  registerTool(
    server, role, "lite", "add_account_note",
    {
      title: "Agregar nota a cuenta",
      description:
        "POST /accounts/{id}/notes. type: bitacora (log), temporal (con rango de fechas) o fija. Requiere confirm: true.",
      inputSchema: {
        accountId: idSchema,
        type: z.enum(["bitacora", "temporal", "fija"]).describe("Tipo de nota"),
        content: z.string().min(1),
        validFrom: isoDateTime.optional().describe("ISO datetime, solo para tipo temporal"),
        validUntil: isoDateTime.optional().describe("ISO datetime, solo para tipo temporal"),
        confirm: confirmSchema,
      },
    },
    async (args) => {
      const body = buildBody(args as Record<string, unknown>, {
        required: ["type", "content"],
        optional: ["validFrom", "validUntil"],
      });
      return requireConfirm(
        args.confirm,
        { tool: "add_account_note", method: "POST", path: `/accounts/${seg(args.accountId)}/notes`, params: body },
        client,
        () => client.post(`/accounts/${seg(args.accountId)}/notes`, body),
      ).then(ok);
    },
  );

  registerTool(
    server, role, "full", "bulk_add_account_note",
    {
      title: "Agregar nota a varias cuentas",
      description:
        "POST /accounts/{id}/notes a cada cuenta de la lista con el mismo cuerpo. " +
        "Sin confirm muestra el preview; con confirm ejecuta los POST en lote.",
      inputSchema: {
        accountIds: z.array(idSchema).min(1).max(100).describe("IDs de las cuentas destino"),
        type: z.enum(["bitacora", "temporal", "fija"]).describe("Tipo de nota"),
        content: z.string().min(1),
        validFrom: isoDateTime.optional().describe("ISO datetime, solo para tipo temporal"),
        validUntil: isoDateTime.optional().describe("ISO datetime, solo para tipo temporal"),
        confirm: confirmSchema,
      },
    },
    async (args, ctx) => {
      const body = buildBody(args as Record<string, unknown>, {
        required: ["type", "content"],
        optional: ["validFrom", "validUntil"],
      });
      const ids = [...new Set(args.accountIds)];
      const exec = {
        tool: "bulk_add_account_note",
        method: "POST",
        path: `/accounts/{id}/notes (${ids.length} cuentas)`,
        params: { accountIds: ids, ...body },
      };
      return requireConfirm(args.confirm, exec, client, async () => {
        const report = await runBatch(
          ids.map((id) => ({ id, run: (signal) => client.post(`/accounts/${seg(id)}/notes`, body, signal) })),
          ctx,
        );
        return { status: 200, data: report };
      }, destructiveGuard("bulk_add_account_note", exec, ctx)).then(okOrInput);
    },
  );

  registerTool(
    server, role, "full", "update_account_note",
    {
      title: "Actualizar nota de cuenta",
      description: "PATCH /accounts/{id}/notes/{noteId}. Requiere confirm: true.",
      inputSchema: {
        accountId: idSchema,
        noteId: idSchema,
        content: z.string().optional(),
        validFrom: z.string().optional(),
        validUntil: z.string().optional(),
        confirm: confirmSchema,
      },
    },
    async (args) => {
      const body = buildBody(args as Record<string, unknown>, { optional: ["content", "validFrom", "validUntil"] });
      return requireConfirm(
        args.confirm,
        { tool: "update_account_note", method: "PATCH", path: `/accounts/${seg(args.accountId)}/notes/${seg(args.noteId)}`, params: body },
        client,
        () => client.patch(`/accounts/${seg(args.accountId)}/notes/${seg(args.noteId)}`, body),
      ).then(ok);
    },
  );

  registerTool(
    server, role, "full", "delete_account_note",
    {
      title: "Eliminar nota de cuenta",
      description: "DELETE /accounts/{id}/notes/{noteId}. Requiere confirm: true.",
      inputSchema: {
        accountId: idSchema,
        noteId: idSchema,
        confirm: confirmSchema,
      },
      annotations: { destructiveHint: true },
    },
    async (args, ctx) => {
      const exec = { tool: "delete_account_note", method: "DELETE", path: `/accounts/${seg(args.accountId)}/notes/${seg(args.noteId)}`, params: {} };
      return requireConfirm(
        args.confirm,
        exec,
        client,
        () => client.delete(`/accounts/${seg(args.accountId)}/notes/${seg(args.noteId)}`),
        destructiveGuard("delete_account_note", exec, ctx),
      ).then(okOrInput);
    },
  );

  server.registerTool(
    "list_account_devices",
    {
      title: "Listar dispositivos de cuenta",
      description: "Usar cuando necesitás los dispositivos instalados en una cuenta (filtrables por marca/modelo). Por defecto devuelve una proyección liviana (ids, serie, marca/modelo/tipo {id,name}, zona, chips, imei, ids cloud, estado); `fields` elige claves exactas y `full: true` devuelve todo. Para un panorama completo ver get_account_dashboard.",
      inputSchema: z.object({
              id: z.string(),
              brandId: z.string().optional().describe("Filtrar por marca"),
              modelId: z.string().optional().describe("Filtrar por modelo"),
              status: z.string().optional().describe("Filtrar por estado"),
              full: z.boolean().optional().describe("true = objetos completos sin proyección"),
              truncate: truncateSchema,
              fields: fieldsSchema,
            }),
      annotations: { readOnlyHint: true },
    },
    wrapReadOnly(async (args, ctx) => {
      const params: Record<string, unknown> = {};
      if (args.brandId) params.brandId = args.brandId;
      if (args.modelId) params.modelId = args.modelId;
      if (args.status) params.status = args.status;
      const res = await client.get(`/accounts/${seg(args.id)}/devices`, Object.keys(params).length ? params : undefined, { signal: ctx.mcpReq.signal });
      let data = ensureOk(res);
      if (Array.isArray(data)) {
        data = args.fields
          ? data.map((item) => selectFields(item as Record<string, unknown>, args.fields as string[]))
          : args.full ? data : data.map((item) => leanDevice(item as Record<string, unknown>));
      }
      return okTruncated(data, args.truncate);
    }),
  );

  server.registerTool(
    "list_account_partitions",
    {
      title: "Listar particiones de cuenta",
      description: "Usar cuando necesitás las particiones de una cuenta (zonas agrupadas por área).",
      inputSchema: z.object({
              id: z.string(),
              truncate: truncateSchema,
              fields: fieldsSchema,
            }),
      annotations: { readOnlyHint: true },
    },
    wrapReadOnly(async (args, ctx) => {
      const res = await client.get(`/accounts/${seg(args.id)}/partitions`, undefined, { signal: ctx.mcpReq.signal });
      let data = ensureOk(res);
      if (args.fields && Array.isArray(data)) {
        data = data.map((item) => selectFields(item as Record<string, unknown>, args.fields as string[]));
      }
      return okTruncated(data, args.truncate);
    }),
  );

  server.registerTool(
    "list_account_users",
    {
      title: "Listar usuarios de cuenta",
      description: "Usar cuando necesitás los usuarios de panel/app asociados a una cuenta.",
      inputSchema: z.object({
              id: z.string(),
              truncate: truncateSchema,
              fields: fieldsSchema,
            }),
      annotations: { readOnlyHint: true },
    },
    wrapReadOnly(async (args, ctx) => {
      const res = await client.get(`/account-users/account/${seg(args.id)}`, undefined, { signal: ctx.mcpReq.signal });
      let data = ensureOk(res);
      if (args.fields && Array.isArray(data)) {
        data = data.map((item) => selectFields(item as Record<string, unknown>, args.fields as string[]));
      }
      return okTruncated(data, args.truncate);
    }),
  );

  server.registerTool(
    "list_account_contacts",
    {
      title: "Listar contactos de cuenta",
      description: "Usar cuando necesitás los contactos de emergencia de una cuenta, en su orden de llamado.",
      inputSchema: z.object({
              accountId: z.string(),
              truncate: truncateSchema,
              fields: fieldsSchema,
            }),
      annotations: { readOnlyHint: true },
    },
    wrapReadOnly(async (args, ctx) => {
      const accountId = normalizeAccountNumber(args.accountId);
      const res = await client.get("/account-contacts", { accountId }, { signal: ctx.mcpReq.signal });
      let data = ensureOk(res);
      if (args.fields && Array.isArray(data)) {
        data = data.map((item) => selectFields(item as Record<string, unknown>, args.fields as string[]));
      }
      return okTruncated(data, args.truncate);
    }),
  );

  server.registerTool(
    "list_useful_contacts",
    {
      title: "Listar contactos útiles",
      description: "Usar cuando necesitás teléfonos útiles (policía, bomberos, etc.), opcionalmente por jurisdicción.",
      inputSchema: z.object({
              jurisdictionId: z.string().optional().describe("Filtra por jurisdicción si viene"),
              truncate: truncateSchema,
              fields: fieldsSchema,
            }),
      annotations: { readOnlyHint: true },
    },
    wrapReadOnly(async (args, ctx) => {
      const path = args.jurisdictionId
        ? `/useful-contacts/jurisdiction/${seg(args.jurisdictionId)}`
        : "/useful-contacts";
      const res = await client.get(path, undefined, { signal: ctx.mcpReq.signal });
      let data = ensureOk(res);
      if (args.fields && Array.isArray(data)) {
        data = data.map((item) => selectFields(item as Record<string, unknown>, args.fields as string[]));
      }
      return okTruncated(data, args.truncate);
    }),
  );

  server.registerTool(
    "list_account_zones",
    {
      title: "Listar zonas de cuenta",
      description: "Usar cuando necesitás las zonas de alarma configuradas en una cuenta. Por defecto cada zona viene sin el objeto `account` anidado (repetido en todas); pedilo con include:[\"account\"] o full:true.",
      inputSchema: z.object({
              id: z.string(),
              include: z.array(z.enum(["account"])).optional().describe("Secciones anidadas a conservar (default: ninguna)"),
              full: z.boolean().optional().describe("true = zonas completas, con account anidado"),
              truncate: truncateSchema,
              fields: fieldsSchema,
            }),
      annotations: { readOnlyHint: true },
    },
    wrapReadOnly(async (args, ctx) => {
      const res = await client.get(`/zones/account/${seg(args.id)}`, undefined, { signal: ctx.mcpReq.signal });
      let data = ensureOk(res);
      if (Array.isArray(data) && !args.full && !args.include?.includes("account")) {
        data = data.map((z) => { const { account: _a, ...rest } = z as Record<string, unknown>; return rest; });
      }
      if (args.fields && Array.isArray(data)) {
        data = data.map((item) => selectFields(item as Record<string, unknown>, args.fields as string[]));
      }
      return okTruncated(data, args.truncate);
    }),
  );

  registerTool(
    server, role, "full", "add_account_contact",
    {
      title: "Agregar contacto a cuenta",
      description:
        "POST /account-contacts. `order` = posición del contacto (menor = primero). " +
        "Si la posición está rodeada de orders contiguos, llamá antes reorder_account_contacts para dejar lugar. Requiere confirm: true.",
      inputSchema: {
        accountId: idSchema,
        name: z.string().min(1),
        phone: z.string().optional(),
        email: z.string().optional(),
        description: z.string().optional(),
        order: z.number().int().optional(),
        confirm: confirmSchema,
      },
    },
    async (args) => {
      const accountId = normalizeAccountNumber(args.accountId);
      const body = buildBody({ ...args, accountId } as Record<string, unknown>, {
        required: ["accountId", "name"],
        optional: ["phone", "email", "description", "order"],
      });
      return requireConfirm(
        args.confirm,
        { tool: "add_account_contact", method: "POST", path: "/account-contacts", params: body },
        client,
        () => client.post("/account-contacts", body),
      ).then(ok);
    },
  );

  registerTool(
    server, role, "full", "update_account_contact",
    {
      title: "Actualizar contacto de cuenta",
      description:
        "PATCH /account-contacts/{id}. `order` = posición/prioridad del contacto (menor = primero). " +
        "Para mover varios o insertar en una posición usá reorder_account_contacts, que correja el resto automáticamente. Requiere confirm: true.",
      inputSchema: {
        contactId: idSchema,
        name: z.string().optional(),
        phone: z.string().optional(),
        email: z.string().optional(),
        description: z.string().optional(),
        order: z.number().int().optional().describe("Posición del contacto (menor = primero)"),
        confirm: confirmSchema,
      },
    },
    async (args) => {
      const body = buildBody(args as Record<string, unknown>, { optional: ["name", "phone", "email", "description", "order"] });
      return requireConfirm(
        args.confirm,
        { tool: "update_account_contact", method: "PATCH", path: `/account-contacts/${seg(args.contactId)}`, params: body },
        client,
        () => client.patch(`/account-contacts/${seg(args.contactId)}`, body),
      ).then(ok);
    },
  );

  registerTool(
    server, role, "full", "reorder_account_contacts",
    {
      title: "Reordenar contactos de cuenta",
      description:
        "Fija el orden final de TODOS los contactos de la cuenta según la secuencia pedida " +
        "(orderedContactIds[0] = posición 1). Espacia las posiciones de a 10 para dejar lugar a " +
        "inserciones futuras y corrige automáticamente a los demás contactos: solo hace PATCH de los que cambian. " +
        "Para insertar un contacto nuevo en la posición k: pasá la secuencia completa deseada acá " +
        "y después crealo con add_account_contact usando un order intermedio libre. Requiere confirm: true.",
      inputSchema: {
        accountId: idSchema,
        orderedContactIds: z
          .array(idSchema)
          .min(1)
          .max(200)
          .describe("IDs de contactos en el orden final deseado (índice 0 = posición 1). Debe incluir TODOS los contactos actuales."),
        confirm: confirmSchema,
      },
      annotations: { idempotentHint: true },
    },
    async (args) => {
      const accountId = normalizeAccountNumber(args.accountId);
      const listRes = await client.get("/account-contacts", { accountId });
      if (listRes.status >= 400) {
        return err(`GET /account-contacts -> ${listRes.status}: ${JSON.stringify(listRes.data).slice(0, 200)}`);
      }
      const contacts = (Array.isArray(listRes.data) ? listRes.data : (listRes.data as { data?: unknown[] })?.data ?? []) as Array<{ id?: string; name?: string; order?: number }>;
      // Si el backend paginó la respuesta, la validación "incluye TODOS" sería falsa.
      if (totalOf(listRes.data) > contacts.length) {
        return err(`La cuenta tiene ${totalOf(listRes.data)} contactos pero se recibieron ${contacts.length} (respuesta paginada). Reordenamiento abortado.`);
      }
      const currentIds = contacts.filter((c) => c.id).map((c) => c.id as string);
      const byId = new Map(contacts.filter((c) => c.id).map((c) => [c.id as string, c]));

      const requested = args.orderedContactIds;
      const dupes = requested.filter((id, i) => requested.indexOf(id) !== i);
      if (dupes.length) return err(`IDs duplicados en orderedContactIds: ${dupes.join(", ")}`);
      const missing = currentIds.filter((id) => !requested.includes(id));
      if (missing.length) {
        return err(
          `Faltan contactos actuales en orderedContactIds: ${missing.join(", ")}. ` +
            "La secuencia debe incluir TODOS los contactos de la cuenta. Consultalos con list_account_contacts.",
        );
      }
      const extra = requested.filter((id) => !byId.has(id));
      if (extra.length) {
        return err(`IDs que no existen en la cuenta: ${extra.join(", ")}. Usá list_account_contacts para ver los válidos.`);
      }

      // Orden final espaciado ×10: deja gaps para insertar sin correr a nadie.
      const finals = new Map(requested.map((id, i) => [id, (i + 1) * 10]));
      const cambios = requested
        .map((id) => ({ contactId: id, name: byId.get(id)?.name, from: byId.get(id)?.order ?? null, to: finals.get(id)! }))
        .filter((c) => c.from !== c.to);

      // Simula la secuencia de PATCHs y detecta colisiones transitorias
      // (dos contactos con el mismo `order` al mismo tiempo). Si hay ciclo,
      // barre todo a valores temporales altos antes de fijar los finales.
      // ponytail: O(n²) por paso — n = contactos de una cuenta, sobra.
      const { safeOrder, needsTempSweep } = planContactMoves(
        currentIds.map((id) => ({ id, order: byId.get(id)?.order ?? null })),
        finals,
        cambios.map((c) => c.contactId),
      );

      type Move = { contactId: string; order: number };
      const fases: Move[][] = [];
      if (needsTempSweep) {
        // Con ciclo: todo a valores temporales libres primero; después cualquier orden es seguro.
        fases.push(cambios.map((c, i) => ({ contactId: c.contactId, order: 1_000_000 + i * 10 })));
        fases.push(cambios.map((c) => ({ contactId: c.contactId, order: finals.get(c.contactId)! })));
      } else {
        // Sin ciclo: ejecutar en el orden seguro calculado (cada uno cuando su destino está libre).
        fases.push(safeOrder.map((id) => ({ contactId: id, order: finals.get(id)! })));
      }

      if (!args.confirm) {
        return ok({
          preview: true,
          mensaje: "Escritura NO ejecutada. Revisá el detalle y llamá de nuevo con `confirm: true` si querés ejecutarla.",
          accountId,
          ordenFinal: requested.map((id, i) => ({ posicion: i + 1, order: finals.get(id), contactId: id, name: byId.get(id)?.name })),
          cambios: cambios.length ? cambios : "nada que cambiar (ya está en ese orden)",
          ...(needsTempSweep ? { aviso: "Se necesita una pasada temporal para evitar orders duplicados durante el movimiento." } : {}),
          patchsAejecutar: fases.flat().length,
        });
      }

      const resultados: Array<{ contactId: string; ok: boolean; status?: number; error?: string }> = [];
      for (const [fi, fase] of fases.entries()) {
        // Si falló la pasada temporal, la final chocaría: se corta acá.
        if (fi > 0 && resultados.some((r) => !r.ok)) break;
        for (const move of fase) {
          const path = `/account-contacts/${seg(move.contactId)}`;
          try {
            const r = (await requireConfirm(
              true,
              { tool: "reorder_account_contacts", method: "PATCH", path, params: { order: move.order } },
              client,
              () => client.patch(path, { order: move.order }),
            )) as { ok?: boolean; status?: number };
            resultados.push({ contactId: move.contactId, ok: r.ok !== false, status: r.status });
          } catch (e) {
            resultados.push({ contactId: move.contactId, ok: false, error: (e as Error).message });
          }
        }
      }
      const fallidos = resultados.filter((r) => !r.ok);
      return ok({
        writeStatus: fallidos.length ? "partial_failure" : "applied",
        summary: { total: resultados.length, ok: resultados.length - fallidos.length, failed: fallidos.length },
        resultados,
        ...(fallidos.length ? { aviso: "Hubo fallos parciales: releé los contactos con list_account_contacts antes de reintentar." } : {}),
      });
    },
  );
}
