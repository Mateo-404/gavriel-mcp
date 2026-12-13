import { describe, expect, test } from 'bun:test';
import { EMPTY_ROUND_MUTE, onCallEnd, onCallStart } from '../../src/shared/round-mute';
import { createCallMute } from '../../src/content/call-mute';
import type { SipClient } from '../../src/content/sip';

describe('silencio de la ronda (lógica)', () => {
  test('cortar silenciado en una ronda silencia la próxima llamada de esa ronda', () => {
    const memory = onCallEnd(true, 'cuenta-1');
    expect(onCallStart(memory, 'cuenta-1').mute).toBe(true);
  });

  test('desmutear antes de cortar: la siguiente arranca con sonido', () => {
    expect(onCallStart(onCallEnd(false, 'cuenta-1'), 'cuenta-1').mute).toBe(false);
  });

  test('otra ronda o sin ronda: arranca con sonido y olvida', () => {
    const memory = onCallEnd(true, 'cuenta-1');
    const other = onCallStart(memory, 'cuenta-2');
    expect(other.mute).toBe(false);
    expect(other.memory).toEqual(EMPTY_ROUND_MUTE);
    expect(onCallStart(memory, null).mute).toBe(false);
    expect(onCallEnd(true, null)).toEqual(EMPTY_ROUND_MUTE);
  });
});

describe('silencio de la ronda (botón)', () => {
  const fakeSip = () => {
    let muted = false;
    const calls: string[] = [];
    const sip = {
      toggleMute: async () => (calls.push('toggle'), (muted = !muted)),
      unmute: async () => (calls.push('unmute'), (muted = false)),
    } as unknown as SipClient;
    return { sip, calls, isMuted: () => muted };
  };
  const flush = async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  };

  test('silenciar, cortar y llamar al siguiente de la misma ronda: vuelve silenciado y lo avisa', async () => {
    const { sip, isMuted } = fakeSip();
    const toasts: string[] = [];
    let round: string | null = 'cuenta-1';
    const mute = createCallMute({ sip, toast: (m) => toasts.push(m), roundKey: () => round });
    mute.update(true);
    await mute.toggle();
    expect(isMuted()).toBe(true);
    mute.update(false); // cortó
    expect(isMuted()).toBe(false); // al cortar se reactiva, como siempre
    mute.update(true); // siguiente contacto de la misma ronda
    await flush();
    expect(isMuted()).toBe(true);
    expect(toasts.at(-1)).toContain('SILENCIADO');
    expect(document.querySelector('.gv-mutebtn')!.getAttribute('aria-pressed')).toBe('true');
    mute.update(false);
    round = 'cuenta-2'; // ronda nueva en otra cuenta
    mute.update(true);
    await flush();
    expect(isMuted()).toBe(false);
    mute.update(false);
  });

  test('si desmuteo durante la ronda, la siguiente arranca con sonido', async () => {
    const { sip, isMuted } = fakeSip();
    const mute = createCallMute({ sip, toast: () => {}, roundKey: () => 'cuenta-1' });
    mute.update(true);
    await mute.toggle();
    await mute.toggle();
    mute.update(false);
    mute.update(true);
    await flush();
    expect(isMuted()).toBe(false);
    mute.update(false);
  });
});
