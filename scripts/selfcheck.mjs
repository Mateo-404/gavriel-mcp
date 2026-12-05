// Self-check unitario (sin red): force el path `applied_response_unparseable`
// de requireConfirm, verifica la cola de escrituras, buildQueryString, la
// whitelist de `get`, el orden de resolución de secretos y los
// reintentos/backoff de gavrielClient (401, 429, 5xx, errores de red).
// Uso: npm run selfcheck   (requiere build previo)
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { setLogDir, redact, flushLogs } from "../dist/auditLog.js";
import { requireConfirm, runBatch, destructiveGuard, isDestructive, seg } from "../dist/tools/writeHelpers.js";
import { buildQueryString, GavrielClient, retryDelayMs } from "../dist/gavrielClient.js";
import { isAllowed, normalizePath, sanitizeQuery, READ_PREFIXES } from "../dist/tools/rawGet.js";
import { hasRole, registerTool, withDefaultAnnotations } from "../dist/tools/roles.js";
import { ok, okTruncated, totalOf, selectFields, buildBody } from "../dist/tools/shared.js";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));

const logDir = mkdtempSync(join(tmpdir(), "gavriel-selfcheck-"));
setLogDir(logDir);

const mockClient = {
  email: "test@example.com",
  async get(_path) {
    return { status: 200, data: { verified: true } };
  },
};

let passed = 0;
const t = (label, fn) => {
  try { fn(); passed++; console.log(`  PASS ${label}`); }
  catch (e) { console.log(`  FAIL ${label}: ${e.message}`); process.exitCode = 1; }
};
// El keyring falso (secret-tool) es POSIX; en Windows el backend real es DPAPI y no se puede simular acá.
const tKeyring = (label, fn) => (process.platform === "win32" ? console.log(`  SKIP ${label} (win32)`) : t(label, fn));
const tAsync = async (label, fn) => {
  try { await fn(); passed++; console.log(`  PASS ${label}`); }
  catch (e) { console.log(`  FAIL ${label}: ${e.message}`); process.exitCode = 1; }
};

const PREVIEW_EXEC = { tool: "x", method: "PATCH", path: "/tickets/1", params: { a: 1 } };

t("buildQueryString: salta undefined/null/''", () => {
  assert.equal(buildQueryString({ a: "1", b: undefined, c: null, d: "" }), "?a=1");
});
t("buildQueryString: serializa arrays", () => {
  assert.equal(buildQueryString({ s: ["x", "y"] }), "?s=x&s=y");
});
t("buildQueryString: vacío sin params", () => {
  assert.equal(buildQueryString({}), "");
});

t("whitelist de `get`: cada prefijo declarado se permite a sí mismo", () => {
  for (const p of READ_PREFIXES) {
    assert.ok(isAllowed(p), `${p} debería estar permitido`);
  }
});
t("whitelist de `get`: subpaths de un prefijo permitido pasan", () => {
  assert.ok(isAllowed("/tickets/clxyz"));
  assert.ok(isAllowed("/accounts/123/notes"));
});
t("whitelist de `get`: prefijo no declarado se rechaza", () => {
  assert.equal(isAllowed("/billing"), false);
  assert.equal(isAllowed("/admin/users"), false);
});
t("whitelist de `get`: match parcial de nombre no cuenta como prefijo", () => {
  // "/ticketsfoo" no es "/tickets" ni "/tickets/..." — el check exige
  // separador de path, no solo startsWith en crudo.
  assert.equal(isAllowed("/ticketsfoo"), false);
  assert.equal(isAllowed("/accountsxyz/1"), false);
});
t("whitelist de `get`: path sin barra inicial se rechaza", () => {
  assert.equal(isAllowed("tickets"), false);
});

// --- roles: GAVRIEL_MCP_ROLE (readonly/full) ---
function fakeServer() {
  const names = [];
  return { names, registerTool: (name) => { names.push(name); } };
}

t("roles: full registra las tools de escritura", () => {
  const s = fakeServer();
  registerTool(s, "full", "full", "create_ticket", {}, () => {});
  assert.deepEqual(s.names, ["create_ticket"]);
});

t("roles: readonly NO registra las tools de escritura", () => {
  const s = fakeServer();
  registerTool(s, "readonly", "full", "create_ticket", {}, () => {});
  assert.deepEqual(s.names, []);
});

t("roles: hasRole respeta el ranking (readonly < full)", () => {
  assert.equal(hasRole("full", "full"), true);
  assert.equal(hasRole("full", "readonly"), true);
  assert.equal(hasRole("readonly", "readonly"), true);
  assert.equal(hasRole("readonly", "full"), false);
});

