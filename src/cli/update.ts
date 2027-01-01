import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, createWriteStream, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { configDir } from "../profiles.js";
import { copyExecutable } from "./install.js";
import { ask, closeInput } from "./io.js";
import { runningAsBinary } from "./paths.js";
import { select } from "./select.js";
import * as ui from "./ui.js";

const REPO = "Mateo-404/gavriel-mcp";
const CHECK_EVERY_MS = 4 * 60 * 60 * 1000;
const RETRY_AFTER_ERROR_MS = 15 * 60 * 1000;
const CHECK_TIMEOUT_MS = 1500; // al iniciar: sin red, la CLI no puede quedar esperando
const DOWNLOAD_TIMEOUT_MS = 10 * 60 * 1000;

// Se resuelve al cargar: en Linux, después de reemplazar el ejecutable, /proc/self/exe apunta al archivo borrado.
const SELF = ((): string => {
  try { return realpathSync(process.execPath); } catch { return process.execPath; }
})();

export const assetName = (): string => `gavriel-${process.platform}-${process.arch}${process.platform === "win32" ? ".exe" : ""}`;

// ── Versiones ──────────────────────────────────────────────────────────────
// Solo X.Y.Z: el repo también publica releases de la extensión y de la app móvil con otros tags.
const VERSION_RE = /^v?(\d+)\.(\d+)\.(\d+)$/;

export function isNewer(candidate: string, current: string): boolean {
  const a = VERSION_RE.exec(candidate), b = VERSION_RE.exec(current);
  if (!a || !b) return false;
  for (let i = 1; i <= 3; i++) if (Number(a[i]) !== Number(b[i])) return Number(a[i]) > Number(b[i]);
  return false;
}

// ── Origen ─────────────────────────────────────────────────────────────────
// GAVRIEL_UPDATE_URL existe para los tests y solo acepta loopback: nadie puede redirigir la descarga a otro host.
function source(): { latest: string; file: (version: string, name: string) => string } {
  const test = process.env.GAVRIEL_UPDATE_URL;
  if (test) {
    const u = new URL(test);
    if (u.protocol !== "http:" || u.hostname !== "127.0.0.1") throw new Error("GAVRIEL_UPDATE_URL solo acepta http://127.0.0.1");
    return { latest: `${u.origin}/latest`, file: (v, n) => `${u.origin}/v${v}/${n}` };
  }
  return {
    latest: `https://api.github.com/repos/${REPO}/releases/latest`,
    file: (v, n) => `https://github.com/${REPO}/releases/download/v${v}/${n}`,
  };
}

