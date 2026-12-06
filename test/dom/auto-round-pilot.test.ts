import { afterEach, describe, expect, test } from 'bun:test';
import { type AutoMode, createAutoRound } from '../../src/content/auto-round';
import { type RoundLogEntry, judgeEntry } from '../../src/shared/auto-round';
import type { CallPoll } from '../../src/content/sip';
import type { VoiceReading } from '../../src/shared/voice';

const voice = (over: Partial<VoiceReading> = {}): VoiceReading => ({
  active: true,
  verdict: 'ringing',
  operatorSpoke: false,
  maxBurstMs: 0,
  voicedMs: 0,
  energyMs: 1000,
  running: true,
  toneHz: 425,
  cycles: 1,
  sitSeen: false,
  ms: 0,
  since: Date.now(),
  micMeasured: true,
  ...over,
});
const hhmmss = (d: Date): string => d.toTimeString().slice(0, 8);

/** Piloto con un softphone de mentira: `set` dice qué devuelve la próxima consulta. */
function setup(mode: AutoMode = 'live', settleMs = 0) {
  const armedAt = Date.now();
  const dial = `[${hhmmss(new Date(armedAt))}] Llamando`;
  const log: string[] = [];
  const entries: RoundLogEntry[] = [];
  let poll: CallPoll | null = { status: 'llamando…', calling: true, incoming: false, lines: [dial], voice: voice() };
  let clock = armedAt;
  let account: string | null = 'cuenta-a';
  const resets: number[] = [];
  const pilot = createAutoRound({
    sip: {
      poll: async () => poll,
      run: async (a) => (log.push(`run:${a}`), true),
      voiceStop: async () => void log.push('voiceStop'),
      voiceReset: async (since) => void resets.push(since),
    },
    mode: () => mode,
    ringTimeoutMs: () => 35_000,
    hangUp: async () => void log.push('hangUp-ui'),
    next: (why) => log.push(`next:${why}`),
    say: (m) => log.push(`say:${m}`),
    record: (e) => void entries.push(e),
    accountId: () => account,
    now: () => clock,
    intervalMs: 5,
    settleMs,
  });
  pilot.setEnabled(true);
  return {
    pilot,
    log,
    entries,
    resets,
    armedAt,
    dial,
    set: (p: Partial<CallPoll> | null, advanceMs = 0) => {
      clock += advanceMs;
      poll = p === null ? null : { ...poll!, ...p };
    },
    wait: (ms = 150) => new Promise((r) => setTimeout(r, ms)),
    openAccount: (id: string | null) => void (account = id),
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

  test('si mientras corta pasás a Manual o arranca otra llamada, no llama al siguiente', async () => {
    for (const change of ['manual', 'arm'] as const) {
      const t = setup('live', 200);
      t.pilot.arm();
      t.set({ voice: voice({ verdict: 'busy' }) });
      await t.wait(60); // ya cortó y está en la pausa
      expect(t.log).toContain('run:hangup');
      if (change === 'manual') t.pilot.setEnabled(false);
      else t.pilot.arm();
      await t.wait(300);
      expect(t.log.some((l) => l.startsWith('next:'))).toBe(false);
      t.pilot.disarm();
    }
  });

  test('llamada fallida sin haber cortado: sigue sin cortar nada', async () => {
    const t = setup();
    t.pilot.arm();
    t.set({ calling: false, lines: [t.dial, `[${hhmmss(new Date())}] Llamada fallida: Rejected`] });
    await t.wait();
    expect(t.log).toEqual(['voiceStop', 'say:Rechazada → siguiente', 'next:Rechazada']);
  });

  test('modo prueba: avisa qué haría, no corta ni sigue, y SIGUE mirando hasta que la llamada termina', async () => {
    const t = setup('test');
    t.pilot.arm();
    t.set({ voice: voice({ verdict: 'busy', maxBurstMs: 0, voicedMs: 0 }) });
    await t.wait();
    expect(t.log).toEqual(['say:Modo prueba: Ocupado → cortaría y llamaría al siguiente']);
    expect(t.pilot.armed()).toBe(true); // la llamada sigue: se la sigue mirando
    expect(t.entries).toEqual([]);
    // termina la llamada: la cortaste vos poco después → queda en el registro cómo terminó de verdad
    t.set({ calling: false, lines: [t.dial, `[${hhmmss(new Date())}] Llamada cortada por usuario`, `[${hhmmss(new Date())}] Llamada terminada: Terminated`] });
    await t.wait();
    expect(t.pilot.armed()).toBe(false);
    expect(t.log).toEqual(['say:Modo prueba: Ocupado → cortaría y llamaría al siguiente', 'voiceStop']);
    expect(t.entries).toHaveLength(1);
    expect(t.entries[0]).toMatchObject({ mode: 'test', action: 'hangup', reason: 'Ocupado', endedBy: 'cut', operatorSpoke: false });
    expect(judgeEntry(t.entries[0]!).grade).toBe('ok');
  });

  test('modo prueba: si habría cortado y luego hablaste vos, el registro lo marca como error grave', async () => {
    const t = setup('test');
    t.pilot.arm();
    t.set({ voice: voice({ verdict: 'busy' }) });
    await t.wait();
    t.set({ voice: voice({ verdict: 'human', operatorSpoke: true }), calling: false, lines: [t.dial, `[${hhmmss(new Date())}] Llamada terminada: Terminated`] });
    await t.wait();
    expect(judgeEntry(t.entries[0]!)).toEqual({ grade: 'error', why: 'Habría cortado una conversación' });
  });

  test('modo prueba: una llamada sin nada que hacer también queda en el registro', async () => {
    const t = setup('test');
    t.pilot.arm();
    t.set({ voice: voice({ verdict: 'human', operatorSpoke: true }) });
    await t.wait();
    t.set({ calling: false, lines: [t.dial, `[${hhmmss(new Date())}] Llamada terminada: Terminated`] });
    await t.wait();
    expect(t.entries[0]).toMatchObject({ action: 'stay', endedBy: 'ended', operatorSpoke: true });
    expect(judgeEntry(t.entries[0]!).grade).toBe('ok');
  });

  test('si marcás otra llamada a mano (el registro se borra y se achica), deja de mirar, lo avisa y lo anota', async () => {
    const t = setup('test');
    t.pilot.arm();
    t.set({ lines: [t.dial, `[${hhmmss(new Date())}] Llamada confirmada`] });
    await t.wait(20);
    t.set({ lines: [t.dial] }); // Gavriel borró el registro y empezó otra llamada
    await t.wait(20);
    expect(t.pilot.armed()).toBe(false);
    expect(t.entries).toHaveLength(1);
    expect(t.entries[0]).toMatchObject({ stop: 'other-call', action: 'none' });
    expect(t.log).toContain('say:Se marcó otra llamada: la ronda automática dejó de mirar. Alt+Enter para seguir');
  });

  test('si hablaste vos: la ronda espera y no toca nada (la voz del otro lado no cuenta)', async () => {
    const t = setup();
    t.pilot.arm();
    t.set({ voice: voice({ verdict: 'machine', maxBurstMs: 9000, voicedMs: 9000 }) });
    await t.wait();
    expect(t.log).toEqual([]); // una voz larga del otro lado NO decide nada
    t.set({ voice: voice({ verdict: 'human', operatorSpoke: true }) });
    await t.wait();
    expect(t.log).toEqual(['say:Hablaste vos: la ronda espera']);
    // Sigue mirando sin actuar y anota cómo terminó de verdad (antes quedaba «seguía abierta»)
    t.set({ calling: false, voice: voice({ verdict: 'human', operatorSpoke: true }), lines: [t.dial, `[${hhmmss(new Date())}] Llamada cortada por usuario`] });
    await t.wait();
    expect(t.log).toEqual(['say:Hablaste vos: la ronda espera', 'voiceStop']);
    expect(t.entries.at(-1)).toMatchObject({ action: 'stay', endedBy: 'cut', operatorSpoke: true });
  });

  test('si cortaste vos a mano sin haber hablado: sigue con el próximo contacto (sin cortar nada más)', async () => {
    const t = setup();
    t.pilot.arm();
    t.set({ calling: false, lines: [t.dial, `[${hhmmss(new Date())}] Llamada cortada por usuario`] });
    await t.wait();
    expect(t.log).toEqual(['voiceStop', 'say:Cortaste la llamada → siguiente', 'next:Cortaste la llamada']);
  });

  test('si cortaste vos después de haber hablado, la ronda espera (hubo una conversación)', async () => {
    const t = setup();
    t.pilot.arm();
    t.set({ calling: false, voice: voice({ operatorSpoke: true }), lines: [t.dial, `[${hhmmss(new Date())}] Llamada cortada por usuario`] });
    await t.wait();
    expect(t.log).toEqual(['say:Hablaste vos: la ronda espera', 'voiceStop']);
    expect(t.entries.at(-1)).toMatchObject({ action: 'stay', endedBy: 'cut' });
  });

  test('en modo Manual no se arma nunca', async () => {
    const t = setup('off');
    t.pilot.arm();
    expect(t.pilot.armed()).toBe(false);
    t.set({ voice: voice({ verdict: 'busy' }) });
    await t.wait();
    expect(t.log).toEqual([]);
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
    t.set({ voice: voice({ verdict: 'busy' }) });
    await t.wait(7); // a lo sumo una consulta con «busy»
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

  test('si abrís otra cuenta mientras suena, corta la llamada de la ronda pero nunca llama en la otra (queda en espera)', async () => {
    const t = setup();
    t.pilot.arm();
    t.openAccount('cuenta-b');
    t.set({ voice: voice({ verdict: 'busy' }) });
    await t.wait();
    expect(t.pilot.armed()).toBe(false);
    expect(t.log).toEqual(['voiceStop', 'say:Ocupado → siguiente', 'run:hangup', 'say:Ocupado: ronda en espera. Alt+Enter para seguir']);
    expect(t.log.some((l) => l.startsWith('next:'))).toBe(false);
  });

  test('si abrís otra cuenta y volvés antes de que decida, sigue normal', async () => {
    const t = setup();
    t.pilot.arm();
    t.openAccount(null); // panel
    await t.wait(30);
    expect(t.pilot.armed()).toBe(true);
    t.openAccount('cuenta-a');
    t.set({ voice: voice({ verdict: 'busy' }) });
    await t.wait();
    expect(t.log).toContain('next:Ocupado');
  });

  test('si entra una llamada, se desarma sin cortar nada (el corte le caería a esa)', async () => {
    const t = setup();
    t.pilot.arm();
    t.set({ incoming: true, voice: voice({ verdict: 'busy' }) });
    await t.wait();
    expect(t.pilot.armed()).toBe(false);
    expect(t.log.filter((l) => l.startsWith('run:') || l.startsWith('next:'))).toEqual([]);
  });

  test('si justo antes de cortar la llamada ya es otra (o entró una), no corta ni sigue', async () => {
    for (const change of ['otra', 'entrante'] as const) {
      const dial = `[${hhmmss(new Date())}] Llamando`;
      const busy: CallPoll = { status: 'en llamada', calling: true, incoming: false, lines: [dial], voice: voice({ verdict: 'busy' }) };
      const changed: CallPoll =
        change === 'otra' ? { ...busy, lines: [`[${hhmmss(new Date(Date.now() + 4000))}] Llamando`] } : { ...busy, incoming: true };
      let polls = 0;
      const log: string[] = [];
      const pilot = createAutoRound({
        // 1.ª y 2.ª consulta: ocupado (decide con dos lecturas); 3.ª, la de justo antes de cortar: cambió
        sip: {
          poll: async () => (++polls <= 2 ? busy : changed),
          run: async (a) => (log.push(`run:${a}`), true),
          voiceStop: async () => {},
          voiceReset: async () => {},
        },
        mode: () => 'live',
        ringTimeoutMs: () => 50_000,
        hangUp: async () => void log.push('hangUp-ui'),
        next: (why) => log.push(`next:${why}`),
        say: (m) => log.push(`say:${m}`),
        intervalMs: 5,
        settleMs: 0,
      });
      pilot.setEnabled(true);
      pilot.arm();
      await new Promise((r) => setTimeout(r, 120));
      expect(polls).toBeGreaterThanOrEqual(3);
      expect(log.filter((l) => /^(run|next|hangUp)/.test(l))).toEqual([]);
      expect(log).toContain('say:La llamada cambió: la ronda automática no cortó nada');
    }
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
    expect(t.log).toContain('say:No pude leer el softphone de Gavriel: ronda automática detenida (¿cambió la página?)'); // y lo dice
  });

  test('si pasan 4 s y no hay llamada (ni en el registro ni en el softphone), se detiene y avisa en vez de quedar muda', async () => {
    const t = setup();
    t.pilot.arm();
    t.set({ lines: [], calling: false }, 5000);
    await t.wait(15);
    expect(t.pilot.armed()).toBe(false);
    expect(t.log).toContain('say:No vi la llamada en el softphone: ronda automática detenida. Alt+Enter para seguir');
    expect(t.log.filter((l) => l.startsWith('run:') || l.startsWith('next:'))).toEqual([]);
    expect(t.entries[0]).toMatchObject({ stop: 'no-call' });
  });

  test('al armar descarta la voz de la llamada anterior', async () => {
    const t = setup();
    t.pilot.arm();
    expect(t.resets).toEqual([t.armedAt - 2000]);
  });

  test('la voz que quedó de la llamada anterior («hablaste vos») no aparta al piloto: corta a los 35 s igual', async () => {
    // Lo que pasó 14 veces en 40 llamadas reales: la llamada nueva heredaba la voz de la anterior y se apartaba al segundo
    const t = setup();
    t.pilot.arm();
    t.set({ voice: voice({ verdict: 'human', operatorSpoke: true, active: false, since: t.armedAt - 60_000 }) });
    await t.wait();
    expect(t.log).toEqual([]); // no «Hablaste vos»
    expect(t.pilot.armed()).toBe(true);
    t.set({}, 36_000);
    await t.wait();
    expect(t.log).toContain('next:Sonó 35 s sin respuesta');
  });

  test('si el registro sigue mostrando la llamada anterior, el tiempo límite corre igual (antes esperaba sin límite)', async () => {
    const t = setup();
    t.pilot.arm();
    t.set({ lines: ['[00:00:01] Llamando', '[00:00:03] Llamada fallida: Busy'] }, 36_000); // registro viejo, softphone llamando
    await t.wait();
    expect(t.log).toEqual(['voiceStop', 'say:Sonó 35 s sin respuesta → siguiente', 'run:hangup', 'next:Sonó 35 s sin respuesta']);
  });

  test('terminó del otro lado sin que hablaras: sigue con el próximo aunque «confirmada» haya llegado mientras sonaba', async () => {
    const t = setup();
    t.pilot.arm();
    t.set({ lines: [t.dial, `[${hhmmss(new Date())}] Llamada confirmada`] });
    await t.wait(20);
    t.set({ calling: false, lines: [t.dial, `[${hhmmss(new Date())}] Llamada confirmada`, `[${hhmmss(new Date())}] Llamada terminada: Terminated`] }, 40_000);
    await t.wait();
    expect(t.log).toContain('next:Cortaron sin hablar');
  });

  test('una llamada cancelada no queda muda: avisa y lo anota', async () => {
    const t = setup();
    t.pilot.arm();
    t.set({ calling: false, lines: [t.dial, `[${hhmmss(new Date())}] Llamada fallida: Canceled`] });
    await t.wait();
    expect(t.pilot.armed()).toBe(false);
    expect(t.log).toContain('say:La llamada se canceló: ronda automática detenida. Alt+Enter para seguir');
    expect(t.entries[0]).toMatchObject({ stop: 'cancelled' });
    expect(t.log.filter((l) => l.startsWith('next:'))).toEqual([]);
  });

  test('cada entrada del registro trae su traza', async () => {
    const t = setup();
    t.pilot.arm();
    t.set({ voice: voice({ verdict: 'busy' }) });
    await t.wait();
    expect(t.entries[0]!.trace).toMatch(/busy → hangup/);
    expect(t.entries[0]!.trace).toMatch(/act:hangup/);
  });
});