// --- roles e2e: buildServer(listTools) via transport in-memory ---
const WRITE_TOOLS = [
  "create_intervention", "create_bulk_interventions", "close_intervention",
  "set_intervention_observation", "create_ticket", "update_ticket",
  "close_ticket", "add_ticket_activity", "mark_events_processed",
  "update_account", "add_account_note", "update_account_note",
  "delete_account_note", "send_conversation_message", "conversation_claim",
  "conversation_release", "conversation_set_status", "conversation_mark_read",
  "mark_activity_read", "mark_activity_unread", "update_activity",
  "add_account_contact", "update_account_contact", "schedule_service",
  "update_service", "add_technician_non_working_days",
  "add_company_non_working_day",
  "create_event_type", "update_event_type", "delete_event_type",
  "create_event_code", "update_event_code", "delete_event_code",
  "bulk_create_event_codes",
  "create_device_brand", "update_device_brand", "delete_device_brand",
  "create_device_model", "update_device_model", "delete_device_model",
  "create_device", "update_device", "delete_device",
];

const tListTools = async (server) => {
  const { InMemoryTransport } = await import("@modelcontextprotocol/server");
  const { Client } = await import("@modelcontextprotocol/client");
  const [c2s, s2c] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "selfcheck", version: "0.0.0" });
  await server.connect(c2s);
  await client.connect(s2c);
  const tools = await client.listTools();
  await client.close();
  return tools.tools.map((x) => x.name);
};

tAsync("roles e2e: full lista TODAS las tools (lectura + escritura)", async () => {
  const { buildServer } = await import("../dist/server.js");
  const names = await tListTools(buildServer(mockClient, "full"));
  for (const w of WRITE_TOOLS) assert.ok(names.includes(w), `full debería incluir ${w}`);
});

tAsync("roles e2e: readonly lista SOLO lectura (sin las 27 de escritura)", async () => {
  const { buildServer } = await import("../dist/server.js");
  const names = await tListTools(buildServer(mockClient, "readonly"));
  for (const w of WRITE_TOOLS) assert.ok(!names.includes(w), `readonly no debería incluir ${w}`);
  for (const r of ["list_tickets", "get_ticket", "list_events", "get_account", "list_accounts", "get", "audit_logs", "health"]) {
    assert.ok(names.includes(r), `readonly debería incluir ${r}`);
  }
});

tAsync("roles e2e: lite incluye lectura + core writes (create_ticket, update_ticket)", async () => {
  const { buildServer } = await import("../dist/server.js");
  const names = await tListTools(buildServer(mockClient, "lite"));
  for (const r of ["list_tickets", "get_ticket", "get_account", "list_accounts"]) {
    assert.ok(names.includes(r), `lite debería incluir ${r}`);
  }
  assert.ok(names.includes("create_ticket"), "lite debería incluir create_ticket");
  assert.ok(names.includes("update_ticket"), "lite debería incluir update_ticket");
  // Admin/catalog tools should NOT be in lite
  for (const w of ["create_device_brand", "delete_event_type", "bulk_create_event_codes"]) {
    assert.ok(!names.includes(w), `lite NO debería incluir ${w}`);
  }
});

// --- gavrielClient: reintentos, backoff y errores de red en request() ---
// Corre ANTES del test de la cola de escrituras (más abajo), que reemplaza
// GavrielClient.prototype.request por un stub permanente para el resto del
// proceso — estos checks necesitan la implementación real.
// login() se stubea (sin red) porque lo que se testea acá es la lógica de
// reintento de request(), no el flujo de login en sí.
let loginCallCount = 0;
GavrielClient.prototype.login = async function () {
  loginCallCount++;
  this.jwt.token = `stub-token-${loginCallCount}`;
  this.jwt.expiresAt = Date.now() + 3600_000;
};

function makeFetchStub(responses) {
  const calls = [];
  const queue = [...responses];
  const stub = async (_url, opts) => {
    calls.push({ headers: opts?.headers ?? {} });
    const next = queue.shift();
    if (!next) throw new Error("makeFetchStub: se pidieron más fetch() de los encolados");
    if (next.networkError) throw next.networkError;
    return new Response(next.body ?? "", { status: next.status, headers: next.headers ?? {} });
  };
  stub.calls = calls;
  return stub;
}

function newClient() {
  return new GavrielClient({
    GAVRIEL_API_BASE: "http://localhost:1/api",
    GAVRIEL_EMAIL: "x@x",
    GAVRIEL_PASSWORD: "x",
  });
}

