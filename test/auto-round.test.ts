import { describe, expect, test } from 'bun:test';
import {
  type Frame,
  type MeterState,
  type Verdict,
  classifyFrame,
  decide,
  describe as describeDecision,
  failReason,
  goertzel,
  isStaleCall,
  newMeter,
  parseLogLine,
  push,
  rmsOf,
  verdictOf,
} from '../src/shared/auto-round';

const RATE = 48_000;
const N = 1024;
const sine = (freq: number, amp = 0.2): number[] => Array.from({ length: N }, (_, i) => amp * Math.sin((2 * Math.PI * freq * i) / RATE));
/** Ruido con energía de voz (varias frecuencias mezcladas, sin un tono dominante). */
const speech = (amp = 0.08): number[] =>
  Array.from({ length: N }, (_, i) => amp * (Math.sin(i * 0.31) + Math.sin(i * 0.77 + 1) + Math.sin(i * 1.9 + 2) + Math.sin(i * 0.13)) * 0.25);
const silence = (): number[] => Array.from({ length: N }, () => 0.0005);

type Seg = [kind: 'tone' | 'speech' | 'silence' | 'sit1' | 'sit2' | 'sit3', ms: number];
/** Corre una secuencia de segmentos por el medidor (un cuadro cada 50 ms) y devuelve el estado y el instante final. */
function run(segments: Seg[], start = 0): { m: MeterState; t: number; frames: Frame[] } {
  let m = newMeter();
  let t = start;
  const frames: Frame[] = [];
  for (const [kind, ms] of segments) {
    for (let at = 0; at < ms; at += 50) {
      const samples =
        kind === 'tone' ? sine(425) : kind === 'speech' ? speech() : kind === 'sit1' ? sine(913) : kind === 'sit2' ? sine(1370) : kind === 'sit3' ? sine(1776) : silence();
      const f = classifyFrame(samples, RATE);
      frames.push(f);
      m = push(m, f, t);
      t += 50;
    }
  }
  return { m, t, frames };
}
const verdict = (segments: Seg[], op = false): Verdict => {
  const { m, t } = run(segments);
  return verdictOf(m, t, op);
};

describe('audio: de muestras a cuadros', () => {
  test('goertzel mide la amplitud de un seno y casi nada en otra frecuencia', () => {
    expect(goertzel(sine(425, 0.3), 425, RATE)).toBeCloseTo(0.3, 1);
    expect(goertzel(sine(425, 0.3), 1370, RATE)).toBeLessThan(0.03);
    expect(goertzel([], 425, RATE)).toBe(0);
    expect(rmsOf(sine(425, 0.2))).toBeCloseTo(0.2 / Math.SQRT2, 2);
  });

  test('classifyFrame distingue silencio, tono de la red, SIT y voz', () => {
    expect(classifyFrame(silence(), RATE)).toMatchObject({ tone: 0, sit: 0, voice: false });
    expect(classifyFrame(sine(425), RATE)).toMatchObject({ tone: 425, voice: false });
    expect(classifyFrame(sine(913), RATE)).toMatchObject({ sit: 1, voice: false });
    expect(classifyFrame(sine(1776), RATE)).toMatchObject({ sit: 3 });
    expect(classifyFrame(speech(), RATE)).toMatchObject({ tone: 0, sit: 0, voice: true });
    expect(classifyFrame(speech(0.002), RATE).voice).toBe(false); // ruido de línea: no es voz
  });
});

