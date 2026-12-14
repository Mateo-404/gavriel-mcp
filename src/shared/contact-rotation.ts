/**
 * Qué cuentas vuelven a pedir sus contactos al rearmar el índice. Con un índice completo anterior, cada día se refresca
 * solo una séptima parte (por un hash fijo del id) más las cuentas nuevas: cada cuenta queda con contactos de a lo sumo
 * 7 días y el armado diario baja de ~1850 pedidos a ~270 (medido: 1848 cuentas el 13/12/2026).
 */
export const ROTATION_DAYS = 7;

const bucketOf = (id: string): number => {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return (h >>> 0) % ROTATION_DAYS;
};

export function contactsDue<T extends { id: string }>(list: readonly T[], known: ReadonlySet<string>, previousComplete: boolean, now: number): T[] {
  if (!previousComplete) return [...list];
  const day = Math.floor(now / 86_400_000) % ROTATION_DAYS;
  return list.filter((a) => !known.has(a.id) || bucketOf(a.id) === day);
}