async function withFetchStub(responses, run) {
  const stub = makeFetchStub(responses);
  const original = global.fetch;
  global.fetch = stub;
  try {
    return await run(stub);
  } finally {
    global.fetch = original;
  }
}

const JSON_HEADERS = { "content-type": "application/json" };

await tAsync("gavrielClient: 401 limpia el token, reloguea y reintenta una vez", async () => {
  const client = newClient();
  await withFetchStub(
    [
      { status: 401 },
      { status: 200, body: JSON.stringify({ ok: true }), headers: JSON_HEADERS },
    ],
    async (stub) => {
      const res = await client.get("/tickets");
      assert.equal(stub.calls.length, 2);
      assert.deepEqual(res.data, { ok: true });
      // Los dos intentos deben ir con tokens distintos: el 401 fuerza un re-login.
      assert.notEqual(stub.calls[0].headers.Authorization, stub.calls[1].headers.Authorization);
    },
  );
});

await tAsync("gavrielClient: 401 persistente no reintenta en bucle (máx 1 reintento)", async () => {
  const client = newClient();
  await withFetchStub([{ status: 401 }, { status: 401 }], async (stub) => {
    const res = await client.get("/tickets");
    assert.equal(stub.calls.length, 2, "debe frenar tras el segundo 401, no seguir reintentando");
    assert.equal(res.status, 401);
  });
});

await tAsync("gavrielClient: 401 con login recién hecho no reloguea (anti-tormenta)", async () => {
  const client = newClient();
  client.lastLoginAt = Date.now() - 1_000; // login hace 1s (< guard de 15s)
  await withFetchStub([{ status: 401 }], async (stub) => {
    await assert.rejects(
      () => client.get("/tickets"),
      /No reintento el login/,
      "debe lanzar en vez de martillar /auth/login",
    );
    assert.equal(stub.calls.length, 1, "un solo intento HTTP, cero re-logins");
  });
});

await tAsync("gavrielClient: 429 respeta retry-after y reintenta hasta tener éxito", async () => {
  const client = newClient();
  await withFetchStub(
    [
      { status: 429, headers: { "retry-after": "0.001" } },
      { status: 200, body: JSON.stringify({ ok: true }), headers: JSON_HEADERS },
    ],
    async (stub) => {
      const res = await client.get("/tickets");
      assert.equal(stub.calls.length, 2);
      assert.deepEqual(res.data, { ok: true });
    },
  );
});

await tAsync("gavrielClient: 5xx agota los reintentos (2) y devuelve la última respuesta sin lanzar", async () => {
  const client = newClient();
  await withFetchStub(
    [
      { status: 500, headers: { "retry-after": "0.001" } },
      { status: 502, headers: { "retry-after": "0.001" } },
      { status: 503, headers: { "retry-after": "0.001", ...JSON_HEADERS }, body: JSON.stringify({ error: "still down" }) },
    ],
    async (stub) => {
      const res = await client.get("/tickets");
      assert.equal(stub.calls.length, 3, "3 intentos: el original + 2 reintentos, después se rinde");
      assert.equal(res.status, 503);
      assert.deepEqual(res.data, { error: "still down" });
    },
  );
});

await tAsync("gavrielClient: 404 no reintenta", async () => {
  const client = newClient();
  await withFetchStub(
    [{ status: 404, body: JSON.stringify({ message: "not found" }), headers: JSON_HEADERS }],
    async (stub) => {
      const res = await client.get("/tickets/no-existe");
      assert.equal(stub.calls.length, 1);
      assert.equal(res.status, 404);
    },
  );
});

await tAsync("gavrielClient: error de red se envuelve en un mensaje en español (no cuelga, no se re-tipa)", async () => {
  const client = newClient();
  await withFetchStub([{ networkError: new Error("ECONNREFUSED") }], async () => {
    await assert.rejects(() => client.get("/tickets"), /Error de red hacia GET \/tickets: ECONNREFUSED/);
  });
});

