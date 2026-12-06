// Smoke test del binario compilado: arranca `gavriel mcp serve` por stdio (sin red:
// API base inválida), lista tools y pide un preview de escritura. Uso:
//   bun scripts/smoke-bin.mjs [ruta-al-binario]   (default: bin/gavriel-<host>)
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

const host = `${process.platform}-${process.arch}${process.platform === "win32" ? ".exe" : ""}`;
const bin = resolve(process.argv[2] ?? join("bin", `gavriel-${host}`));
if (!existsSync(bin)) throw new Error(`no existe ${bin} (bun run build && bun run build:bin)`);
const env = { PATH: process.env.PATH ?? "", GAVRIEL_EMAIL: "fake@example.com", GAVRIEL_PASSWORD: "x", GAVRIEL_API_BASE: "https://localhost:9/api", GAVRIEL_MCP_ROLE: "full" };
for (const k of ["SystemRoot", "USERPROFILE", "LOCALAPPDATA", "APPDATA", "HOME", "TMPDIR", "TEMP"]) if (process.env[k]) env[k] = process.env[k];
const t0 = performance.now();
const client = new Client({ name: "smoke", version: "0" });
await client.connect(new StdioClientTransport({ command: bin, args: ["mcp", "serve"], env }));
const readyMs = Math.round(performance.now() - t0);
const { tools } = await client.listTools();
const r = await client.callTool({ name: "create_ticket", arguments: { title: "smoke" } });
const preview = JSON.parse(r.content[0].text).preview === true;
await client.close();
console.log(JSON.stringify({ bin, readyMs, tools: tools.length, preview }));
if (tools.length < 200 || !preview) process.exit(1);
