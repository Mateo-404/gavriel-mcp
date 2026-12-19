/**
 * Llamadas más rápidas (lógica pura; el parche está en content/fast-ice.ts).
 *
 * El softphone de Gavriel (JsSIP) no manda la llamada ni atiende hasta que termina la recolección de candidatos ICE o pasa
 * 1 s fijo desde el primer candidato (`Wbe=1e3` en su código, «ICE timeout 1s»). Con el STUN de Google la dirección pública
 * (candidato srflx) llega en 100–300 ms y la recolección completa tarda más de 1 s, así que casi siempre se espera el segundo
 * entero. Acá se decide cuándo ya está todo lo que la llamada necesita para dar la recolección por terminada antes:
 * - hay al menos un candidato propio (host) y uno con la dirección pública (srflx) si hay STUN;
 * - si la configuración tiene TURN, además un candidato de relevo (relay): sin él podría no haber audio detrás de un NAT estricto.
 * Sin STUN ni TURN alcanza con un host. Lo que no se pueda decidir con certeza queda como estaba (Gavriel corta al segundo).
 */

export type IceKind = 'host' | 'srflx' | 'prflx' | 'relay';

export interface IceNeeds {
  stun: boolean;
  turn: boolean;
}

/** Qué hace falta según los servidores ICE de la conexión (`getConfiguration().iceServers`). */
export function iceNeeds(servers: readonly { urls?: string | readonly string[] }[] | undefined): IceNeeds {
  const urls = (servers ?? []).flatMap((s) => (typeof s.urls === 'string' ? [s.urls] : [...(s.urls ?? [])]));
  return {
    stun: urls.some((u) => /^stuns?:/i.test(u)),
    turn: urls.some((u) => /^turns?:/i.test(u)),
  };
}

/** Tipo de un candidato desde su línea (`candidate:… typ srflx …`). */
export function candidateKind(line: string | undefined | null): IceKind | null {
  const m = / typ (host|srflx|prflx|relay)(?: |$)/.exec(line ?? '');
  return m ? (m[1] as IceKind) : null;
}

/** ¿Ya alcanza con los candidatos vistos? */
export function iceEnough(seen: ReadonlySet<IceKind>, needs: IceNeeds): boolean {
  if (!seen.has('host') && !seen.has('srflx') && !seen.has('relay')) return false;
  if (needs.turn) return seen.has('relay');
  if (needs.stun) return seen.has('srflx');
  return seen.has('host');
}
