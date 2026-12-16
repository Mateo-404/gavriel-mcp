/** Muxer MPEG-TS de juguete para las pruebas: PAT + PMT + PES de H.264 en paquetes de 188. */
const PMT_PID = 0x1000;
const VIDEO_PID = 0x100;
export function packets(pid: number, payload: Uint8Array, startFlag = true): Uint8Array[] {
  const out: Uint8Array[] = [];
  for (let off = 0, first = true; off < payload.length || first; first = false) {
    const p = new Uint8Array(188).fill(0xff);
    p[0] = 0x47;
    p[1] = (first && startFlag ? 0x40 : 0) | ((pid >> 8) & 0x1f);
    p[2] = pid & 0xff;
    const room = 184;
    const take = Math.min(room, payload.length - off);
    if (take < room) {
      // relleno con campo de adaptación para que los datos terminen justo al final
      const af = room - take - 1;
      p[3] = 0x30;
      p[4] = af;
      if (af > 0) p[5] = 0;
      p.set(payload.subarray(off, off + take), 4 + 1 + af);
    } else {
      p[3] = 0x10;
      p.set(payload.subarray(off, off + take), 4);
    }
    off += take;
    out.push(p);
  }
  return out;
}
const psi = (table: number[]): Uint8Array => new Uint8Array([0, ...table, 0, 0, 0, 0]); // pointer_field + sección + CRC falso
const pat = psi([0x00, 0xb0, 13, 0, 1, 0xc1, 0, 0, 0, 1, 0xe0 | (PMT_PID >> 8), PMT_PID & 0xff]);
const pmt = psi([0x02, 0xb0, 23, 0, 1, 0xc1, 0, 0, 0xe0 | (VIDEO_PID >> 8), VIDEO_PID & 0xff, 0xf0, 0, 0x0f, 0xe1, 0x01, 0xf0, 0, 0x1b, 0xe0 | (VIDEO_PID >> 8), VIDEO_PID & 0xff, 0xf0, 0]);
export function pes(au: Uint8Array, pts90k: number): Uint8Array {
  const h = new Uint8Array([0, 0, 1, 0xe0, 0, 0, 0x80, 0x80, 5, 0x21 | ((pts90k / 2 ** 29) & 0x0e), (pts90k >> 22) & 0xff, ((pts90k >> 14) & 0xfe) | 1, (pts90k >> 7) & 0xff, ((pts90k << 1) & 0xfe) | 1]);
  const out = new Uint8Array(h.length + au.length);
  out.set(h);
  out.set(au, h.length);
  return out;
}
const SPS = [0x67, 0x64, 0x00, 0x1f, 0xac, 0xd9];
export const idr = (n: number): Uint8Array => new Uint8Array([0, 0, 0, 1, 0x09, 0xf0, 0, 0, 0, 1, ...SPS, 0, 0, 1, 0x68, 0xeb, 0, 0, 1, 0x65, ...Array.from({ length: n }, (_, i) => (i % 250) + 1)]);
export const pframe = (n: number): Uint8Array => new Uint8Array([0, 0, 0, 1, 0x09, 0xf0, 0, 0, 1, 0x41, ...Array.from({ length: n }, (_, i) => (i % 200) + 3)]);
export function stream(aus: Uint8Array[]): Uint8Array {
  const parts = [...packets(0, pat), ...packets(PMT_PID, pmt), ...aus.flatMap((au, i) => packets(VIDEO_PID, pes(au, 3000 * i)))];
  const all = new Uint8Array(parts.length * 188);
  parts.forEach((p, i) => all.set(p, i * 188));
  return all;
}
export const flushTail = new Uint8Array(packets(VIDEO_PID, pes(new Uint8Array([0, 0, 1, 0x09, 0xf0]), 0))[0]!); // un PES nuevo cierra el anterior

export { VIDEO_PID };
/** Cuadro clave sin SPS/PPS (Hik-Partner Pro los manda solo al principio de la transmisión). */
export const bareIdr = (n: number): Uint8Array => new Uint8Array([0, 0, 0, 1, 0x09, 0xf0, 0, 0, 1, 0x65, ...Array.from({ length: n }, (_, i) => (i % 250) + 1)]);