describe('medidor: tonos y voz a lo largo del tiempo', () => {
  test('el tono de llamada (1 s sí, 4 s no) es «sigue sonando», aunque la central ya haya confirmado', () => {
    expect(verdict([['tone', 1000], ['silence', 4000], ['tone', 1000], ['silence', 2000]])).toBe('ringing');
  });

  test('ocupado (0,3 s sí, 0,2 s no) y congestión (0,3 s / 0,4 s) se reconocen con tres ciclos completos', () => {
    const busy: Seg[] = [['tone', 300], ['silence', 200], ['tone', 300], ['silence', 200], ['tone', 300], ['silence', 200], ['tone', 300], ['silence', 200]];
    expect(verdict(busy)).toBe('busy');
    const congestion: Seg[] = [['tone', 300], ['silence', 400], ['tone', 300], ['silence', 400], ['tone', 300], ['silence', 400], ['tone', 300], ['silence', 400]];
    expect(verdict(congestion)).toBe('busy');
    expect(verdict([['tone', 300], ['silence', 200], ['tone', 300], ['silence', 200], ['tone', 300], ['silence', 200]])).not.toBe('busy'); // dos ciclos completos no alcanzan
    // el tono de llamada (1 s sí / 4 s no), por muchas veces que se repita, nunca es ocupado
    expect(verdict([['tone', 1000], ['silence', 4000], ['tone', 1000], ['silence', 4000], ['tone', 1000], ['silence', 4000], ['tone', 1000], ['silence', 1000]])).toBe('ringing');
  });

  test('los tres tonos SIT seguidos son «número inexistente»; sueltos no', () => {
    expect(verdict([['sit1', 300], ['sit2', 300], ['sit3', 300], ['silence', 500]])).toBe('sit');
    expect(verdict([['sit1', 300], ['silence', 2500], ['sit3', 300]])).not.toBe('sit');
  });

  test('la voz del otro lado NO se interpreta: ni «persona» ni «contestador» se adivinan por el audio', () => {
    const saludo: Seg[] = [['tone', 1000], ['silence', 1500], ['speech', 800], ['silence', 1400]];
    const grabacion: Seg[] = [['tone', 1000], ['silence', 1200], ['speech', 4500]];
    const mensaje: Seg[] = [['speech', 1500], ['silence', 600], ['speech', 1500], ['silence', 600], ['speech', 1500]];
    for (const segments of [saludo, grabacion, mensaje]) {
      expect(['human', 'machine']).not.toContain(verdict(segments));
    }
  });


  test('si hablaste vos (tu micrófono) es la única «persona» que se da por segura; sin tono ni voz todavía no se sabe', () => {
    expect(verdict([['speech', 6000]], true)).toBe('human');
    expect(verdict([['silence', 3000]])).toBe('unknown');
  });
});

describe('registro del softphone', () => {
  test('interpreta las líneas de Gavriel con y sin hora', () => {
    expect(parseLogLine('[07:35:47] Llamando')).toEqual({ kind: 'dial', cause: '' });
    expect(parseLogLine('[07:36:01] Llamada confirmada')).toEqual({ kind: 'confirmed', cause: '' });
    expect(parseLogLine('[07:36:09] Llamada fallida: Busy')).toEqual({ kind: 'failed', cause: 'Busy' });
    expect(parseLogLine('Llamada terminada: Terminated')).toEqual({ kind: 'ended', cause: 'Terminated' });
    expect(parseLogLine('[07:36:12] Llamada cortada por usuario').kind).toBe('cut');
    expect(parseLogLine('[07:35:47] SIP registrado').kind).toBe('other');
  });

  test('los motivos de falla salen en español', () => {
    expect([['Busy'], ['No Answer'], ['Rejected'], ['Not Found'], ['Connection Error']].map(([c]) => failReason(c!))).toEqual([
      'Ocupado',
      'No contesta',
      'Rechazada',
      'Número inexistente',
      'La llamada falló',
    ]);
  });
});

describe('registro viejo', () => {
  const at = (h: number, m: number, s: number): Date => new Date(2026, 10, 21, h, m, s);
  test('una llamada anterior al armado es vieja; la del mismo instante o recién marcada, no', () => {
    expect(isStaleCall('[07:31:00] Llamando', at(7, 35, 47))).toBe(true);
    expect(isStaleCall('[07:35:46] Llamando', at(7, 35, 47))).toBe(false); // 1 s antes: es la de esta llamada
    expect(isStaleCall('[07:35:48] Llamando', at(7, 35, 47))).toBe(false); // 1 s después: el reloj de la página difiere
    expect(isStaleCall('Llamando', at(7, 35, 47))).toBe(false); // sin hora legible no se puede saber
    expect(isStaleCall('[23:59:58] Llamando', at(0, 0, 1))).toBe(false); // cruzó la medianoche
  });
});

