// Parser de GET /events/accounts-with-pending-events (shape verificado en vivo
// 2026-12-06 y documentado por la extensión gavriel-extension):
//   { data: [ { account:{id,name,accountNumber,…},
//               events_by_code: { <codeId>: { code:{code,name,eventsType:{name,title,priority}},
//                                             last_event:{id,createdAt,zoneCode,currentStatus,…}, count } },
//               intervention: {currentStatus, assignedUser:{username}} | null } ] }
// Antes el poller hacía Array.isArray(res.data) sobre el envelope → siempre [] →
// nunca detectó un evento; además pedía /events por cuenta (hasta 20 GETs por ciclo)
// cuando last_event ya viene en esta respuesta.

export interface PendingEvent {
  id: string;
  accountId: string;
  accountNumber: string;
  accountName: string;
  code: string;
  codeName: string;
  /** Tipo de Gavriel (eventsType.name): BUR, PAN, MED, FIRE/INC, POW, … */
  type: string;
  typeTitle: string;
  priority: number | null;
  count: number;
  createdAt: string;
  zone: string;
  status: string;
  /** Estado de la intervención abierta de la cuenta (observation, in_progress…), si hay. */
  intervention: string | null;
}

const MAX_ACCOUNTS = 500;
const isRec = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
// Texto que viene del backend/usuarios finales: acotado y sin caracteres de control
// (va a notificaciones de log que lee el modelo: dato no confiable).
export const safeText = (v: unknown, max = 80): string =>
  typeof v === "string" || typeof v === "number" ? String(v).replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max) : "";

export function parsePendingAccounts(json: unknown): PendingEvent[] {
  const list = Array.isArray(json) ? json : isRec(json) && Array.isArray(json.data) ? json.data : [];
  const out: PendingEvent[] = [];
  for (const item of list.slice(0, MAX_ACCOUNTS)) {
    if (!isRec(item)) continue;
    // Compat: algunas respuestas viejas traían la cuenta plana.
    const acc = isRec(item.account) ? item.account : item;
    const accountId = safeText(acc.id, 64);
    if (!accountId) continue;
    const inter = isRec(item.intervention) ? safeText(item.intervention.currentStatus, 30) || null : null;
    const groups = isRec(item.events_by_code) ? Object.values(item.events_by_code) : [];
    for (const g of groups) {
      if (!isRec(g) || !isRec(g.code)) continue;
      const last = isRec(g.last_event) ? g.last_event : {};
      const et = isRec(g.code.eventsType) ? g.code.eventsType : {};
      const id = safeText(last.id, 64);
      if (!id) continue;
      out.push({
        id,
        accountId,
        accountNumber: safeText(acc.accountNumber, 20),
        accountName: safeText(acc.name),
        code: safeText(g.code.code, 16),
        codeName: safeText(g.code.name),
        type: safeText(et.name, 16),
        typeTitle: safeText(et.title),
        priority: typeof et.priority === "number" ? et.priority : null,
        count: typeof g.count === "number" ? g.count : 1,
        createdAt: safeText(last.createdAt, 40),
        zone: isRec(last.zone) ? [safeText(last.zone.code, 10), safeText(last.zone.name, 40)].filter(Boolean).join(" - ") : safeText(last.zoneCode, 10),
        status: safeText(last.currentStatus, 20),
        intervention: inter,
      });
    }
  }
  return out;
}

// ── Clasificación de alarmas (adaptado de gavriel-extension/src/shared/event-alerts.ts) ──
// Primero el tipo que ya asigna Gavriel (eventsType.name); si falta, el rango Contact ID
// del código (E100-E139, E301/E311). Las restauraciones (R…) nunca son alarma.
export type AlertClass = "MED" | "FIRE" | "PANIC" | "BURGLARY" | "POWER";
const TYPE_ALIASES: Record<string, AlertClass> = {
  MED: "MED", MEDICAL: "MED",
  FIRE: "FIRE", INC: "FIRE",
  PAN: "PANIC", PANIC: "PANIC",
  BUR: "BURGLARY", BURGLARY: "BURGLARY", ROB: "BURGLARY",
  POW: "POWER", POWER: "POWER",
};
export const ALERT_LABELS: Record<AlertClass, string> = {
  MED: "Emergencia médica", FIRE: "Incendio", PANIC: "Pánico", BURGLARY: "Robo / intrusión", POWER: "Falla de energía",
};

export function classifyAlert(e: { type?: string; code?: string }): AlertClass | null {
  const code = (e.code ?? "").trim().toUpperCase();
  if (/^R\d{3}$/.test(code)) return null; // restauración Contact ID
  const byType = TYPE_ALIASES[(e.type ?? "").toUpperCase()];
  if (byType) return byType;
  const m = /^E(\d{3})$/.exec(code);
  if (!m) return null;
  const n = Number(m[1]);
  if (n >= 100 && n <= 109) return "MED";
  if (n >= 110 && n <= 119) return "FIRE";
  if (n >= 120 && n <= 129) return "PANIC";
  if (n >= 130 && n <= 139) return "BURGLARY";
  if (n === 301 || n === 311) return "POWER";
  return null;
}

/**
 * Aplana un ítem de accounts-with-pending-events a la forma "cuenta" que esperan
 * los consumidores ({id, name, accountNumber, …} + events_by_code/intervention/pending).
 * La API anida la cuenta en `item.account`; leer `item.id` daba undefined.
 */
export function flattenPendingAccount(item: unknown): Record<string, unknown> {
  if (!isRec(item)) return {};
  const acc = isRec(item.account) ? item.account : item;
  const groups = isRec(item.events_by_code) ? Object.values(item.events_by_code) : [];
  const pending = groups.reduce<number>((n, g) => n + (isRec(g) && typeof g.count === "number" ? g.count : 1), 0);
  return { ...acc, events_by_code: item.events_by_code, intervention: item.intervention ?? null, pendingCount: pending };
}
