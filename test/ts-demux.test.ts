import { describe, expect, test } from 'bun:test';
import fc from 'fast-check';
import { TsDemuxer, avcCodec, nalTypes } from '../src/shared/ts-demux';

import { VIDEO_PID, flushTail, idr, packets, pes, pframe, stream } from './ts-fixture';

describe('demultiplexor MPEG-TS de H.264', () => {
  const aus = [idr(5000), pframe(700), pframe(40), idr(300), pframe(1200)];

  test('saca cada cuadro entero, con IDR, PTS y códec', () => {
    const d = new TsDemuxer();
    const got = [...d.push(stream(aus)), ...d.push(flushTail)];
    expect(got.slice(0, aus.length).map((a) => [...a.data])).toEqual(aus.map((a) => [...a]));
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
        expect(got.every((a, i) => a.data.length === aus[i]!.length && a.key === [true, false, false, true, false][i])).toBe(true);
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