describe('decisión sobre la llamada de la ronda', () => {
  const view = (over: Partial<Parameters<typeof decide>[0]> = {}): Parameters<typeof decide>[0] => ({
    lines: [{ kind: 'dial', cause: '' }],
    elapsedMs: 5000,
    talkedMs: null,
    verdict: 'ringing',
    operatorSpoke: false,
    micMeasured: true,
    ...over,
  });
  const line =(kind: 'confirmed' | 'failed' | 'ended' | 'cut', cause = ''): { kind: typeof kind; cause: string } => ({ kind, cause });

  test('sonando y con tiempo: espera', () => {
    expect(decide(view()).action).toBe('wait');
    expect(decide(view({ lines: [{ kind: 'dial', cause: '' }, line('confirmed')], verdict: 'ringing', elapsedMs: 20_000 })).action).toBe('wait');
  });

  test('fallida sin haber cortado: sigue con el siguiente y dice por qué', () => {
    expect(decide(view({ lines: [line('failed', 'Busy')] }))).toEqual({ action: 'next', reason: 'Ocupado' });
    expect(decide(view({ lines: [line('failed', 'Not Found')] }))).toEqual({ action: 'next', reason: 'Número inexistente' });
    expect(decide(view({ lines: [line('failed', 'Canceled')] })).action).toBe('none');
  });

  test('ocupado, SIT y la duración fija (50 s por defecto) cortan solos; la voz grabada o hablada NO decide nada', () => {
    expect(decide(view({ verdict: 'busy' }))).toEqual({ action: 'hangup', reason: 'Ocupado' });
    expect(decide(view({ verdict: 'sit' }))).toEqual({ action: 'hangup', reason: 'Número inexistente' });
    expect(decide(view({ verdict: 'machine' })).action).toBe('wait'); // aunque el medidor viera una grabación, no corta por eso
    expect(decide(view({ verdict: 'unknown', elapsedMs: 49_000 })).action).toBe('wait');
    expect(decide(view({ elapsedMs: 50_000, verdict: 'ringing' })).action).toBe('hangup');
    expect(decide(view({ elapsedMs: 49_000, verdict: 'ringing' })).action).toBe('wait');
  });

  test('si hablaste vos no se toca nada (ni por el tiempo ni por una falla); la voz del otro lado no cuenta', () => {
    expect(decide(view({ operatorSpoke: true, elapsedMs: 200_000 }))).toEqual({ action: 'stay', reason: 'Hablaste vos' });
    expect(decide(view({ operatorSpoke: true, verdict: 'busy' })).action).toBe('stay');
    expect(decide(view({ operatorSpoke: true, lines: [line('failed', 'Busy')] })).action).toBe('stay');
    expect(decide(view({ verdict: 'human', elapsedMs: 10_000 })).action).toBe('wait'); // «human» sin que hables vos no existe: no es señal
  });

  test('si cortaste vos sin haber hablado, sigue con el próximo contacto; si habías hablado, se queda', () => {
    const cut = [line('confirmed'), line('cut'), line('ended', 'Terminated')];
    expect(decide(view({ lines: cut }))).toEqual({ action: 'next', reason: 'Cortaste la llamada' });
    expect(decide(view({ lines: cut, operatorSpoke: true })).action).toBe('stay');
  });

  test('cortaron del otro lado sin que hablaras: sigue, dure lo que dure («confirmada» llega mientras suena)', () => {
    const ended = [line('confirmed'), line('ended', 'Terminated')];
    expect(decide(view({ lines: ended, talkedMs: 8000, verdict: 'unknown' }))).toEqual({ action: 'next', reason: 'Cortaron sin hablar' });
    expect(decide(view({ lines: ended, talkedMs: 45_000, verdict: 'unknown' }))).toEqual({ action: 'next', reason: 'Cortaron sin hablar' });
    expect(decide(view({ lines: [line('ended', 'Terminated')], talkedMs: null }))).toEqual({ action: 'next', reason: 'Cortaron sin hablar' });
  });

  test('sin micrófono medido no se sabe si hablaste: una llamada larga que terminó se respeta', () => {
    const ended = [line('confirmed'), line('ended', 'Terminated')];
    expect(decide(view({ lines: ended, talkedMs: 45_000, micMeasured: false })).action).toBe('stay');
    expect(decide(view({ lines: ended, talkedMs: 8000, micMeasured: false })).action).toBe('next');
  });

  test('los avisos dicen si fue prueba o en serio', () => {
    expect(describeDecision({ action: 'hangup', reason: 'Sin timbrado' }, 'test')).toBe('Modo prueba: Sin timbrado → cortaría y llamaría al siguiente');
    expect(describeDecision({ action: 'next', reason: 'Ocupado' }, 'live')).toBe('Ocupado → siguiente');
    expect(describeDecision({ action: 'stay', reason: 'Hablaste vos' }, 'live')).toBe('Hablaste vos: la ronda espera');
  });
});

