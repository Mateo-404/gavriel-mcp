import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import { TsDemuxer, avcCodec, dropUnusedNals, nalTypes, paramSets } from '../src/shared/ts-demux';

import { VIDEO_PID, bareIdr, flushTail, idr, packets, pes, pframe, stream } from './ts-fixture';

describe('demultiplexor MPEG-TS de H.264', () => {
  const aus = [idr(5000), pframe(700), pframe(40), idr(300), pframe(1200)];

  test('saca cada cuadro entero, con IDR, PTS y códec', () => {
    const d = new TsDemuxer();
    const got = [...d.push(stream(aus)), ...d.push(flushTail)];
    expect(got.slice(0, aus.length).map((a) => [...a.data])).toEqual(aus.map((a) => [...dropUnusedNals(a)]));
    expect(got.slice(0, aus.length).map((a) => a.key)).toEqual([true, false, false, true, false]);
    expect(got[2]!.pts).toBe(Math.round((6000 * 1000) / 90));
    expect(d.codec).toBe('avc1.64001f');
  });

  test('propiedad: cortado en cualquier lugar (y con basura delante) da los mismos cuadros', () => {
    const whole = stream(aus);
    fc.assert(
      fc.property(fc.array(fc.integer({ min: 1, max: whole.length - 1 }), { maxLength: 30 }), fc.uint8Array({ maxLength: 50 }), (cuts, junk) => {
        const d = new TsDemuxer();
        const data = new Uint8Array(junk.filter((b) => b !== 0x47).length + whole.length);
        const clean = junk.filter((b) => b !== 0x47);
        data.set(clean);
        data.set(whole, clean.length);
        const points = [...new Set(cuts.map((c) => c + clean.length))].sort((a, b) => a - b);
        const got = [];
        let prev = 0;
        for (const c of [...points, data.length]) {
          got.push(...d.push(data.subarray(prev, c)));
          prev = c;
        }
        got.push(...d.push(flushTail));
        expect(got.length).toBe(aus.length);
        expect(got.every((a, i) => a.data.length === dropUnusedNals(aus[i]!).length && a.key === [true, false, false, true, false][i])).toBe(true);
      }),
      { numRuns: 200 },
    );
  });

  test('sin PAT/PMT no inventa cuadros; utilitarios', () => {
    const d = new TsDemuxer();
    const onlyVideo = packets(VIDEO_PID, pes(idr(10), 0));
    for (const p of onlyVideo) expect(d.push(p)).toEqual([]);
    expect(avcCodec(new Uint8Array([0x67, 0x42, 0xc0, 0x1e]))).toBe('avc1.42c01e');
    expect(nalTypes(idr(4)).types).toEqual([9, 7, 8, 5]);
  });
});

describe('SPS/PPS en los cuadros clave', () => {
  test('un cuadro clave sin SPS/PPS sale con los últimos vistos: quien se suma tarde puede decodificar desde ahí', () => {
    const d = new TsDemuxer();
    const out = [...d.push(stream([idr(40), pframe(10), bareIdr(40), pframe(10)])), ...d.push(flushTail)];
    expect(out.map((a) => a.key)).toEqual([true, false, true, false]);
    const late = out[2]!;
    expect(nalTypes(late.data).types.slice(0, 3)).toEqual([7, 8, 5]); // SPS, PPS y después el cuadro original (sin el delimitador, que no se usa)
    expect(nalTypes(late.data).types).toContain(5);
    expect(nalTypes(out[0]!.data).types.filter((t) => t === 7)).toHaveLength(1); // al que ya los traía no se le agrega nada
  });
  test('paramSets: SPS y PPS con código de inicio; null sin SPS', () => {
    const p = paramSets(idr(10))!;
    expect(nalTypes(p).types).toEqual([7, 8]);
    expect([...p.subarray(0, 4)]).toEqual([0, 0, 0, 1]);
    expect(paramSets(bareIdr(10))).toBeNull();
  });
});

describe('NAL que no se usan', () => {
  test('dropUnusedNals saca SEI (6), delimitador (9) y relleno (12) y deja el resto igual', () => {
    const withSei = new Uint8Array([0, 0, 0, 1, 0x09, 0xf0, 0, 0, 0, 1, 0x06, 5, 1, 2, 0x80, 0, 0, 1, 0x65, 7, 7, 7]);
    const out = dropUnusedNals(withSei);
    expect(nalTypes(out).types).toEqual([5]);
    expect([...out]).toEqual([0, 0, 1, 0x65, 7, 7, 7]);
    const plain = new Uint8Array([0, 0, 0, 1, 0x67, 1, 2, 3, 0, 0, 1, 0x65, 9, 9]);
    expect(dropUnusedNals(plain)).toBe(plain); // nada que sacar: el mismo arreglo, sin copiar
  });
});
