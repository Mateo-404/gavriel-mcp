import { afterEach, describe, expect, test } from 'bun:test';
import { type AutoMode, createAutoRound } from '../../src/content/auto-round';
import type { CallPoll } from '../../src/content/sip';
import type { VoiceReading } from '../../src/content/voice-meter';

const voice = (over: Partial<VoiceReading> = {}): VoiceReading => ({ active: true, verdict: 'ringing', operatorSpoke: false, maxBurstMs: 0, voicedMs: 0, energyMs: 1000, running: true, toneHz: 425, cycles: 1, sitSeen: false, ms: 0, ...over });
const hhmmss = (d: Date): string => d.toTimeString().slice(0, 8);

/** Piloto con un softphone de mentira: `set` dice qué devuelve la próxima consulta. */
function setup(mode: AutoMode = 'live') {
  const armedAt = Date.now();
  const dial = `[${hhmmss(new Date(armedAt))}] Llamando`;
  const log: string[] = [];
  let poll: CallPoll | null = { status: 'llamando…', calling: true, lines: [dial], voice: voice() };
  let clock = armedAt;
  const pilot = createAutoRound({
    sip: {
      poll: async () => poll,
      run: async (a) => (log.push(`run:${a}`), true),
      voiceStop: async () => void log.push('voiceStop'),
    },
    mode: () => mode,
    ringTimeoutMs: () => 35_000,
    hangUp: async () => void log.push('hangUp-ui'),
    next: (why) => log.push(`next:${why}`),
    say: (m) => log.push(`say:${m}`),
    now: () => clock,
    intervalMs: 5,
    settleMs: 0,
  });
  pilot.setEnabled(true);
  return {
    pilot,
    log,
    dial,
    set: (p: Partial<CallPoll> | null, advanceMs = 0) => {
      clock += advanceMs;
      poll = p === null ? null : { ...poll!, ...p };
    },
    wait: (ms = 40) => new Promise((r) => setTimeout(r, ms)),
  };
}

afterEach(() => document.documentElement.removeAttribute('data-gv-autoround'));

describe('piloto del avance automático', () => {
  test('sin armar, o con el ajuste apagado, no hace nada', async () => {
    const t = setup();
    await t.wait();
    expect(t.log).toEqual([]);
    t.pilot.setEnabled(false);
    t.pilot.arm();
    expect(t.pilot.armed()).toBe(false);
  });

  test('ocupado en el audio: corta y sigue (dos lecturas seguidas) y avisa el motivo', async () => {
    const t = setup();
    t.pilot.arm();
    t.set({ voice: voice({ verdict: 'busy' }) });
    await t.wait();
    expect(t.log).toEqual(['voiceStop', 'say:Ocupado → siguiente', 'run:hangup', 'next:Ocupado']);
    expect(t.pilot.armed()).toBe(false);
    expect(JSON.parse(document.documentElement.getAttribute('data-gv-autoround')!)).toMatchObject({ action: 'hangup', reason: 'Ocupado', mode: 'live' });
  });

  test('llamada fallida sin haber cortado: sigue sin cortar nada', async () => {
    const t = setup();
    t.pilot.arm();
    t.set({ calling: false, lines: [t.dial, `[${hhmmss(new Date())}] Llamada fallida: Rejected`] });
    await t.wait();
    expect(t.log).toEqual(['voiceStop', 'say:Rechazada → siguiente', 'next:Rechazada']);
  });

  test('modo prueba: solo avisa qué haría, no corta ni sigue', async () => {
    const t = setup('test');
    t.pilot.arm();
    t.set({ voice: voice({ verdict: 'machine' }) });
    await t.wait();
    expect(t.log).toEqual(['voiceStop', 'say:Modo prueba: Contestador → cortaría y llamaría al siguiente']);
  });

  test('si atendió una persona o hablaste vos: la ronda espera y no toca nada', async () => {
    const t = setup();
    t.pilot.arm();
    t.set({ voice: voice({ verdict: 'human' }) });
    await t.wait();
    expect(t.log).toEqual(['voiceStop', 'say:Atendió una persona: la ronda espera']);
  });

  test('si cortaste vos, no decide por vos', async () => {
    const t = setup();
    t.pilot.arm();
    t.set({ lines: [t.dial, `[${hhmmss(new Date())}] Llamada cortada por usuario`] });
    await t.wait();
    expect(t.log).toEqual(['voiceStop']); // se desarma y nada más
  });

  test('35 s sonando sin que hable nadie: corta y sigue; antes de eso espera', async () => {
    const t = setup();
    t.pilot.arm();
    t.set({}, 20_000);
    await t.wait();
    expect(t.log).toEqual([]);
    t.set({}, 16_000);
    await t.wait();
    expect(t.log).toEqual(['voiceStop', 'say:Sonó 35 s sin respuesta → siguiente', 'run:hangup', 'next:Sonó 35 s sin respuesta']);
  });

  test('una sola lectura rara no alcanza: la decisión tiene que repetirse', async () => {
    const t = setup();
    t.pilot.arm();
    t.set({ voice: voice({ verdict: 'machine' }) });
    await t.wait(7); // a lo sumo una consulta con «machine»
    t.set({ voice: voice({ verdict: 'ringing' }) });
    await t.wait();
    expect(t.log.filter((l) => l.startsWith('run:') || l.startsWith('next:'))).toEqual([]);
  });

  test('ignora el registro de la llamada anterior y se desarma si marcaste otra a mano', async () => {
    const t = setup();
    t.pilot.arm();
    t.set({ lines: ['[00:00:01] Llamando', '[00:00:03] Llamada fallida: Busy'] }); // llamada vieja: no vale
    await t.wait();
    expect(t.log).toEqual([]);
    t.set({ lines: [t.dial] });
    await t.wait(20); // ya es la de la ronda: toma su identificador
    t.set({ lines: [`[${hhmmss(new Date(Date.now() + 2500))}] Llamando`], voice: voice({ verdict: 'busy' }) }); // otra llamada
    await t.wait();
    expect(t.log.filter((l) => l.startsWith('next:'))).toEqual([]);
    expect(t.pilot.armed()).toBe(false);
  });

  test('si el puente no contesta, se desarma solo', async () => {
    const t = setup();
    t.pilot.arm();
    t.set(null); // la primera consulta sin respuesta solo se anota…
    await t.wait(15);
    expect(t.pilot.armed()).toBe(true);
    t.set(null, 3500); // …y si sigue así más de 3 s, se desarma
    await t.wait(15);
    expect(t.pilot.armed()).toBe(false);
  });
});