await tAsync("gavrielClient: cache opt-in, dedupe concurrente e invalidación por escritura", async () => {
  const client = newClient();
  const ok200 = () => ({ status: 200, body: JSON.stringify({ n: 1 }), headers: JSON_HEADERS });
  await withFetchStub([ok200(), ok200(), ok200(), ok200()], async (stub) => {
    // dedupe: dos GET idénticos concurrentes (params en distinto orden) = 1 fetch
    await Promise.all([client.get("/roles", { a: 1, b: 2 }), client.get("/roles", { b: 2, a: 1 })]);
    assert.equal(stub.calls.length, 1, "dedupe");
    // sin ttl no hay cache
    await client.get("/roles");
    assert.equal(stub.calls.length, 2);
    // con ttl: 2do GET es hit
    await client.get("/roles/x", undefined, { ttl: 60_000 });
    await client.get("/roles/x", undefined, { ttl: 60_000 });
    assert.equal(stub.calls.length, 3, "cache hit");
    // escritura exitosa con prefijo compartido invalida
    stub.calls.length = 0;
    await client.patch("/roles/x", {}).catch(() => {});
  });
  await withFetchStub([ok200(), ok200()], async (stub) => {
    await client.get("/companies", undefined, { ttl: 60_000 });
    await client.get("/companies", undefined, { ttl: 60_000 });
    assert.equal(stub.calls.length, 1);
    client.invalidate("/companies/5");
    await client.get("/companies", undefined, { ttl: 60_000 });
    assert.equal(stub.calls.length, 2, "invalidado tras escritura");
  });
});

await tAsync("gavrielClient: retryDelayMs (Retry-After segundos/fecha, jitter, tope)", () => {
  assert.equal(retryDelayMs(0, "2"), 2000);
  const now = Date.parse("2030-01-01T00:00:00Z");
  assert.equal(retryDelayMs(0, "Tue, 01 Jan 2030 00:00:03 GMT", 0.5, now), 3000);
  assert.equal(retryDelayMs(1, null, 0), 500, "1000 * 0.5");
  assert.equal(retryDelayMs(1, null, 1), 1500, "1000 * 1.5");
  assert.equal(retryDelayMs(0, "999"), 8000, "tope MAX_BACKOFF_MS");
});

await tAsync("gavrielClient: GET reintenta una vez ante ECONNRESET", async () => {
  const client = newClient();
  const err = Object.assign(new Error("reset"), { code: "ECONNRESET" });
  await withFetchStub(
    [{ networkError: err }, { status: 200, body: "{}", headers: JSON_HEADERS }],
    async (stub) => {
      const res = await client.get("/tickets");
      assert.equal(res.status, 200);
      assert.equal(stub.calls.length, 2);
    },
  );
});

await tAsync("gavrielClient: x-new-token rota el token usado en el siguiente request", async () => {
  const client = newClient();
  await withFetchStub(
    [
      { status: 200, body: JSON.stringify({ a: 1 }), headers: { ...JSON_HEADERS, "x-new-token": "rotated-token" } },
      { status: 200, body: JSON.stringify({ b: 2 }), headers: JSON_HEADERS },
    ],
    async (stub) => {
      await client.get("/one");
      await client.get("/two");
      assert.equal(stub.calls[1].headers.Authorization, "Bearer rotated-token");
    },
  );
});

await tAsync("preview: sin confirm no ejecuta", async () => {
  const r = await requireConfirm(false, PREVIEW_EXEC, mockClient, async () => { throw new Error("no debería ejecutar"); });
  assert.equal(r.preview, true);
});

await tAsync("2xx con body no parseable => applied_response_unparseable + re-lectura", async () => {
  const r = await requireConfirm(
    true,
    { tool: "update_ticket", method: "PATCH", path: "/tickets/clxyz", params: { status: "open" } },
    mockClient,
    async () => ({ status: 200, data: '{"id":"clxyz","status":"ope' }), // truncado a propósito
  );
  assert.equal(r.writeStatus, "applied_response_unparseable");
  assert.equal(r.httpStatus, 200);
  assert.equal(r.verifiedState.reRead.path, "/tickets/clxyz");
  assert.deepEqual(r.verifiedState.reRead.data, { verified: true });
  await flushLogs();
  const log = readFileSync(join(logDir, "writes.log"), "utf8");
  assert.ok(log.includes('"rawBody":"{\\"id\\":\\"clxyz\\",\\"status\\":\\"ope'),
    "el body crudo debe quedar en writes.log");
});

await tAsync("PATCH con path de acción => re-lectura al recurso padre", async () => {
  const r = await requireConfirm(
    true,
    { tool: "mark_activity_read", method: "PATCH", path: "/activities/clabc/mark-as-read", params: { readAt: "x" } },
    mockClient,
    async () => ({ status: 200, data: "corrupt{" }),
  );
  assert.equal(r.verifiedState.reRead.path, "/activities/clabc");
});

