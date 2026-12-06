// Benchmark offline del costo de contexto: bytes y tokens estimados de
// tools/list por toolset (sin red: apunta a un host inválido).
// Uso: bun run build && bun scripts/bench.mjs [--json]
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SETS = ["all", "lazy", "core", "notifications", "video", "telephony", "infrastructure", "coreGaps", "composites"];
const ROLES = ["full", "lite", "readonly"];

async function measure(toolsets, role) {
  const env = {
    PATH: process.env.PATH ?? "",
    SystemRoot: process.env.SystemRoot ?? "",
    GAVRIEL_EMAIL: "bench@example.com",
    GAVRIEL_PASSWORD: "x",
    GAVRIEL_API_BASE: "https://localhost:9",
    GAVRIEL_MCP_ROLE: role,
    GAVRIEL_MCP_TOOLSETS: toolsets,
    GAVRIEL_MCP_LOG_DIR: mkdtempSync(join(tmpdir(), "gavriel-bench-")),
  };
  const t0 = performance.now();
  const transport = new StdioClientTransport({ command: process.execPath, args: [join(ROOT, "dist", "index.js")], env, cwd: ROOT });
  const client = new Client({ name: "bench", version: "0.0.0" });
  await client.connect(transport);
  const ready = performance.now() - t0;
  try {
    const { tools } = await client.listTools();
    const bytes = Buffer.byteLength(JSON.stringify(tools));
    // ~4 bytes/token es la heurística estándar para JSON en inglés/español.
    return { toolsets, role, tools: tools.length, bytes, tokensEst: Math.round(bytes / 4), startupMs: Math.round(ready) };
  } finally {
    await client.close();
  }
}

const rows = [];
for (const role of ROLES) rows.push(await measure("all", role));
for (const s of SETS.slice(1)) rows.push(await measure(s, "full"));
if (process.argv.includes("--json")) console.log(JSON.stringify(rows, null, 2));
else console.table(rows);
