// Volcado completo de tools/list (nombre, título, descripción, annotations, inputSchema)
// para refactors: el snapshot de contrato solo cubre nombre + inputSchema, esto detecta
// además cambios de descripción/annotations al migrar tools al registry.
//
// Uso (requiere `bun run build`):
//   bun scripts/dump-tools.mjs --out base.json     # guarda la línea base
//   bun scripts/dump-tools.mjs --check base.json   # compara; exit 1 si difiere
import { readFileSync, writeFileSync } from "node:fs";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { buildServer } from "../dist/server.js";

const arg = (n) => process.argv[process.argv.indexOf(n) + 1];
const fake = {
  email: "t@t",
  get: async () => ({ status: 200, data: {} }),
  postRead: async () => ({ status: 200, data: {} }),
  post: async () => ({ status: 200, data: {} }),
  patch: async () => ({ status: 200, data: {} }),
  put: async () => ({ status: 200, data: {} }),
  delete: async () => ({ status: 200, data: {} }),
};

const server = buildServer(fake, "full");
const [ct, st] = InMemoryTransport.createLinkedPair();
await server.connect(st);
const client = new Client({ name: "dump", version: "0.0.0" });
await client.connect(ct);
const { tools } = await client.listTools();
await client.close();

const dump = tools
  .map((t) => ({ name: t.name, title: t.title, description: t.description, annotations: t.annotations, inputSchema: t.inputSchema }))
  .sort((a, b) => a.name.localeCompare(b.name));

if (process.argv.includes("--out")) {
  writeFileSync(arg("--out"), JSON.stringify(dump, null, 2) + "\n");
  console.log(`dump: ${dump.length} tools -> ${arg("--out")}`);
} else if (process.argv.includes("--check")) {
  const base = JSON.parse(readFileSync(arg("--check"), "utf8"));
  const byName = new Map(base.map((t) => [t.name, t]));
  const diffs = [];
  for (const t of dump) {
    const b = byName.get(t.name);
    if (!b) { diffs.push(`+ ${t.name} (nueva)`); continue; }
    for (const k of ["title", "description", "annotations", "inputSchema"]) {
      if (JSON.stringify(t[k]) !== JSON.stringify(b[k])) diffs.push(`~ ${t.name}: cambió ${k}`);
    }
    byName.delete(t.name);
  }
  for (const n of byName.keys()) diffs.push(`- ${n} (faltante)`);
  if (diffs.length) { console.log(diffs.join("\n")); console.log(`\n${diffs.length} diferencia(s) vs ${arg("--check")}`); process.exit(1); }
  console.log(`dump: OK, ${dump.length} tools idénticas (título, descripción, annotations, schema)`);
} else {
  console.error("uso: --out <archivo> | --check <archivo>");
  process.exit(2);
}