await tAsync("POST con respuesta corrupta => verifiedState null (no hay id para releer)", async () => {
  const r = await requireConfirm(
    true,
    { tool: "create_ticket", method: "POST", path: "/tickets", params: { title: "x" } },
    mockClient,
    async () => ({ status: 201, data: "corrupt{" }),
  );
  assert.equal(r.writeStatus, "applied_response_unparseable");
  assert.equal(r.verifiedState, null);
});

await tAsync("4xx real => error genuino, no se disfraza ni relee", async () => {
  const r = await requireConfirm(
    true,
    PREVIEW_EXEC,
    mockClient,
    async () => ({ status: 409, data: { message: "conflict" } }),
  );
  assert.equal(r.ok, false);
  assert.equal(r.status, 409);
});

await tAsync("runBatch: fallos por ítem no cortan el lote y el resumen cuenta bien", async () => {
  const report = await runBatch([
    { id: "a", run: async () => ({ status: 200 }) },
    { id: "b", run: async () => ({ status: 409 }) },
    { id: "c", run: async () => { throw new Error("red"); } },
    { id: "d", run: async () => ({ status: 201 }) },
  ]);
  assert.deepEqual(report.summary, { total: 4, ok: 2, failed: 2 });
  assert.equal(report.results[0].ok, true);
  assert.equal(report.results[1].status, 409);
  assert.match(report.results[2].error, /red/);
});

function stubCountingRequest() {
  let inFlight = 0;
  const state = { maxInFlight: 0 };
  GavrielClient.prototype.request = async function () {
    inFlight++;
    state.maxInFlight = Math.max(state.maxInFlight, inFlight);
    await new Promise((r) => setTimeout(r, 30));
    inFlight--;
    return { status: 200, data: {} };
  };
  return state;
}

await tAsync("escrituras: PATCH a account-contacts en paralelo se serializan (unique constraint en order)", async () => {
  const state = stubCountingRequest();
  const client = new GavrielClient({
    GAVRIEL_API_BASE: "http://localhost:1/api",
    GAVRIEL_EMAIL: "x@x",
    GAVRIEL_PASSWORD: "x",
  });
  await Promise.all([1, 2, 3, 4, 5].map((i) => client.patch(`/account-contacts/id${i}`, { order: i * 10 })));
  assert.ok(state.maxInFlight <= 1, `maxInFlight=${state.maxInFlight}`);
});

await tAsync("escrituras: recursos sin constraint corren hasta WRITE_CONCURRENCY en paralelo", async () => {
  const state = stubCountingRequest();
  const client = new GavrielClient({
    GAVRIEL_API_BASE: "http://localhost:1/api",
    GAVRIEL_EMAIL: "x@x",
    GAVRIEL_PASSWORD: "x",
    GAVRIEL_MCP_WRITE_CONCURRENCY: 3,
  });
  await Promise.all([1, 2, 3].map(() => client.patch("/events/ev1", { status: "processed" })));
  await Promise.all([1, 2, 3, 4, 5].map((i) => client.patch(`/events/ev${i}`, { status: "processed" })));
  // primera tanda llena el semáforo (3); la segunda tiene 5 pedidos pero tope 3
  assert.ok(state.maxInFlight === 3, `maxInFlight=${state.maxInFlight}, esperado exactamente 3`);
});

// --- secrets.ts: orden de resolución keyring > env > archivo legacy ---
// Corre cada escenario en un proceso hijo (scripts/fixtures/secrets-probe.mjs
// + scripts/fixtures/fake-secret-tool/) porque hasSecretTool() cachea el
// resultado de detectar `secret-tool` a nivel de módulo: dentro de un mismo
// proceso no se puede alternar la disponibilidad del keyring entre checks.
const FAKE_BIN = join(SCRIPT_DIR, "fixtures", "fake-secret-tool");
const PROBE = join(SCRIPT_DIR, "fixtures", "secrets-probe.mjs");
const secretsTmp = mkdtempSync(join(tmpdir(), "gavriel-selfcheck-secrets-"));

function makeHome(files = {}) {
  const home = mkdtempSync(join(secretsTmp, "home-"));
  for (const [relPath, content] of Object.entries(files)) {
    const full = join(home, relPath);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content, "utf8");
  }
  return home;
}

