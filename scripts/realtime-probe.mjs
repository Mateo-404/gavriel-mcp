// Sonda de solo lectura del socket de monitoreo: conecta, hace join-monitoring y
// cuenta avisos durante N segundos. Uso: bun run build && bun scripts/realtime-probe.mjs [segundos]
import { loadConfig } from "../dist/config.js";
import { GavrielClient } from "../dist/gavrielClient.js";
import { startRealtime, MONITORING_EVENTS } from "../dist/realtime/socket.js";

const secs = Number(process.argv[2] ?? 45);
const config = loadConfig();
const client = new GavrielClient(config);
const seen = {};
const origInv = client.invalidatePrefixes.bind(client);
client.invalidatePrefixes = (p) => { for (const x of p) seen[x] = (seen[x] ?? 0) + 1; return origInv(p); };
const rt = startRealtime(client, config.GAVRIEL_API_BASE);
await new Promise((r) => setTimeout(r, secs * 1000));
console.log(JSON.stringify({ secs, stats: rt.stats(), alive: rt.isAlive(), invalidations: seen, listening: MONITORING_EVENTS }, null, 2));
rt.stop();
process.exit(0);
