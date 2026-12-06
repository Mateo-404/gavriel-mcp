/**
 * Pista remota de las llamadas (mundo de la página, world: MAIN).
 *
 * Hasta la v0.70.1 esto además limpiaba la oferta SDP de la central (IPv6 fe80, video y payload 2). Gavriel ya lo hace
 * igual en su propio softphone (verificado en su código el 5/12/2026), así que la extensión no toca más el SDP.
 * Lo que queda: cuando llega el audio remoto se avisa al medidor de la ronda automática y se reintenta `play()` en el
 * <audio> que lo recibe, por si el navegador lo dejó en pausa (política de reproducción automática).
 */
import { fault } from '../shared/fault';

interface PeerLike {
  setRemoteDescription: (description: RTCSessionDescriptionInit, ...rest: never[]) => Promise<void>;
  addEventListener: (type: string, listener: (event?: unknown) => void) => void;
}
export interface RtcEnv {
  proto?: PeerLike | undefined;
  /** Los <audio> de la página (para reanudar el de la llamada). */
  audios?: () => Iterable<HTMLMediaElement>;
}

/** Quien quiera mirar el audio remoto de una llamada (el medidor de la ronda automática) se anota acá. */
let onRemoteTrack: ((track: MediaStreamTrack) => void) | null = null;
export const setRemoteTrackHandler = (handler: ((track: MediaStreamTrack) => void) | null): void => {
  onRemoteTrack = handler;
};

export function installRtcFix(
  env: RtcEnv = {
    proto: typeof RTCPeerConnection === 'undefined' ? undefined : (RTCPeerConnection.prototype as unknown as PeerLike),
    audios: () => document.querySelectorAll('audio'),
  },
): void {
  const proto = env.proto;
  const original = proto?.setRemoteDescription;
  if (!proto || !original) return;
  proto.setRemoteDescription = function (this: PeerLike, description: RTCSessionDescriptionInit, ...rest: never[]) {
    if (!(this as { __gvTrack?: boolean }).__gvTrack) {
      (this as { __gvTrack?: boolean }).__gvTrack = true;
      this.addEventListener('track', (event?: unknown) => {
        const track = (event as { track?: MediaStreamTrack } | undefined)?.track;
        if (track && track.kind === 'audio') {
          try {
            onRemoteTrack?.(track);
          } catch (error) {
            fault('voice', error); // el medidor nunca debe romper la llamada
          }
        }
        setTimeout(() => {
          for (const audio of env.audios?.() ?? []) {
            if (audio.srcObject && audio.paused) void audio.play().catch(() => {});
          }
        }, 50);
      });
    }
    return original.call(this, description, ...rest);
  };
}
