import * as cmd from "./commands.js";
import { ask, confirm, InputError } from "./io.js";
import { loadStore } from "../profiles.js";
import { runningAsBinary } from "./paths.js";
import { select } from "./select.js";
import { knownUpdate, offerUpdate, relaunch, update } from "./update.js";
import * as ui from "./ui.js";

// ── Menú principal ─────────────────────────────────────────────────────────
type Ctx = cmd.Ctx;
const ctxOf = (values: Ctx["values"] = {}, args: string[] = []): Ctx => ({ values, args });

function profileNames(): string[] {
  return Object.keys(loadStore().profiles);
}

async function pickProfile(title = "¿Qué cuenta?"): Promise<string | undefined> {
  const store = loadStore();
  const names = Object.keys(store.profiles);
  if (names.length === 0) {
    console.log(ui.line("info", "No hay cuentas guardadas. Iniciá sesión primero.", process.stdout));
    return undefined;
  }
  const items = names.map((n) => ({ label: n, hint: `${store.profiles[n].email}${store.active === n ? "  (activa)" : ""}`, value: n }));
  return select(title, items, { initial: Math.max(0, names.indexOf(store.active ?? "")) });
}

async function pause(): Promise<void> {
  await ask(ui.prompt("Enter para volver al menú"));
}

/** Ejecuta una acción mostrando sus errores sin salir del menú (Ctrl-C sí sale). */
async function run(action: () => Promise<void>): Promise<void> {
  try {
    await action();
  } catch (e) {
    if (e instanceof InputError && e.exitCode === 130) throw e;
    if (!(e instanceof cmd.SilentError)) console.error(ui.line("fail", `Error: ${(e as Error).message}`));
  }
  console.log("");
  await pause();
}

function header(): void {
  const store = loadStore();
  const p = ui.painter(process.stderr);
  const active = store.active && Object.hasOwn(store.profiles, store.active) ? store.profiles[store.active] : undefined;
  const line = active
    ? `${p.paint("muted", "Cuenta activa")} ${p.paint("brand", store.active ?? "", { bold: true })} ${p.paint("muted", `<${active.email}>`)}${active.role ? p.paint("faint", `  rol ${active.role}`) : ""}`
    : p.paint("warn", "Sin cuenta activa — elegí «Iniciar sesión»");
  console.error(`${line}   ${p.paint("faint", `${profileNames().length} cuenta(s)`)}\n`);
}

async function screen(opts: { animate?: boolean } = {}): Promise<void> {
  await ui.banner({ stream: process.stderr, clear: true, animate: opts.animate ?? false });
  header();
}

async function accountsMenu(): Promise<void> {
  for (;;) {
    await screen();
    const choice = await select("Cuentas", [
      { label: "Ver cuentas", hint: "lista de perfiles guardados", value: "list" },
      { label: "Cambiar cuenta activa", value: "use" },
      { label: "Renombrar", value: "rename" },
      { label: "Cerrar sesión", hint: "borra el dispositivo confiable", value: "logout" },
      { label: "Eliminar cuenta", hint: "borra perfil, password y semilla", value: "remove" },
      { label: "Volver", value: "back" },
    ] as const);
    if (!choice || choice === "back") return;
    if (choice === "list") { await screen(); await run(() => cmd.profile(ctxOf({}, ["list"]))); continue; }
    const name = await pickProfile();
    if (!name) { await pause(); continue; }
    await screen();
    if (choice === "use") await run(() => cmd.profile(ctxOf({}, ["use", name])));
    else if (choice === "logout") await run(() => cmd.logout(ctxOf({ profile: name })));
    else if (choice === "rename") {
      await run(async () => cmd.profile(ctxOf({}, ["rename", name, await ask(ui.prompt("Nuevo nombre"))])));
    } else if (choice === "remove") {
      await run(async () => {
        if (!(await confirm(`¿Eliminar "${name}" junto con su password y semilla?`))) throw new Error("Cancelado");
        await cmd.profile(ctxOf({ purge: true }, ["remove", name]));
      });
    }
  }
}

async function totpMenu(): Promise<void> {
  await screen();
  const name = await pickProfile("¿Para qué cuenta?");
  if (!name) { await pause(); return; }
  for (;;) {
    await screen();
    const choice = await select(`Código TOTP · ${name}`, [
      { label: "Ver código en vivo", hint: "cuenta regresiva de 30 s", value: "code" },
      { label: "Guardar semilla", hint: "renovación automática del dispositivo", value: "set" },
      { label: "Borrar semilla", value: "clear" },
      { label: "Volver", value: "back" },
    ] as const);
    if (!choice || choice === "back") return;
    await screen();
    await run(() => cmd.totpCmd(ctxOf({ profile: name }, [choice])));
  }
}

