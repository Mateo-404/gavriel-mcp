import { describe, expect, test } from 'bun:test';
import { candidateKind, iceEnough, iceNeeds } from '../src/shared/fast-ice';
import { watch } from '../src/content/fast-ice';

describe('llamadas más rápidas: cuándo alcanza', () => {
  test('lee los servidores ICE', () => {
    expect(iceNeeds([{ urls: 'stun:stun.l.google.com:19302' }])).toEqual({ stun: true, turn: false });
    expect(iceNeeds([{ urls: ['stun:a', 'turn:b?transport=udp'] }])).toEqual({ stun: true, turn: true });
    expect(iceNeeds(undefined)).toEqual({ stun: false, turn: false });
  });

  test('tipo del candidato', () => {
    expect(candidateKind('candidate:1 1 udp 2122 192.168.0.2 5000 typ host generation 0')).toBe('host');
    expect(candidateKind('candidate:2 1 udp 1686 1.2.3.4 6000 typ srflx raddr 0.0.0.0 rport 0')).toBe('srflx');
    expect(candidateKind('')).toBeNull();
  });

  test('con STUN espera la dirección pública; con TURN, el relevo', () => {
    const stun = { stun: true, turn: false };
    expect(iceEnough(new Set(['host']), stun)).toBe(false);
    expect(iceEnough(new Set(['host', 'srflx']), stun)).toBe(true);
    const turn = { stun: true, turn: true };
    expect(iceEnough(new Set(['host', 'srflx']), turn)).toBe(false);
    expect(iceEnough(new Set(['host', 'srflx', 'relay']), turn)).toBe(true);
    expect(iceEnough(new Set(['host']), { stun: false, turn: false })).toBe(true);
    expect(iceEnough(new Set(), { stun: false, turn: false })).toBe(false);
  });
});

describe('llamadas más rápidas: el aviso a JsSIP', () => {
  const fakePc = (servers: RTCIceServer[]) => {
    const pc = new EventTarget() as EventTarget & { iceGatheringState: string; getConfiguration: () => RTCConfiguration };
    Object.defineProperty(Object.getPrototypeOf(pc), 'iceGatheringState', { configurable: true, get: () => 'gathering' });
    pc.getConfiguration = () => ({ iceServers: servers });
    return pc;
  };
  const cand = (line: string | null) => Object.assign(new Event('icecandidate'), { candidate: line === null ? null : { candidate: line } });
  const tick = () => new Promise((r) => setTimeout(r, 5));

  test('con el srflx avisa «complete» una sola vez y después la propiedad vuelve a ser la real', async () => {
    const pc = fakePc([{ urls: 'stun:x' }]);
    const states: string[] = [];
    pc.addEventListener('icegatheringstatechange', () => states.push(pc.iceGatheringState));
    watch(pc as never);
    pc.dispatchEvent(cand('candidate:1 1 udp 1 10.0.0.2 1 typ host'));
    await tick();
    expect(states).toEqual([]);
    pc.dispatchEvent(cand('candidate:2 1 udp 1 1.2.3.4 1 typ srflx raddr 0.0.0.0 rport 0'));
    pc.dispatchEvent(cand('candidate:3 1 udp 1 1.2.3.4 2 typ srflx raddr 0.0.0.0 rport 0'));
    await tick();
    expect(states).toEqual(['complete']);
    expect(pc.iceGatheringState).toBe('gathering');
  });

  test('si la recolección termina sola antes, no hace nada', async () => {
    const pc = fakePc([{ urls: 'stun:x' }]);
    let n = 0;
    pc.addEventListener('icegatheringstatechange', () => n++);
    watch(pc as never);
    pc.dispatchEvent(cand('candidate:1 1 udp 1 10.0.0.2 1 typ host'));
    pc.dispatchEvent(cand(null));
    pc.dispatchEvent(cand('candidate:2 1 udp 1 1.2.3.4 1 typ srflx raddr 0.0.0.0 rport 0'));
    await tick();
    expect(n).toBe(0);
  });
});