function runProbe(mode, email, { home, keyringAvailable, keyringState, extraEnv = {} }) {
  const env = { ...process.env };
  for (const k of Object.keys(env)) { if (k.startsWith("GAVRIEL_")) delete env[k]; }
  env.PATH = `${FAKE_BIN}:${process.env.PATH}`;
  env.HOME = home;
  env.USERPROFILE = home;
  env.GAVRIEL_ALLOW_PLAINTEXT = "1"; // los casos legacy requieren opt-in
  env.FAKE_SECRET_TOOL_AVAILABLE = keyringAvailable ? "1" : "0";
  env.FAKE_KEYRING_STATE = keyringState;
  delete env.PROBE_TOKEN_VALUE;
  Object.assign(env, extraEnv);
  const args = process.versions.bun ? ["--no-env-file", PROBE, mode, email ?? ""] : [PROBE, mode, email ?? ""];
  const res = spawnSync(process.execPath, args, { env, encoding: "utf8", timeout: 5000 });
  if (res.status !== 0) {
    throw new Error(`probe (${mode}) status=${res.status} stderr=${res.stderr || res.error}`);
  }
  return JSON.parse(res.stdout).result;
}

const SECRETS_EMAIL = "test@example.com";

tKeyring("secrets: password usa el keyring si está disponible, aunque haya env y archivo legacy", () => {
  const home = makeHome({ ".secrets/gavriel-password": "legacy-pass" });
  const state = join(secretsTmp, "state-1.json");
  writeFileSync(state, JSON.stringify({ "gavriel-mcp:password": "keyring-pass" }));
  const result = runProbe("password", null, {
    home, keyringAvailable: true, keyringState: state,
    extraEnv: { GAVRIEL_PASSWORD: "env-pass" },
  });
  assert.equal(result, "keyring-pass");
});

tKeyring("secrets: sin keyring, password usa la env var antes que el archivo legacy", () => {
  const home = makeHome({ ".secrets/gavriel-password": "legacy-pass" });
  const state = join(secretsTmp, "state-2.json");
  const result = runProbe("password", null, {
    home, keyringAvailable: false, keyringState: state,
    extraEnv: { GAVRIEL_PASSWORD: "env-pass" },
  });
  assert.equal(result, "env-pass");
});

tKeyring("secrets: sin keyring ni env, password cae al archivo legacy", () => {
  const home = makeHome({ ".secrets/gavriel-password": "legacy-pass" });
  const state = join(secretsTmp, "state-3.json");
  const result = runProbe("password", null, { home, keyringAvailable: false, keyringState: state });
  assert.equal(result, "legacy-pass");
});

tKeyring("secrets: sin ninguna fuente, password resuelve null", () => {
  const home = makeHome({});
  const state = join(secretsTmp, "state-4.json");
  const result = runProbe("password", null, { home, keyringAvailable: false, keyringState: state });
  assert.equal(result, null);
});

tKeyring("secrets: trusted_device_token respeta el mismo orden (keyring > env > legacy)", () => {
  const home = makeHome({
    ".local/share/gavriel-mcp/trusted-device.json": JSON.stringify({ [SECRETS_EMAIL]: "legacy-token" }),
  });
  const state = join(secretsTmp, "state-5.json");
  writeFileSync(state, JSON.stringify({ "gavriel-mcp:trusted_device_token": "keyring-token" }));
  const result = runProbe("token", SECRETS_EMAIL, {
    home, keyringAvailable: true, keyringState: state,
    extraEnv: { GAVRIEL_TRUSTED_DEVICE_TOKEN: "env-token" },
  });
  assert.equal(result, "keyring-token");
});

tKeyring("secrets: token legacy normaliza el email (case/espacios) al leer", () => {
  const home = makeHome({
    ".local/share/gavriel-mcp/trusted-device.json": JSON.stringify({ [SECRETS_EMAIL]: "legacy-token" }),
  });
  const state = join(secretsTmp, "state-6.json");
  const result = runProbe("token", "  Test@Example.com  ", { home, keyringAvailable: false, keyringState: state });
  assert.equal(result, "legacy-token");
});

tKeyring("secrets: saveTrustedToken escribe al keyring cuando está disponible (no al legacy)", () => {
  const home = makeHome({});
  const state = join(secretsTmp, "state-7.json");
  runProbe("save-token", SECRETS_EMAIL, {
    home, keyringAvailable: true, keyringState: state,
    extraEnv: { PROBE_TOKEN_VALUE: "nuevo-token" },
  });
  const stored = JSON.parse(readFileSync(state, "utf8"));
  assert.equal(stored["gavriel-mcp:trusted_device_token:test@example.com"], "nuevo-token",
    "el token debe guardarse con clave email-scoped");
  assert.ok(!("gavriel-mcp:trusted_device_token" in stored),
    "no debe escribir la clave vieja sin email");
  const legacyPath = join(home, ".local/share/gavriel-mcp/trusted-device.json");
  assert.throws(() => readFileSync(legacyPath, "utf8"), "no debería haber tocado el archivo legacy");
});

