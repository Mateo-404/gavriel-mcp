/**
 * Cuántas veces se usó cada atajo (para decidir con datos cuáles quedan). Solo números por nombre de comando, guardados en
 * esta PC (`chrome.storage.local`), visibles en Ajustes › Atajos. Nada de cuentas, horarios ni lo que se escribió.
 */
import { isRecord } from './schema';

export const USAGE_KEY = 'shortcutUsage';
const MAX_KEYS = 64;
const MAX_COUNT = 1e9;

export type Usage = Record<string, number>;

/** Lo guardado, validado (nombres cortos, enteros positivos). */
export function sanitizeUsage(value: unknown): Usage {
  if (!isRecord(value)) return {};
  const out: Usage = {};
  for (const [k, v] of Object.entries(value).slice(0, MAX_KEYS)) {
    if (/^[a-zA-Z0-9:._-]{1,40}$/.test(k) && typeof v === 'number' && Number.isInteger(v) && v > 0) out[k] = Math.min(v, MAX_COUNT);
  }
  return out;
}

export function mergeUsage(saved: unknown, delta: Usage): Usage {
  const out = sanitizeUsage(saved);
  for (const [k, v] of Object.entries(sanitizeUsage(delta))) out[k] = Math.min((out[k] ?? 0) + v, MAX_COUNT);
  return out;
}

