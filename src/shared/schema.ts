/**
 * Guardas de tipo y un validador mínimo de esquemas para lo que cruza de un mundo al otro (puentes de page-rpc) o llega de
 * afuera (storage, respuestas de Gavriel). Un esquema da a la vez la validación y el tipo (`Infer<typeof esquema>`), así
 * no pueden separarse.
 */

export const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
/** El objeto, o null si no es uno. */
export const asRecord = (value: unknown): Record<string, unknown> | null => (isRecord(value) ? value : null);

/** Un validador: devuelve el valor ya tipado, o `undefined` si no cumple. */
export type Check<T> = (value: unknown) => T | undefined;
export type Infer<C> = C extends Check<infer T> ? T : never;

export const str =
  (max = 200): Check<string> =>
  (v) =>
    typeof v === 'string' && v.length <= max ? v : undefined;
export const finite: Check<number> = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
export const int =
  (min: number, max: number): Check<number> =>
  (v) =>
    Number.isInteger(v) && (v as number) >= min && (v as number) <= max ? (v as number) : undefined;
export const oneOf =
  <const T extends string>(values: readonly T[]): Check<T> =>
  (v) =>
    typeof v === 'string' && (values as readonly string[]).includes(v) ? (v as T) : undefined;

/** Marca un campo como opcional: ausente (o undefined) vale; presente tiene que cumplir. */
export interface Optional<T> {
  optional: Check<T>;
}
export const optional = <T>(check: Check<T>): Optional<T> => ({ optional: check });

type Shape = Record<string, Check<unknown> | Optional<unknown>>;
type Out<S extends Shape> = { [K in keyof S as S[K] extends Check<unknown> ? K : never]: S[K] extends Check<infer T> ? T : never } & {
  [K in keyof S as S[K] extends Optional<unknown> ? K : never]?: S[K] extends Optional<infer T> ? T : never;
};

/** Objeto con esos campos (los demás se descartan: lo que sale tiene solo lo declarado). */
export function object<S extends Shape>(shape: S): Check<Out<S>> {
  const entries = Object.entries(shape);
  return (value) => {
    if (!isRecord(value)) return undefined;
    const out: Record<string, unknown> = {};
    for (const [key, rule] of entries) {
      const raw = value[key];
      if (typeof rule === 'function') {
        const ok = rule(raw);
        if (ok === undefined) return undefined;
        out[key] = ok;
      } else if (raw !== undefined) {
        const ok = rule.optional(raw);
        if (ok === undefined) return undefined;
        out[key] = ok;
      }
    }
    return out as Out<S>;
  };
}

/** Texto que cumple la expresión (anclala con ^…$). */
export const match =
  (re: RegExp, max = 200): Check<string> =>
  (v) =>
    typeof v === 'string' && v.length <= max && re.test(v) ? v : undefined;
