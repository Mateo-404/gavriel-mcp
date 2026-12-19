/**
 * Llamadas más rápidas (mundo de la página, world: MAIN; ver shared/fast-ice.ts).
 *
 * Cuando ya llegaron los candidatos que la llamada necesita, se da por terminada la recolección ICE de esa conexión: la
 * propiedad `iceGatheringState` de ESA conexión pasa a decir «complete» y se avisa con `icegatheringstatechange`, que es lo
 * que JsSIP espera para mandar la oferta o la respuesta con los candidatos juntados hasta ahí (lo mismo que hace Gavriel al
 * segundo con `ready()`). Después se quita el reemplazo y la propiedad vuelve a ser la real. Solo con el ajuste prendido
 * (`data-gv-fastice`); ante cualquier duda no se toca nada y Gavriel sigue con su segundo de espera.
 */
import { fault } from '../shared/fault';
import { ATTR } from '../shared/html-attrs';
import { type IceKind, candidateKind, iceEnough, iceNeeds } from '../shared/fast-ice';

interface PeerLike extends EventTarget {
  iceGatheringState: RTCIceGatheringState;
  getConfiguration?: () => RTCConfiguration;
}

export interface FastIceEnv {
  proto?: { setLocalDescription: (...a: never[]) => Promise<void> } | undefined;
  enabled?: () => boolean;
}

export function installFastIce(
  env: FastIceEnv = {
    proto: typeof RTCPeerConnection === 'undefined' ? undefined : (RTCPeerConnection.prototype as unknown as FastIceEnv['proto']),
    enabled: () => document.documentElement?.hasAttribute(ATTR.fastIce) ?? false,
  },
): void {
  const proto = env.proto;
  const original = proto?.setLocalDescription;
  if (!proto || !original) return;
  proto.setLocalDescription = function (this: PeerLike & { __gvFastIce?: boolean }, ...args: never[]) {
    try {
      if (!this.__gvFastIce && env.enabled?.()) {
        this.__gvFastIce = true;
        watch(this);
      }
    } catch (error) {
      fault('fast-ice', error);
    }
    return original.apply(this, args);
  };
}

/** Mira los candidatos de una conexión y, cuando alcanzan, adelanta el fin de la recolección (una sola vez). */
export function watch(pc: PeerLike): void {
  const needs = iceNeeds(pc.getConfiguration?.().iceServers as { urls?: string | string[] }[] | undefined);
  const seen = new Set<IceKind>();
  let done = false;
  const onCandidate = (event: Event): void => {
    if (done) return;
    const candidate = (event as RTCPeerConnectionIceEvent).candidate;
    if (!candidate) return stop(); // terminó de verdad: no hay nada que adelantar
    const kind = candidateKind(candidate.candidate);
    if (kind) seen.add(kind);
    if (!iceEnough(seen, needs) || pc.iceGatheringState === 'complete') return;
    stop();
    // Después de que todos los oyentes (JsSIP incluido) vieron este candidato, que ya está en localDescription
    setTimeout(() => {
      try {
        Object.defineProperty(pc, 'iceGatheringState', { configurable: true, get: () => 'complete' });
        pc.dispatchEvent(new Event('icegatheringstatechange'));
      } catch (error) {
        fault('fast-ice', error);
      } finally {
        delete (pc as { iceGatheringState?: unknown }).iceGatheringState; // vuelve la propiedad real
      }
    }, 0);
  };
  const stop = (): void => {
    done = true;
    pc.removeEventListener('icecandidate', onCandidate);
  };
  pc.addEventListener('icecandidate', onCandidate);
}
