// Binarios autocontenidos con `bun build --compile` (reemplaza Node SEA + postject).
//
// Produce, por target:
//   gavriel-mcp-<plat>-<arch>[.exe]  (entry dist/index.js, el servidor MCP)
//   gavriel-<plat>-<arch>[.exe]      (entry dist/cli.js, la CLI `gavriel`)
//
// Por qué bun: compila cruzado desde UN runner (--target=bun-<os>-<arch>), sin
// copiar el binario de Node ni inyectar blobs; arregla el bug de release donde el
// job darwin-x64 (runner arm64) etiquetaba su binario según la arch del proceso.
//
// Seguridad (no negociable):
//  - --no-compile-autoload-dotenv: bun carga por defecto el .env del CWD en los
//    ejecutables. Eso rompería la protección de config.ts (un repo ajeno podría
//    plantar GAVRIEL_API_BASE y redirigir credenciales).
//  - --no-compile-autoload-bunfig: idem para bunfig.toml (preload de scripts).
//
// Uso:
//   bun run build && bun scripts/build-bin.mjs                 # target del host
//   bun scripts/build-bin.mjs --targets=linux-x64,windows-x64  # cruzado
//   bun scripts/build-bin.mjs --targets=all

import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
process.chdir(root);
mkdirSync("bin", { recursive: true });

const VERSION = JSON.parse(readFileSync("package.json", "utf8")).version;
const ALL = ["linux-x64", "linux-arm64", "darwin-x64", "darwin-arm64", "windows-x64", "windows-arm64"];
const OS_NAME = { linux: "linux", darwin: "darwin", windows: "win32" }; // nombre de asset compatible con releases previas

function hostTarget() {
  const os = process.platform === "win32" ? "windows" : process.platform;
  return `${os}-${process.arch}`;
}

function parseTargets() {
  const arg = process.argv.find((a) => a.startsWith("--targets="))?.split("=")[1];
  if (!arg) return [hostTarget()];
  if (arg === "all") return ALL;
  const list = arg.split(",").map((s) => s.trim()).filter(Boolean);
  const bad = list.filter((t) => !ALL.includes(t));
  if (bad.length) throw new Error(`targets desconocidos: ${bad.join(", ")} (válidos: ${ALL.join(", ")})`);
  return list;
}

function compile(entry, outName, target) {
  const [os, arch] = target.split("-");
  const ext = os === "windows" ? ".exe" : "";
  const out = `bin/${outName}-${OS_NAME[os]}-${arch}${ext}`;
  // bun ejecuta su propio CLI: process.execPath es bun cuando el script corre con `bun`.
  const bun = process.versions.bun ? process.execPath : "bun";
  execFileSync(bun, [
    "build", entry,
    "--compile",
    `--target=bun-${target}`,
    "--minify",
    "--bytecode", // arranque ~2,5x más rápido
    "--trim", // saca la CLI de bun del ejecutable (~40 % menos)
    "--sourcemap=none",
    "--no-compile-autoload-dotenv",
    "--no-compile-autoload-bunfig",
    `--define=__GAVRIEL_VERSION__=${JSON.stringify(VERSION)}`,
    "--define=__GAVRIEL_BINARY__=true",
    `--outfile=${out}`,
  ], { stdio: "inherit" });
  const mb = (statSync(out).size / 1024 / 1024).toFixed(1);
  console.log(`Built ${out} (${outName} v${VERSION}, ${mb} MB)`);
  return out;
}

for (const target of parseTargets()) {
  compile("dist/index.js", "gavriel-mcp", target);
  compile("dist/cli.js", "gavriel", target);
}
