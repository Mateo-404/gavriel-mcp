// Registry declarativo de tools: una spec por tool + un handler genérico.
//
// Reemplaza las mini-frameworks que vivían en coreGaps.ts (`write`),
// notifications.ts (`read`/`write` con `(client as any)[m]`) e
// infrastructure.ts (`run` con flag `guarded` manual). Invariantes que el
// handler garantiza para TODA tool registrada acá:
//  - el path se arma UNA vez: el preview muestra exactamente lo que se ejecuta;
//  - lecturas: ensureOk (un 4xx/5xx nunca vuelve como dato válido), la signal
//    del request MCP cancela el HTTP, y fields/truncate son uniformes;
//  - escrituras: requireConfirm + aprobación humana derivada de isDestructive()
//    (no se puede "olvidar" el guard por tool), annotations coherentes.
import type { McpServer, ServerContext, CallToolResult } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { GavrielClient } from "../gavrielClient.js";
import { ok, okTruncated, ensureOk, selectFields, truncateSchema, fieldsSchema, forwardParams, wrapReadOnly } from "./shared.js";
import { requireConfirm, confirmSchema, destructiveGuard, isDestructive, okOrInput, type WriteExecution } from "./writeHelpers.js";
import { registerTool, type Role } from "./roles.js";

export type WriteMethod = "POST" | "PATCH" | "PUT" | "DELETE";
// biome-ignore lint/suspicious/noExplicitAny: los args ya vienen validados por el inputSchema zod de la spec.
type Args = any;

/** Ejecuta una escritura por método (sin `any` sobre el cliente). */
export function callWrite(client: GavrielClient, method: WriteMethod, path: string, body?: unknown): Promise<{ status: number; data: unknown }> {
  switch (method) {
    case "POST": return client.post(path, body ?? {});
    case "PATCH": return client.patch(path, body ?? {});
    case "PUT": return client.put(path, body ?? {});
    case "DELETE": return client.delete(path);
  }
}

/** Proyección `fields` sobre array, envelope {data:[]} u objeto; luego truncate. */
export function shapeOutput(data: unknown, a: { fields?: string[]; truncate?: number }): CallToolResult {
  let d = data;
  if (a.fields?.length) {
    const env = d as { data?: unknown } | null;
    d = env && typeof env === "object" && !Array.isArray(env) && Array.isArray(env.data)
      ? { ...env, data: selectFields(env.data as Record<string, unknown>[], a.fields) }
      : selectFields(d as Record<string, unknown>, a.fields);
  }
  return a.truncate ? okTruncated(d, a.truncate) : ok(d);
}

export interface ReadSpec {
  name: string;
  title: string;
  description: string;
  shape: Record<string, z.ZodType>;
  path: (a: Args) => string;
  /** Claves de args que viajan como query string, o función que arma los params. */
  params?: readonly string[] | ((a: Args) => Record<string, unknown> | undefined);
  /** TTL de cache en ms (opt-in, solo datos semi-estáticos). */
  ttl?: number;
  /** Post-proceso del payload ya validado (antes de fields/truncate). */
  transform?: (data: unknown, a: Args) => unknown;
  /** Status que se devuelven como null en vez de error (p.ej. 404 = "no existe"). */
  nullOn?: readonly number[];
  /** Sin fields/truncate (payloads chicos y fijos). */
  raw?: boolean;
}

export function defineRead(server: McpServer, client: GavrielClient, s: ReadSpec): void {
  const shape = s.raw ? s.shape : { ...s.shape, truncate: truncateSchema, fields: fieldsSchema };
  server.registerTool(
    s.name,
    { title: s.title, description: s.description, inputSchema: z.object(shape), annotations: { readOnlyHint: true } },
    wrapReadOnly(async (a: Args, ctx: ServerContext) => {
      const path = s.path(a);
      const params = typeof s.params === "function" ? s.params(a) : s.params ? forwardParams(a, s.params) : undefined;
      const res = await client.get(path, params && Object.keys(params).length ? params : undefined, { signal: ctx.mcpReq.signal, ttl: s.ttl });
      if (s.nullOn?.includes(res.status)) return ok(null);
      const data = ensureOk(res, s.name);
      const out = s.transform ? s.transform(data, a) : data;
      return s.raw ? ok(out) : shapeOutput(out, a);
    }) as never,
  );
}

export interface WriteSpec {
  name: string;
  title: string;
  description: string;
  shape: Record<string, z.ZodType>;
  min?: Role;
  method: WriteMethod;
  path: (a: Args) => string;
  body?: (a: Args) => Record<string, unknown> | undefined;
  idempotent?: boolean;
}

/** Ejecución común (también para tools con registro propio que solo necesitan el gate). */
export function executeWrite(
  client: GavrielClient,
  tool: string,
  method: WriteMethod,
  path: string,
  body: Record<string, unknown> | undefined,
  confirm: boolean,
  ctx: ServerContext | undefined,
  opts: { forceGuard?: boolean } = {},
): Promise<CallToolResult> {
  const exec: WriteExecution = { tool, method, path, params: body ?? {} };
  const needsGuard = isDestructive(tool) || opts.forceGuard === true;
  const guard = needsGuard ? destructiveGuard(tool, exec, ctx, { force: opts.forceGuard }) : undefined;
  return requireConfirm(confirm, exec, client, () => callWrite(client, method, path, body), guard).then(okOrInput);
}

export function defineWrite(server: McpServer, client: GavrielClient, role: Role, s: WriteSpec): void {
  const destructive = isDestructive(s.name);
  registerTool(
    server, role, s.min ?? "full", s.name,
    {
      title: s.title,
      description: s.description,
      inputSchema: { ...s.shape, confirm: confirmSchema },
      annotations: {
        ...(destructive ? { destructiveHint: true } : {}),
        ...(s.idempotent ? { idempotentHint: true } : {}),
      },
    },
    (async (a: Args, ctx: ServerContext) => executeWrite(client, s.name, s.method, s.path(a), s.body?.(a), a.confirm === true, ctx)) as never,
  );
}
