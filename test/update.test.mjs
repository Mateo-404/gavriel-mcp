import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { applyUpdate, assetName, fetchLatest, isNewer, knownUpdate, pendingUpdate } from "../dist/cli/update.js";

// Servidor de releases falso en 127.0.0.1 y config en un temporal: nunca se consulta GitHub ni se toca el ejecutable real.
const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const EXT = process.platform === "win32" ? ".exe" : "";
const BIN = join(ROOT, "bin", assetName());
const e2e = { skip: existsSync(BIN) && process.versions.bun ? false : "falta bin/ (bun run build:bin)" };
const dir = mkdtempSync(join(tmpdir(), "gavriel-upd-"));
const state = { tag: "v99.0.0", assets: [assetName()], status: 200, file: Buffer.from("x"), sha: undefined, hits: 0 };
const sha = (b) => createHash("sha256").update(b).digest("hex");
const KEYS = ["GAVRIEL_UPDATE_URL", "GAVRIEL_CONFIG_DIR"];
const prev = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
let server;

before(async () => {
  server = http.createServer((req, res) => {
    state.hits++;
    if (state.status !== 200) { res.statusCode = state.status; return res.end("{}"); }
    if (req.url === "/latest") return res.end(JSON.stringify({ tag_name: state.tag, assets: state.assets.map((name) => ({ name })) }));
    if (req.url.endsWith(".sha256")) return res.end(`${state.sha ?? sha(state.file)}  ${assetName()}\n`);
    res.end(state.file);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  process.env.GAVRIEL_UPDATE_URL = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
  for (const k of KEYS) { if (prev[k] === undefined) delete process.env[k]; else process.env[k] = prev[k]; }
  server.close();
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

function fresh(name) {
  Object.assign(state, { tag: "v99.0.0", assets: [assetName()], status: 200, file: Buffer.from("x"), sha: undefined, hits: 0 });
  const d = join(dir, name);
  mkdirSync(d, { recursive: true });
  process.env.GAVRIEL_CONFIG_DIR = join(d, "cfg");
  return d;
}

test("isNewer: compara por número, ignora tags ajenos y nunca baja de versión", () => {
  assert.ok(isNewer("v1.10.0", "1.9.9"));
  assert.ok(isNewer("2.0.0", "1.99.99"));
  for (const [a, b] of [["1.3.2", "1.3.2"], ["1.3.1", "1.3.2"], ["extension-v9.0.0", "1.0.0"], ["v2.0.0-rc.1", "1.0.0"], ["2.0.0", "dev"]]) assert.ok(!isNewer(a, b), `${a} vs ${b}`);
});

test("fetchLatest: rechaza releases de otros productos y sin ejecutable para este sistema", async () => {
  fresh("latest");
  assert.equal(await fetchLatest(2000), "99.0.0");
  state.tag = "extension-v0.128.0";
  await assert.rejects(fetchLatest(2000), /no es una versión de la CLI/);
  Object.assign(state, { tag: "v99.0.0", assets: ["otro"] });
  await assert.rejects(fetchLatest(2000), /no incluye un ejecutable/);
});

test("GAVRIEL_UPDATE_URL no puede apuntar a otro host", async () => {
  const good = process.env.GAVRIEL_UPDATE_URL;
  try {
    for (const bad of ["https://example.com", "http://127.0.0.1.example.com", "http://localhost@example.com"]) {
      process.env.GAVRIEL_UPDATE_URL = bad;
      await assert.rejects(fetchLatest(2000), /solo acepta/);
    }
  } finally {
    process.env.GAVRIEL_UPDATE_URL = good;
  }
});

test("pendingUpdate: usa la caché, y sin red no falla ni insiste", async () => {
  fresh("cache");
  assert.equal(await pendingUpdate("1.0.0"), "99.0.0");
  assert.equal(await pendingUpdate("1.0.0"), "99.0.0");
  assert.equal(state.hits, 1);
  assert.equal(knownUpdate("99.0.0"), undefined);
  fresh("offline");
  state.status = 503;
  assert.equal(await pendingUpdate("1.0.0"), undefined);
  assert.equal(await pendingUpdate("1.0.0"), undefined);
  assert.equal(state.hits, 1);
  writeFileSync(join(process.env.GAVRIEL_CONFIG_DIR, "update.json"), "{roto");
  state.status = 200;
  assert.equal(await pendingUpdate("1.0.0"), "99.0.0", "un archivo dañado se regenera");
});

test("applyUpdate: con SHA-256 distinto, inválido o un ejecutable que no arranca, no toca el instalado", async () => {
  const d = fresh("bad");
  const target = join(d, `gavriel${EXT}`);
  writeFileSync(target, "original");
  const intact = () => {
    assert.equal(readFileSync(target, "utf8"), "original");
    assert.ok(readdirSync(d).every((f) => !f.startsWith(".gavriel-update-")), "sin temporales");
  };
  state.sha = "0".repeat(64);
  await assert.rejects(applyUpdate("99.0.0", target), /dañada/);
  intact();
  state.sha = "<html>";
  await assert.rejects(applyUpdate("99.0.0", target), /SHA-256 publicado no es válido/);
  intact();
  state.sha = undefined; // hash correcto, pero no es un ejecutable
  await assert.rejects(applyUpdate("99.0.0", target), /no responde bien/);
  intact();
  state.status = 404;
  await assert.rejects(applyUpdate("99.0.0", target), /404/);
  intact();
});

// Con el ejecutable real: se reemplaza a sí mismo mientras corre (en Windows el .exe está en uso).
test("gavriel update --yes: se reemplaza a sí mismo por la versión nueva", e2e, async () => {
  const d = fresh("e2e");
  const exe = join(d, `gavriel${EXT}`);
  copyFileSync(BIN, exe);
  chmodSync(exe, 0o755);
  const next = join(d, "next", assetName());
  execFileSync(process.execPath, ["build", join(ROOT, "dist", "cli.js"), "--compile", '--define=__GAVRIEL_VERSION__="99.0.0"', "--define=__GAVRIEL_BINARY__=true", `--outfile=${next}`], { stdio: "pipe" });
  state.file = readFileSync(next);
  const env = { ...process.env, GAVRIEL_PLAIN: "1", CI: "" };
  // Asíncrono: el servidor falso vive en este mismo proceso.
  const run = (...args) => new Promise((done) => {
    execFile(exe, args, { env, encoding: "utf8", timeout: 60000, windowsHide: true }, (err, stdout, stderr) => done({ code: err ? err.code : 0, stdout, stderr }));
  });
  const check = await run("update", "--check");
  assert.match(check.stdout, /→ 99\.0\.0|> 99\.0\.0/);
  assert.doesNotMatch((await run("--version")).stdout, /99\.0\.0/, "--check no instala");
  const noYes = await run("update");
  assert.equal(noYes.code, 1);
  assert.match(noYes.stderr, /--yes/);
  const r = await run("update", "--yes");
  assert.equal(r.code, 0, r.stderr + r.stdout);
  assert.equal((await run("--version")).stdout.trim(), "gavriel 99.0.0");
  assert.match((await run("update")).stdout, /Ya tenés la última versión/);
});