tKeyring("secrets: saveTrustedToken cae al archivo legacy sin keyring, y clearTrustedToken lo borra", () => {
  const home = makeHome({});
  const state = join(secretsTmp, "state-8.json");
  runProbe("save-token", SECRETS_EMAIL, {
    home, keyringAvailable: false, keyringState: state,
    extraEnv: { PROBE_TOKEN_VALUE: "nuevo-token" },
  });
  const afterSave = runProbe("token", SECRETS_EMAIL, { home, keyringAvailable: false, keyringState: state });
  assert.equal(afterSave, "nuevo-token");
  runProbe("clear-token", SECRETS_EMAIL, { home, keyringAvailable: false, keyringState: state });
  const afterClear = runProbe("token", SECRETS_EMAIL, { home, keyringAvailable: false, keyringState: state });
  assert.equal(afterClear, null);
});

t("redact: claves sensibles anidadas se enmascaran", () => {
  const r = redact({ a: 1, password: "x", nested: { accessToken: "t", list: [{ twoFA_code: "1" }, { ok: 2 }] } });
  assert.deepEqual(r, { a: 1, password: "[REDACTED]", nested: { accessToken: "[REDACTED]", list: [{ twoFA_code: "[REDACTED]" }, { ok: 2 }] } });
});
t("rawGet: normalizePath rechaza traversal/encoding/query/fragment", () => {
  for (const p of ["/tickets/../auth", "/tickets/%2e%2e", "/tickets?x=1", "/tickets#a", "/tickets\\x"]) {
    assert.equal(normalizePath(p), null, p);
    assert.equal(isAllowed(p), false, p);
  }
  assert.equal(normalizePath("/tickets//1/"), "/tickets/1");
  assert.equal(normalizePath("tickets/1"), null);
});
t("rawGet: /auth ya no está abierto salvo /auth/me", () => {
  assert.equal(isAllowed("/auth/login"), false);
  assert.equal(isAllowed("/auth/me"), true);
});
t("rawGet: sanitizeQuery descarta claves sensibles y valores no primitivos", () => {
  assert.deepEqual(sanitizeQuery({ page: 1, access_token: "x", o: { a: 1 }, "a b": 1, s: ["x"] }), { page: 1, s: ["x"] });
});

t("shared: ok() agrega structuredContent (array -> {data})", () => {
  assert.deepEqual(ok({ a: 1 }).structuredContent, { a: 1 });
  assert.deepEqual(ok([1, 2]).structuredContent, { data: [1, 2] });
  assert.equal(ok("x").structuredContent, undefined);
  assert.equal(ok([1, 2]).content[0].text, "[1,2]");
});
t("shared: okTruncated corta en ítems y devuelve JSON válido", () => {
  const items = Array.from({ length: 50 }, (_, i) => ({ id: i, name: "x".repeat(20) }));
  const r = okTruncated(items, 500);
  const parsed = JSON.parse(r.content[0].text);
  assert.ok(parsed.data.length > 0 && parsed.data.length < 50);
  assert.match(parsed._truncado, /de 50 ítems/);
  assert.ok(r.content[0].text.length <= 500 + 0 || parsed.data.length === 1);
  JSON.parse(okTruncated({ big: "y".repeat(5000) }, 1000).content[0].text);
});

// --- hardening: ids, totales, envelope, roles lite, destructivas fail-closed ---
t("totalOf: meta.pagination.total > meta.total > total > data/array length", () => {
  assert.equal(totalOf({ data: [1], meta: { pagination: { total: 99 }, total: 5 }, total: 3 }), 99);
  assert.equal(totalOf({ data: [1], meta: { total: 5 }, total: 3 }), 5);
  assert.equal(totalOf({ data: [1, 2], total: 3 }), 3);
  assert.equal(totalOf({ data: [1, 2] }), 2);
  assert.equal(totalOf([1, 2, 3]), 3);
  assert.equal(totalOf(null), 0);
});
t("selectFields: envelope {data,meta} proyecta cada ítem y conserva meta", () => {
  const r = selectFields({ data: [{ id: 1, x: 2 }], meta: { pagination: { total: 1 } } }, ["id"]);
  assert.deepEqual(r, { data: [{ id: 1 }], meta: { pagination: { total: 1 } } });
  assert.deepEqual(selectFields({ id: 1, x: 2 }, ["x"]), { x: 2 });
});
t("buildBody: null explícito solo en campos nullable", () => {
  const a = { accountId: null, title: null };
  assert.deepEqual(buildBody(a, { optional: ["accountId", "title"], nullable: ["accountId"] }), { accountId: null });
});
t("seg: codifica separadores de path", () => {
  assert.equal(seg("1/../../users/x"), "1%2F..%2F..%2Fusers%2Fx");
});
t("destructivas: fail-closed (guard sin isDestructive lanza; force lo permite)", () => {
  const exec = { tool: "x", method: "POST", path: "/x", params: { eventIds: ["a", "b"] } };
  assert.throws(() => destructiveGuard("close_nada_raro", exec), /isDestructive/);
  assert.ok(destructiveGuard("close_nada_raro", exec, undefined, { force: true }));
  assert.ok(isDestructive("mark_events_processed") && isDestructive("create_bulk_interventions") && isDestructive("close_ticket"));
  assert.throws(() => withDefaultAnnotations("tool_rara", { annotations: { destructiveHint: true } }), /destructiveHint/);
  assert.equal(withDefaultAnnotations("delete_x", {}).annotations.destructiveHint, true);
});

