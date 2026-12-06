import { describe, expect, test } from 'bun:test';
import { installRtcFix } from '../src/content/rtc-fix';

const offer = 'v=0\r\no=- 1 1 IN IP6 fe80::1234:abcd\r\nm=audio 4000 RTP/SAVPF 0 2 8\r\nm=video 4002 RTP/AVP 99\r\n';

describe('installRtcFix', () => {
  const make = () => {
    const seen: { type?: string; sdp?: string }[] = [];
    const listeners: (() => void)[] = [];
    const proto = {
      setRemoteDescription: (d: RTCSessionDescriptionInit) => (seen.push(d), Promise.resolve()),
      addEventListener: (_t: string, l: () => void) => void listeners.push(l),
    };
    return { proto, seen, listeners };
  };

  test('el SDP pasa intacto: Gavriel ya lo limpia por su cuenta', async () => {
    const { proto, seen } = make();
    installRtcFix({ proto: proto as never });
    const d = { type: 'offer' as const, sdp: offer };
    await proto.setRemoteDescription(d);
    expect(seen[0]).toBe(d);
  });

  test('al llegar la pista remota reanuda el audio pausado', async () => {
    const { proto, listeners } = make();
    let played = 0;
    const audio = { srcObject: {}, paused: true, play: () => (played++, Promise.resolve()) };
    installRtcFix({ proto: proto as never, audios: () => [audio as never] });
    await proto.setRemoteDescription({ type: 'offer', sdp: 'v=0\r\n' });
    await proto.setRemoteDescription({ type: 'offer', sdp: 'v=0\r\n' });
    expect(listeners).toHaveLength(1); // un solo oyente por conexión
    listeners[0]!();
    await new Promise((r) => setTimeout(r, 80));
    expect(played).toBe(1);
  });
});
