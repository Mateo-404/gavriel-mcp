// Fixture con el shape REAL de /events/accounts-with-pending-events (2026-12-06),
// anonimizado. Regresión del bug del poller/dashboard/triage que leía item.id
// (la cuenta viene anidada en item.account dentro de un envelope {data}).
import { test } from "node:test";
import assert from "node:assert/strict";
import { parsePendingAccounts, flattenPendingAccount, classifyAlert, safeText } from "../dist/notifications/pending.js";
import { summarize } from "../dist/notifications/poller.js";
import { accountOf, prefixesFor } from "../dist/realtime/socket.js";

const FIXTURE = {
  data: [
    {
      account: { id: "acc1", name: "CLIENTE\u0007 UNO", accountNumber: "3289" },
      events_by_code: {
        c1: {
          code: { id: "c1", code: "AT", name: "AC Trouble", eventsType: { id: "t1", name: "POW", title: "Falla de Alimentacion 220V.", priority: 4 } },
          last_event: { id: "ev1", createdAt: "2026-12-06T10:01:31.919Z", zoneCode: "0", currentStatus: "attending", zone: null },
          count: 1,
        },
        c2: {
          code: { id: "c2", code: "E130", name: "Burglary", eventsType: { name: "XYZ", title: "Robo" } },
          last_event: { id: "ev2", createdAt: "2026-12-06T10:05:00Z", zone: { code: "3", name: "OFICINA" } },
          count: 2,
        },
      },
      intervention: { currentStatus: "observation" },
    },
    { account: { id: "acc2", name: "DOS" }, events_by_code: {}, intervention: null },
    "basura",
  ],
};

test("parsePendingAccounts: lee el envelope y la cuenta anidada", () => {
  const evs = parsePendingAccounts(FIXTURE);
  assert.equal(evs.length, 2);
  assert.deepEqual(evs.map((e) => [e.id, e.accountId, e.code, e.type]), [["ev1", "acc1", "AT", "POW"], ["ev2", "acc1", "E130", "XYZ"]]);
  assert.equal(evs[0].accountName, "CLIENTE UNO", "control chars del backend se limpian");
  assert.equal(evs[1].zone, "3 - OFICINA");
  assert.equal(evs[0].intervention, "observation");
});

test("flattenPendingAccount expone id/name y pendingCount", () => {
  const a = flattenPendingAccount(FIXTURE.data[0]);
  assert.equal(a.id, "acc1");
  assert.equal(a.accountNumber, "3289");
  assert.equal(a.pendingCount, 3);
  assert.equal(flattenPendingAccount(FIXTURE.data[1]).pendingCount, 0);
});

test("classifyAlert: tipo de Gavriel, rango Contact ID, restauraciones no", () => {
  assert.equal(classifyAlert({ type: "POW", code: "AT" }), "POWER");
  assert.equal(classifyAlert({ type: "XYZ", code: "E130" }), "BURGLARY");
  assert.equal(classifyAlert({ code: "E121" }), "PANIC");
  assert.equal(classifyAlert({ code: "E101" }), "MED");
  assert.equal(classifyAlert({ code: "E302" }), null, "batería baja no es alarma");
  assert.equal(classifyAlert({ type: "BUR", code: "R130" }), null, "restauración nunca avisa");
  assert.equal(classifyAlert({ type: "OPEN", code: "OP" }), null);
});

test("summarize: datos acotados y alarma etiquetada", () => {
  const s = summarize(parsePendingAccounts(FIXTURE)[1]);
  assert.equal(s.alarma, "Robo / intrusión");
  assert.equal(s.account, "3289 CLIENTE UNO");
  assert.equal(safeText("x".repeat(500)).length, 80);
});

test("realtime: accountOf solo confía en cuentas no ambiguas", () => {
  assert.equal(accountOf({ accountId: "a1" }), "a1");
  assert.equal(accountOf({ event: { accountId: "a2" } }), "a2");
  assert.equal(accountOf({ accountId: "a1", account: { id: "a9" } }), null);
  assert.equal(accountOf({ accountId: "../x" }), null, "ids con caracteres raros no se usan en paths");
  assert.equal(accountOf(null), null);
});

test("realtime: cada aviso invalida los prefijos correctos", () => {
  assert.deepEqual(prefixesFor("account-update", { accountId: "a1" }), ["/accounts/a1"]);
  assert.deepEqual(prefixesFor("account-update", {}), ["/accounts"]);
  assert.deepEqual(prefixesFor("intervention-update", { intervention: { accountId: "a1" } }), ["/interventions/account/a1", "/interventions?"]);
  assert.deepEqual(prefixesFor("bridge-update", {}), ["/bridges", "/monitoring"]);
  assert.deepEqual(prefixesFor("desconocido", {}), []);
});