tAsync("tools e2e: seg en paths, idSchema en escrituras, roles lite/readonly", async () => {
  const { buildServer } = await import("../dist/server.js");
  const { InMemoryTransport } = await import("@modelcontextprotocol/server");
  const { Client } = await import("@modelcontextprotocol/client");
  const paths = [];
  const rec = { email: "t@e.com", async get(p) { paths.push(p); return { status: 200, data: { id: "1" } }; } };
  const open = async (role) => {
    const [a, b] = InMemoryTransport.createLinkedPair();
    const c = new Client({ name: "sc", version: "0" });
    await buildServer(rec, role).connect(a);
    await c.connect(b);
    return c;
  };
  const evil = "1/../../users/x";
  const full = await open("full");
  await full.callTool({ name: "get_ticket", arguments: { id: evil } });
  assert.ok(paths.every((p) => !p.includes("/../")) && paths.some((p) => p.includes("1%2F..%2F..%2Fusers%2Fx")), paths.join(","));
  const bad = await full.callTool({ name: "update_ticket", arguments: { ticketId: evil, title: "x" } });
  assert.equal(bad.isError, true, "update_ticket debe rechazar ids con /");
  const many = await full.callTool({ name: "mark_events_processed", arguments: { eventIds: Array.from({ length: 51 }, (_, i) => String(i)) } });
  assert.equal(many.isError, true, "mark_events_processed máx 50");
  const full_names = (await full.listTools()).tools.map((x) => x.name);
  assert.ok(full_names.includes("update_account"));
  await full.close();
  const lite = (await (await open("lite")).listTools()).tools.map((x) => x.name);
  for (const n of ["create_ticket", "update_ticket", "close_ticket", "add_ticket_activity", "create_intervention", "close_intervention", "set_intervention_observation", "add_account_note", "conversation_claim", "conversation_release", "conversation_mark_read"])
    assert.ok(lite.includes(n), `lite debe incluir ${n}`);
  for (const n of ["update_account", "delete_account_note", "bulk_close_tickets", "create_bulk_interventions"])
    assert.ok(!lite.includes(n), `lite no debe incluir ${n}`);
  const ro = (await (await open("readonly")).listTools()).tools.map((x) => x.name);
  for (const w of WRITE_TOOLS) assert.ok(!ro.includes(w), `readonly no debe incluir ${w}`);
  assert.ok(lite.length > ro.length && full_names.length > lite.length);
});

await tAsync("devices: preview oculta cloudLiveViewVerification (no el resto)", async () => {
  const r = await requireConfirm(false, { tool: "update_device", method: "PATCH", path: "/accounts/1/devices/2", params: { chip2: null, cloudLiveViewVerification: "SECRET9", clearCloudLiveViewSecret: true } }, mockClient, async () => { throw new Error("no debería ejecutar"); });
  assert.equal(r.body.cloudLiveViewVerification, "[REDACTED]");
  assert.equal(r.body.chip2, null);
  assert.equal(r.body.clearCloudLiveViewSecret, true);
  assert.ok(!JSON.stringify(r).includes("SECRET9"));
});

t("devices: buildBody solo envía null en campos nullable (clear[])", () => {
  assert.deepEqual(buildBody({ chip2: null, imei: null, serialNumber: "S" }, { optional: ["chip2", "imei", "serialNumber"], nullable: ["chip2"] }), { chip2: null, serialNumber: "S" });
});

rmSync(secretsTmp, { recursive: true, force: true });
rmSync(logDir, { recursive: true, force: true });
console.log(`\n== selfcheck: ${passed} checks ==`);