async function queriesMenu(): Promise<void> {
  for (;;) {
    await screen();
    const choice = await select("Consultas", [
      { label: "Tickets", hint: "con filtro de estado", value: "tickets" },
      { label: "Eventos pendientes", hint: "cuentas con eventos sin atender", value: "events" },
      { label: "Buscar cuenta", hint: "por nombre o número", value: "accounts" },
      { label: "Volver", value: "back" },
    ] as const);
    if (!choice || choice === "back") return;
    if (!profileNames().length) { console.log(ui.line("info", "Primero iniciá sesión.", process.stdout)); await pause(); return; }
    if (choice === "tickets") {
      const status = await select("Estado", [
        { label: "Todos", value: "" }, { label: "Abiertos", value: "open" }, { label: "En progreso", value: "in_progress" },
        { label: "Pendiente cliente", value: "pending_customer" }, { label: "Cerrados", value: "closed" },
      ] as const);
      if (status === undefined) continue;
      await screen();
      await run(() => cmd.tickets(ctxOf({ ...(status && { status }), limit: "20" })));
    } else if (choice === "events") { await screen(); await run(() => cmd.events(ctxOf({}, ["pending"]))); }
    else { await screen(); await run(async () => cmd.accounts(ctxOf({ limit: "20" }, ["search", await ask(ui.prompt("Buscar"))]))); }
  }
}

async function installMenu(): Promise<void> {
  if (!profileNames().length) { console.log(ui.line("info", "Primero iniciá sesión.", process.stdout)); return pause(); }
  await screen();
  const client = await select("¿Dónde instalar el MCP?", [
    { label: "Claude Desktop", hint: "edita claude_desktop_config.json (con backup)", value: "desktop" },
    { label: "Codex", hint: "edita ~/.codex/config.toml (con backup)", value: "codex" },
    { label: "OpenCode", hint: "edita ~/.config/opencode/opencode.json (con backup)", value: "opencode" },
    { label: "Claude Code", hint: "imprime el comando `claude mcp add`", value: "code" },
    { label: "Todos los anteriores con archivo", hint: "Claude Desktop + Codex + OpenCode", value: "all" },
  ] as const);
  if (!client) return;
  const mode = client !== "code"
    ? await select("¿Qué hacer?", [
        { label: "Vista previa", hint: "no escribe nada", value: "dry" },
        { label: "Instalar", hint: "pide confirmación", value: "install" },
        { label: "Instalar y reemplazar si existe", value: "force" },
      ] as const)
    : "install";
  if (!mode) return;
  await screen();
  await run(() => cmd.mcp(ctxOf({ client, ...(mode === "dry" && { "dry-run": true }), ...(mode === "force" && { force: true }) }, ["install"])));
}

/** Menú interactivo (TUI inline). Requiere stdin y stderr en una terminal. */
export async function runMenu(help: () => string, version: string): Promise<void> {
  if (!process.stdin.isTTY || !process.stderr.isTTY) throw new Error("El menú requiere una terminal interactiva (usá los subcomandos o --help).");
  if (await offerUpdate(version)) relaunch();
  let last = 0;
  let first = true;
  for (;;) {
    await screen({ animate: first });
    first = false;
    const pending = knownUpdate(version);
    const items = [
      { label: "Iniciar sesión / agregar cuenta", hint: "email + password, 2FA si hace falta", value: "login" },
      { label: "Renovar dispositivo confiable", hint: "vuelve a confiar este equipo (código o semilla)", value: "renew" },
      { label: "Cuentas", hint: "ver, cambiar, renombrar, eliminar", value: "accounts" },
      { label: "Código TOTP", hint: "ver código, guardar semilla", value: "totp" },
      { label: "Diagnóstico", hint: "almacén, perfil, API y sesión", value: "doctor" },
      { label: "Consultas", hint: "tickets, eventos pendientes, cuentas", value: "queries" },
      { label: "Instalar el MCP", hint: "Claude Desktop, Codex, OpenCode, Claude Code", value: "install" },
      ...(runningAsBinary() ? [{ label: "Instalar gavriel en este equipo", hint: "comando `gavriel` en el PATH", value: "selfinstall" as const }] : []),
      { label: pending ? `Actualizar a ${pending}` : "Buscar actualizaciones", hint: `versión instalada: ${version}`, value: "update" },
      { label: "Ayuda", value: "help" },
      { label: "Salir", value: "exit" },
    ] as const;
    const choice = await select("¿Qué querés hacer?", items, { initial: last, footer: "↑↓ mover · Enter elegir · 1-9 atajo · Esc/q salir" });
    if (!choice || choice === "exit") break;
    last = items.findIndex((i) => i.value === choice);
    await screen();
    switch (choice) {
      case "login": await run(() => cmd.login(ctxOf())); break;
      case "renew": {
        const name = await pickProfile("¿Qué cuenta renovar?");
        if (name) await run(() => cmd.renew(ctxOf({ profile: name })));
        else await pause();
        break;
      }
      case "accounts": await accountsMenu(); break;
      case "totp": await totpMenu(); break;
      case "doctor": {
        const online = await confirm("¿Probar también un login real?");
        await run(() => cmd.doctor(ctxOf({ ...(online && { online: true }) })));
        break;
      }
      case "queries": await queriesMenu(); break;
      case "install": await installMenu(); break;
      case "selfinstall": await run(() => cmd.installCmd(ctxOf())); break;
      case "update": {
        let updated = false;
        await run(async () => { updated = await update(version); });
        if (updated) relaunch();
        break;
      }
      case "help": console.log(help()); console.log(""); await pause(); break;
    }
  }
  ui.clearScreen(process.stderr);
  console.error(ui.line("ok", "Hasta luego.", process.stderr));
}