describe('línea muerta y tiempo de espera elegido', () => {
  test('silencio total 25 s después de atender: «dead» (sin timbrado); con ruido o tono, no', () => {
    expect(verdict([['silence', 26_000]])).toBe('dead'); // el silencio de prueba está bajo el umbral de energía de la línea
    const quiet = Array.from({ length: N }, () => 0);
    let m = newMeter();
    let t = 1000;
    for (let at = 0; at < 26_000; at += 50) {
      m = push(m, classifyFrame(quiet, RATE), t);
      t += 50;
    }
    expect(verdictOf(m, t)).toBe('dead');
    expect(verdictOf(m, 1000 + 24_000)).not.toBe('dead'); // a los 24 s todavía no
    expect(verdictOf(m, 1000 + 25_000)).toBe('dead');
    // un tono raro (energía que no se reconoce) NO es línea muerta
    expect(verdict([['tone', 500], ['silence', 26_000]])).not.toBe('dead');
    expect(verdict([['speech', 300], ['silence', 26_000]])).not.toBe('dead');
  });

  test('«dead» corta y sigue con el motivo «Sin timbrado»', () => {
    expect(decide({ lines: [{ kind: 'dial', cause: '' }], elapsedMs: 10_000, talkedMs: null, verdict: 'dead', operatorSpoke: false, micMeasured: true })).toEqual({ action: 'hangup', reason: 'Sin timbrado' });
  });

  test('el tiempo de espera es el elegido (50 s por defecto)', () => {
    const base = { lines: [{ kind: 'dial' as const, cause: '' }], talkedMs: null, verdict: 'ringing' as const, operatorSpoke: false, micMeasured: true };
    expect(decide({ ...base, elapsedMs: 40_000 }).action).toBe('wait'); // antes cortaba a los 35 s
    expect(decide({ ...base, elapsedMs: 50_000 })).toEqual({ action: 'hangup', reason: 'Sonó 50 s sin respuesta' });
    expect(decide({ ...base, elapsedMs: 40_000, ringTimeoutMs: 35_000 }).action).toBe('hangup');
    expect(decide({ ...base, elapsedMs: 100_000, ringTimeoutMs: 120_000 }).action).toBe('wait');
  });
});

import { type RoundLogEntry, STOP_REASONS, judgeEntry, sanitizeLog, stopMessage } from '../src/shared/auto-round';
describe('registro del avance automático', () => {
  const entry = (over: Partial<RoundLogEntry> = {}): RoundLogEntry => ({
    at: '15:02:11', mode: 'test', action: 'hangup', reason: 'Sin timbrado', decisionAtMs: 9000, endedBy: 'cut', cause: '', elapsedMs: 14_000,
    talkedMs: null, operatorSpoke: false, verdict: 'dead', maxBurstMs: 0, voicedMs: 5000, energyMs: 9000, toneHz: 425, cycles: 2, sitSeen: false,
    stop: '', trace: '', ...over,
  });

  test('el veredicto compara lo que decidió con cómo terminó de verdad', () => {
    expect(judgeEntry(entry()).grade).toBe('ok');
    expect(judgeEntry(entry({ operatorSpoke: true })).grade).toBe('error'); // habría cortado una conversación
    // el tiempo «hablado» no sirve con esta troncal: sin tu voz no se toma como conversación
    expect(judgeEntry(entry({ endedBy: 'ended', talkedMs: 45_000 })).grade).toBe('ok');
    expect(judgeEntry(entry({ action: 'none', reason: 'Sin decisión', stop: 'no-call' }))).toEqual({ grade: 'dudoso', why: 'Dejó de mirar: no-call' });
    expect(judgeEntry(entry({ elapsedMs: 60_000 })).grade).toBe('dudoso'); // dejaste seguir mucho después
    expect(judgeEntry(entry({ action: 'stay', reason: 'Hablaste vos', elapsedMs: 8000 })).grade).toBe('dudoso');
    expect(judgeEntry(entry({ action: 'next', reason: 'Cortaste la llamada' })).grade).toBe('ok');
    expect(judgeEntry(entry({ action: 'next', reason: 'Cortaste la llamada', operatorSpoke: true })).grade).toBe('error');
    expect(judgeEntry(entry({ action: 'stay', operatorSpoke: true })).grade).toBe('ok');
    expect(judgeEntry(entry({ action: 'none', reason: 'Sin decisión', decisionAtMs: null, elapsedMs: 40_000 })).grade).toBe('dudoso');
    expect(judgeEntry(entry({ action: 'none', reason: 'Sin decisión', decisionAtMs: null, endedBy: 'failed', elapsedMs: 4000 })).grade).toBe('ok');
  });

  test('sanitizeLog descarta lo que no es una entrada y limpia los campos', () => {
    expect(sanitizeLog(null)).toEqual([]);
    const [e] = sanitizeLog([null, 5, { at: '15:02:11extra', action: 'raro', verdict: 'otro', toneHz: 'x', operatorSpoke: 'si' }]);
    expect(e).toMatchObject({ at: '15:02:11', action: 'none', verdict: 'unknown', toneHz: 0, operatorSpoke: false, mode: 'test', endedBy: 'open' });
    expect(sanitizeLog(Array.from({ length: 100 }, () => ({}))).length).toBe(40);
    // las entradas viejas (sin motivo ni traza) siguen leyéndose
    expect(sanitizeLog([{ stop: 'inventado', trace: 'x'.repeat(2000) }])[0]).toMatchObject({ stop: '', trace: 'x'.repeat(600) });
  });

  test('cada motivo de parada tiene su texto (o ninguno a propósito)', () => {
    for (const r of STOP_REASONS) expect(() => stopMessage(r)).not.toThrow();
    expect(stopMessage('no-call')).toContain('Alt+Enter');
    expect(stopMessage('disabled')).toBeNull();
  });
});