/** Última versión publicada (X.Y.Z) que tenga ejecutable para este sistema. */
export async function fetchLatest(timeoutMs: number): Promise<string> {
  const res = await fetch(source().latest, {
    headers: { accept: "application/vnd.github+json", "user-agent": "gavriel-cli" },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`GitHub respondió ${res.status}`);
  const r = (await res.json()) as { tag_name?: unknown; assets?: { name?: unknown }[] };
  const tag = String(r.tag_name ?? "");
  if (!VERSION_RE.test(tag)) throw new Error("la última publicación no es una versión de la CLI");
  if (!r.assets?.some((a) => a.name === assetName())) throw new Error(`${tag} no incluye un ejecutable para este sistema (${assetName()})`);
  return tag.replace(/^v/, "");
}

// ── Estado local (sin secretos) ────────────────────────────────────────────
interface State { latest?: string; nextCheck?: number; declined?: string }
const stateFile = (): string => join(configDir(), "update.json");

function readState(): State {
  try {
    const s = JSON.parse(readFileSync(stateFile(), "utf8")) as State | null;
    return s && typeof s === "object" ? s : {};
  } catch {
    return {}; // ausente o dañado: se vuelve a consultar
  }
}

function saveState(change: State): void {
  try {
    mkdirSync(configDir(), { recursive: true });
    const tmp = `${stateFile()}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify({ ...readState(), ...change }), { mode: 0o600 });
    renameSync(tmp, stateFile());
  } catch { /* sin permiso de escritura: solo se pierde la caché */ }
}

const checksEnabled = (): boolean => runningAsBinary() && !process.env.GAVRIEL_NO_UPDATE_CHECK && !process.env.CI;

/** Versión más nueva que `current`, o undefined. Usa la caché y nunca falla: un error de red no molesta a quien usa la CLI. */
export async function pendingUpdate(current: string): Promise<string | undefined> {
  let { latest, nextCheck } = readState();
  const now = Date.now();
  if (!nextCheck || nextCheck <= now || nextCheck > now + CHECK_EVERY_MS) {
    try {
      latest = await fetchLatest(CHECK_TIMEOUT_MS);
      saveState({ latest, nextCheck: now + CHECK_EVERY_MS });
    } catch {
      saveState({ nextCheck: now + RETRY_AFTER_ERROR_MS });
    }
  }
  return latest && isNewer(latest, current) ? latest : undefined;
}

/** Igual que pendingUpdate pero sin red: para armar el menú. */
export function knownUpdate(current: string): string | undefined {
  const { latest } = readState();
  return latest && isNewer(latest, current) ? latest : undefined;
}

// ── Descarga y reemplazo ───────────────────────────────────────────────────
async function get(url: string): Promise<Response> {
  const res = await fetch(url, { headers: { "user-agent": "gavriel-cli" }, signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
  if (!res.ok || !res.body) throw new Error(`No se pudo descargar ${url} (${res.status})`);
  return res;
}

/** Descarga `version`, verifica SHA-256 y que arranque, y recién entonces reemplaza `target`. */
export async function applyUpdate(version: string, target: string = SELF): Promise<void> {
  const name = assetName();
  const src = source();
  const expected = (await (await get(src.file(version, `${name}.sha256`))).text()).trim().split(/\s+/)[0]?.toLowerCase() ?? "";
  if (!/^[0-9a-f]{64}$/.test(expected)) throw new Error("El SHA-256 publicado no es válido; no se actualizó nada.");

  // Junto al ejecutable: si la carpeta no se puede escribir, falla antes de descargar.
  let dir: string;
  try {
    dir = mkdtempSync(join(dirname(target), ".gavriel-update-"));
  } catch (e) {
    throw new Error(`No se puede escribir en ${dirname(target)}: ${(e as Error).message}`);
  }
  const spin = ui.spinner(`Descargando gavriel ${version}`);
  try {
    const file = join(dir, name);
    const res = await get(src.file(version, name));
    const total = Number(res.headers.get("content-length")) || 0;
    const hash = createHash("sha256");
    let done = 0, shown = 0;
    const meter = new Transform({
      transform(chunk: Buffer, _enc, cb) {
        hash.update(chunk);
        done += chunk.length;
        const pct = total ? Math.floor((done / total) * 100) : 0;
        if (pct >= shown + 10) { shown = pct; spin.update(`Descargando gavriel ${version} ${Math.min(pct, 100)}%`); }
        cb(null, chunk);
      },
    });
    await pipeline(Readable.fromWeb(res.body as Parameters<typeof Readable.fromWeb>[0]), meter, createWriteStream(file));
    if (hash.digest("hex") !== expected) throw new Error("La descarga está dañada (el SHA-256 no coincide); no se actualizó nada.");
    chmodSync(file, 0o755);
    const v = spawnSync(file, ["--version"], { encoding: "utf8", windowsHide: true, timeout: 20000 });
    if (v.status !== 0 || v.stdout.trim() !== `gavriel ${version}`) throw new Error("El ejecutable descargado no responde bien; no se actualizó nada.");
    copyExecutable(file, target);
    spin.succeed(`gavriel ${version} instalado en ${target}`);
  } catch (e) {
    spin.stop();
    throw e;
  } finally {
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* Windows: antivirus con el archivo tomado */ }
  }
  console.error(ui.line("info", "Si usás el MCP desde este ejecutable, reiniciá Claude, Codex u OpenCode para que tomen la versión nueva."));
}

/** `gavriel update`: consulta siempre a GitHub. Devuelve true si reemplazó el ejecutable. */
export async function update(current: string, o: { check?: boolean; yes?: boolean } = {}): Promise<boolean> {
  let latest: string;
  try {
    latest = await fetchLatest(15_000);
  } catch (e) {
    throw new Error(`No se pudo consultar la última versión: ${(e as Error).message}`);
  }
  saveState({ latest, nextCheck: Date.now() + CHECK_EVERY_MS });
  if (!isNewer(latest, current)) {
    console.log(ui.line("ok", `Ya tenés la última versión (${current}).`, process.stdout));
    return false;
  }
  console.log(ui.line("info", `Hay una versión nueva: ${current} → ${latest}`, process.stdout));
  if (o.check) return false;
  if (!runningAsBinary()) {
    console.log(ui.line("info", "Estás usando el código fuente: actualizá con `git pull` y `bun run install:cli`.", process.stdout));
    return false;
  }
  if (!o.yes) {
    if (!process.stdin.isTTY) throw new Error("Actualización sin terminal interactiva: agregá --yes para confirmar.");
    const go = await select(`¿Actualizar a ${latest}?`, [{ label: "Sí", value: true }, { label: "No", value: false }]);
    if (!go) return false;
  }
  await applyUpdate(latest);
  return true;
}

/** Al abrir el menú: ofrece actualizar una sola vez por versión. Devuelve true si se actualizó. */
export async function offerUpdate(current: string, term: Parameters<typeof select>[2] = {}): Promise<boolean> {
  if (!checksEnabled()) return false;
  const latest = await pendingUpdate(current);
  if (!latest || readState().declined === latest) return false;
  const choice = await select(`Hay una versión nueva de gavriel: ${current} → ${latest}. ¿Actualizar ahora?`, [
    { label: "Sí", hint: "descarga, verifica y vuelve a abrir", value: "yes" },
    { label: "No", hint: "después: «Actualizar» en el menú o `gavriel update`", value: "no" },
  ] as const, term);
  if (choice === "no") saveState({ declined: latest }); // Esc no cuenta: vuelve a preguntar la próxima vez
  if (choice !== "yes") return false;
  try {
    // La caché solo decide si preguntar; qué se descarga lo dice GitHub en este momento.
    const version = await fetchLatest(15_000);
    if (!isNewer(version, current)) throw new Error(`La última versión publicada ahora es ${version}; no hay nada que actualizar.`);
    await applyUpdate(version);
    return true;
  } catch (e) {
    console.error(ui.line("fail", (e as Error).message));
    await ask(ui.prompt("Enter para seguir con la versión actual")); // el menú limpia la pantalla
    return false;
  }
}

/** Aviso de una línea para los subcomandos; corre en paralelo con el comando. */
export async function updateNotice(current: string): Promise<string | undefined> {
  if (!checksEnabled()) return undefined;
  const latest = await pendingUpdate(current);
  return latest && ui.line("info", `Hay una versión nueva de gavriel (${latest}). Actualizá con: gavriel update`);
}

/** Abre la versión recién instalada en la misma terminal y termina con su código de salida. */
export function relaunch(): never {
  closeInput();
  const r = spawnSync(SELF, [], { stdio: "inherit" });
  process.exit(r.status ?? 1);
}
