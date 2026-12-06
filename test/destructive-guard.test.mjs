// Invariante de seguridad: NINGUNA tool destructiva (isDestructive) escribe con
// confirm:true sin aprobación humana. Se llama a cada una con argumentos
// sintéticos válidos contra un cliente MCP SIN elicitation: el guard debe fallar
// cerrado (rejected_by_user / input_required) y el cliente HTTP no debe recibir
// ninguna escritura. Cubre también tools futuras sin escribir un test por tool.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { buildServer } from "../dist/server.js";
import { isDestructive, setDestructiveApproval } from "../dist/tools/writeHelpers.js";

function fakeGavriel() {
  const writes = [];
  const read = async () => ({ status: 200, data: { data: [{ id: "1", order: 10, name: "x" }], meta: { pagination: { total: 1 } } } });
  const write = (m) => async (path) => { writes.push(`${m} ${path}`); return { status: 200, data: {} }; };
  return {
    writes,
    client: { email: "t@t", get: read, postRead: read, post: write("POST"), patch: write("PATCH"), put: write("PUT"), delete: write("DELETE") },
  };
}

// Valor sintético mínimo que satisface un JSON Schema (zod 4 -> JSON Schema).
function sample(s, key = "") {
  if (!s || typeof s !== "object") return "1";
  if (s.const !== undefined) return s.const;
  if (s.enum) return s.enum[0];
  if (s.anyOf) return sample(s.anyOf.find((x) => x.type !== "null") ?? s.anyOf[0], key);
  if (s.oneOf) return sample(s.oneOf[0], key);
  const t = Array.isArray(s.type) ? s.type.find((x) => x !== "null") : s.type;
  switch (t) {
    case "boolean": return false;
    case "integer": case "number": return Math.max(s.minimum ?? 1, s.exclusiveMinimum !== undefined ? s.exclusiveMinimum + 1 : 1);
    case "array": return Array.from({ length: Math.max(1, s.minItems ?? 1) }, (_, i) => {
      const v = sample(s.items, key);
      return typeof v === "string" ? `${v}${i}` : v;
    });
    case "object": {
      const o = {};
      for (const k of s.required ?? []) o[k] = sample(s.properties?.[k], k);
      return o;
    }
    default: {
      if (s.format === "email" || /email/i.test(key)) return "a@example.com";
      if (s.format === "date-time" || /date|from$|until|at$/i.test(key)) return "2026-08-01T00:00:00.000Z";
      if (s.pattern === "^\\d{4}-\\d{2}-\\d{2}$" || /^(from|to|date)$/.test(key)) return "2026-08-01";
      const min = s.minLength ?? 1;
      return "1".repeat(Math.max(1, min));
    }
  }
}

test("toda tool destructiva falla cerrado sin elicitation (0 escrituras)", async () => {
  // Default explícito: no depender del orden de archivos (otro test puede haberlo apagado).
  setDestructiveApproval("elicitation");
  const fake = fakeGavriel();
  const server = buildServer(fake.client, "full");
  const [ct, st] = InMemoryTransport.createLinkedPair();
  await server.connect(st);
  const client = new Client({ name: "no-elicit", version: "0.0.0" }); // sin capability elicitation
  await client.connect(ct);
  try {
    const { tools } = await client.listTools();
    const destructive = tools.filter((t) => isDestructive(t.name));
    assert.ok(destructive.length >= 40, `esperaba ≥40 tools destructivas, hay ${destructive.length}`);
    const leaked = [];
    const notExercised = [];
    for (const t of destructive) {
      const args = { ...sample(t.inputSchema), confirm: true };
      const before = fake.writes.length;
      let r;
      try {
        r = await client.callTool({ name: t.name, arguments: args });
      } catch (e) {
        // El SDK no puede pedir la aprobación a un cliente sin elicitation: falla cerrado (correcto).
        if (!/Cannot request input/.test(e.message)) notExercised.push(`${t.name}: ${e.message.slice(0, 80)}`);
        if (fake.writes.length > before) leaked.push(`${t.name} -> ${fake.writes.slice(before).join(", ")}`);
        continue;
      }
      if (fake.writes.length > before) leaked.push(`${t.name} -> ${fake.writes.slice(before).join(", ")}`);
      const text = r.content?.[0]?.text ?? "";
      if (r.isError && !/rejected_by_user|input_required|Cannot request input/.test(text)) notExercised.push(`${t.name}: ${text.slice(0, 80)}`);
    }
    assert.deepEqual(leaked, [], `tools destructivas que escribieron sin aprobación:\n${leaked.join("\n")}`);
    // Si la validación de args sintéticos impide llegar al guard, el test no prueba esa tool: que sean pocas.
    assert.ok(notExercised.length <= destructive.length * 0.2, `demasiadas tools no ejercitadas (${notExercised.length}):\n${notExercised.join("\n")}`);
  } finally {
    await client.close();
  }
});
