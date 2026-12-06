// Regresiones de la auditoría 2026-12: bugs confirmados y endurecimiento.
import { test } from "node:test";
import assert from "node:assert/strict";
import { isoDateTime, ok } from "../dist/tools/shared.js";
import { seg, requireConfirm, buildPreview, redactSecrets } from "../dist/tools/writeHelpers.js";
import { planContactMoves } from "../dist/tools/accounts.js";

const mockClient = { email: "t@t", get: async () => ({ status: 200, data: { id: "1" } }) };

test("isoDateTime acepta fechas ISO reales y rechaza basura", () => {
  assert.equal(isoDateTime.safeParse("2026-08-01T00:00:00.000Z").success, true);
  assert.equal(isoDateTime.safeParse("2026-08-01T10:20:30-03:00").success, true);
  assert.equal(isoDateTime.safeParse("dddd-dd-ddT").success, false);
  assert.equal(isoDateTime.safeParse("2026-08-01").success, false);
  assert.equal(isoDateTime.safeParse("2026-13-45T99:99:99Z").success, false);
});

test("seg rechaza segmentos de path que escapan del recurso", () => {
  for (const bad of ["..", ".", ""]) assert.throws(() => seg(bad), /ID inválido/);
  assert.equal(seg("abc-123"), "abc-123");
  assert.equal(seg("a/b"), "a%2Fb");
  assert.equal(seg(42), "42");
});

test("planContactMoves: cadena C 5→10, A 10→20, B 20→30 se ejecuta B, A, C", () => {
  const current = [{ id: "A", order: 10 }, { id: "B", order: 20 }, { id: "C", order: 5 }];
  const finals = new Map([["C", 10], ["A", 20], ["B", 30]]);
  const r = planContactMoves(current, finals, ["C", "A", "B"]);
  assert.equal(r.needsTempSweep, false);
  assert.deepEqual(r.safeOrder, ["B", "A", "C"]);
  // Simular: ningún paso deja dos contactos con el mismo order.
  const state = new Map(current.map((c) => [c.id, c.order]));
  for (const id of r.safeOrder) {
    state.set(id, finals.get(id));
    const vals = [...state.values()];
    assert.equal(new Set(vals).size, vals.length, `colisión tras mover ${id}`);
  }
});

test("planContactMoves: swap A↔B requiere pasada temporal", () => {
  const r = planContactMoves([{ id: "A", order: 10 }, { id: "B", order: 20 }], new Map([["A", 20], ["B", 10]]), ["A", "B"]);
  assert.equal(r.needsTempSweep, true);
});

test("requireConfirm: 4xx => writeStatus http_error e isError", async () => {
  const r = await requireConfirm(true, { tool: "update_ticket", method: "PATCH", path: "/tickets/1", params: {} }, mockClient, async () => ({ status: 422, data: { message: "x" } }));
  assert.equal(r.writeStatus, "http_error");
  assert.equal(ok(r).isError, true);
});

test("requireConfirm: timeout => outcome_unknown con relectura, sin relanzar", async () => {
  const timeout = Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });
  const r = await requireConfirm(true, { tool: "update_ticket", method: "PATCH", path: "/tickets/1", params: {} }, mockClient, async () => { throw timeout; });
  assert.equal(r.writeStatus, "outcome_unknown");
  assert.equal(r.verifiedState.reRead.status, 200);
  assert.equal(ok(r).isError, true);
});

test("requireConfirm: error de validación local se relanza (no es incierto)", async () => {
  await assert.rejects(
    requireConfirm(true, { tool: "x", method: "POST", path: "/x", params: {} }, mockClient, async () => { throw new Error("boom de programación"); }),
    /boom/,
  );
});

test("preview y elicitation redactan secretos a cualquier profundidad", () => {
  const p = buildPreview({ tool: "create_user", method: "POST", path: "/users", params: { email: "a@b", password: "S3cret", nested: { token: "T" } } });
  const s = JSON.stringify(p);
  assert.doesNotMatch(s, /S3cret|"T"/);
  assert.match(s, /a@b/);
  assert.deepEqual(redactSecrets([{ otp: "1" }]), [{ otp: "[REDACTED]" }]);
});

test("lazy toolsets: arranca con core + enable_toolset y carga grupos bajo demanda", async () => {
  const { Client, InMemoryTransport } = await import("@modelcontextprotocol/client");
  const { buildServer } = await import("../dist/server.js");
  const prev = process.env.GAVRIEL_MCP_TOOLSETS;
  process.env.GAVRIEL_MCP_TOOLSETS = "lazy";
  try {
    const server = buildServer(new Proxy({}, { get: () => async () => ({ status: 200, data: [] }) }), "full");
    const [ct, st] = InMemoryTransport.createLinkedPair();
    await server.connect(st);
    let changed = 0;
    const client = new Client({ name: "lazy", version: "0" });
    client.setNotificationHandler?.("notifications/tools/list_changed", () => { changed++; });
    await client.connect(ct);
    const before = (await client.listTools()).tools.map((t) => t.name);
    assert.ok(before.includes("enable_toolset"));
    assert.ok(!before.includes("create_bridge"));
    const r = await client.callTool({ name: "enable_toolset", arguments: { toolsets: ["infrastructure"] } });
    assert.match(r.content[0].text, /"enabled":\["infrastructure"\]/);
    const after = (await client.listTools()).tools.map((t) => t.name);
    assert.ok(after.includes("create_bridge"));
    // Idempotente: volver a habilitarlo no duplica registros.
    const r2 = await client.callTool({ name: "enable_toolset", arguments: { toolsets: ["infrastructure"] } });
    assert.match(r2.content[0].text, /"alreadyActive":\["infrastructure"\]/);
    await new Promise((res) => setTimeout(res, 20));
    assert.ok(changed >= 1, "esperaba notifications/tools/list_changed");
    await client.close();
  } finally {
    if (prev === undefined) delete process.env.GAVRIEL_MCP_TOOLSETS; else process.env.GAVRIEL_MCP_TOOLSETS = prev;
  }
});

test("ok() aplica el tope global de respuesta sin recursión (ítem único gigante)", () => {
  const huge = [{ blob: "x".repeat(400_000) }];
  const r = ok(huge);
  assert.ok(r.content[0].text.length < 1_000_000);
  const many = Array.from({ length: 5000 }, (_, i) => ({ i, pad: "y".repeat(100) }));
  const r2 = ok(many);
  assert.ok(r2.content[0].text.length <= 150_000);
  assert.match(r2.content[0].text, /_truncado/);
});
