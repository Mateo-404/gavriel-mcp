/**
 * Demultiplexor MPEG-TS mínimo para el video H.264 de Miguel (`?fmt=ts`, el mismo que usa su app operador con mpegts.js).
 *
 * Saca del flujo TS los «access units» H.264 (un cuadro cada uno, en Annex B) para dárselos a `VideoDecoder` (WebCodecs,
 * decodificación por hardware). Solo lo necesario: PAT → PMT → la primera pista H.264 (stream_type 0x1b) → PES. El audio,
 * otras pistas y H.265 se ignoran (Miguel ya recodifica H.265 a H.264 porque el navegador no lo reproduce).
 *
 * Tolera cortes en cualquier byte (los pedazos de `fetch` no respetan los paquetes de 188) y basura entre paquetes
 * (se resincroniza con el byte 0x47).
 */
const PACKET = 188;
const SYNC = 0x47;
const MAX_PES = 4_000_000; // un cuadro clave 1080p con mucha calidad no llega ni a 1 MB: más es basura

export interface AccessUnit {
  /** El cuadro en Annex B (00 00 01 + NAL…). */
  data: Uint8Array;
  /** ¿Tiene un IDR (NAL 5)? El decodificador solo puede arrancar en uno de estos. */
  key: boolean;
  /** PTS en microsegundos (o null si el PES no lo trae). */
  pts: number | null;
}

/** Código de `VideoDecoder.configure` a partir del SPS («avc1.64001f»). */
export const avcCodec = (sps: Uint8Array): string =>
  `avc1.${[sps[1], sps[2], sps[3]].map((b) => (b ?? 0).toString(16).padStart(2, '0')).join('')}`;

/** Tipos de NAL de un cuadro Annex B (con códigos de inicio de 3 o 4 bytes). */
export function nalTypes(data: Uint8Array): { types: number[]; sps: Uint8Array | null } {
  const types: number[] = [];
  let sps: Uint8Array | null = null;
  const n = data.length;
  for (let i = 0; i + 3 < n; i++) {
    if (data[i] !== 0 || data[i + 1] !== 0 || data[i + 2] !== 1) continue;
    const start = i + 3;
    const type = (data[start] ?? 0) & 0x1f;
    types.push(type);
    if (type === 7 && !sps) {
      let end = start;
      while (end + 2 < n && !(data[end] === 0 && data[end + 1] === 0 && (data[end + 2] === 1 || data[end + 2] === 0))) end++;
      sps = data.subarray(start, end + 2 < n ? end : n);
    }
    i = start;
  }
  return { types, sps };
}

/** Los NAL SPS (7) y PPS (8) de un cuadro, con código de inicio de 4 bytes; null si no trae SPS. */
export function paramSets(data: Uint8Array): Uint8Array | null {
  const parts: Uint8Array[] = [];
  const n = data.length;
  let hasSps = false;
  for (let i = 0; i + 3 < n; i++) {
    if (data[i] !== 0 || data[i + 1] !== 0 || data[i + 2] !== 1) continue;
    const start = i + 3;
    const type = (data[start] ?? 0) & 0x1f;
    let end = start + 1;
    while (end + 2 < n && !(data[end] === 0 && data[end + 1] === 0 && (data[end + 2] === 1 || data[end + 2] === 0))) end++;
    if (end + 2 >= n) end = n;
    if (type === 7 || type === 8) {
      hasSps ||= type === 7;
      parts.push(new Uint8Array([0, 0, 0, 1]), data.subarray(start, end));
    }
    i = end - 1;
  }
  if (!hasSps) return null;
  const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  let o = 0;
  for (const p of parts) (out.set(p, o), (o += p.length));
  return out;
}

/** NAL que no hacen falta para mostrar la imagen: SEI (6, Hikvision mete datos privados de la marca), delimitador (9) y relleno (12). */
const UNUSED_NALS = new Set([6, 9, 12]);

/**
 * Saca los NAL que el decodificador no necesita (menos bytes por el puerto y para decodificar). Si no hay ninguno, devuelve
 * el mismo arreglo sin copiar.
 */
export function dropUnusedNals(data: Uint8Array): Uint8Array {
  const n = data.length;
  const keep: [number, number][] = [];
  let found = false;
  let cur = -1;
  for (let i = 0; i + 3 < n; i++) {
    if (data[i] !== 0 || data[i + 1] !== 0 || data[i + 2] !== 1) continue;
    const begin = i > 0 && data[i - 1] === 0 ? i - 1 : i; // código de inicio de 4 bytes
    if (cur >= 0) keep.push([cur, begin]);
    const unused = UNUSED_NALS.has((data[i + 3] ?? 0) & 0x1f);
    found ||= unused;
    cur = unused ? -1 : begin;
    i += 3;
  }
  if (!found) return data;
  if (cur >= 0) keep.push([cur, n]);
  const out = new Uint8Array(keep.reduce((a, [x, y]) => a + y - x, 0));
  let o = 0;
  for (const [x, y] of keep) (out.set(data.subarray(x, y), o), (o += y - x));
  return out;
}

export class TsDemuxer {
  private rest = new Uint8Array(0);
  private pmtPid = -1;
  private videoPid = -1;
  private pes: Uint8Array[] = [];
  private pesSize = 0;
  /** Último código de códec visto en un SPS. */
  codec: string | null = null;
  /** SPS + PPS del último cuadro que los trajo: Hik-Partner Pro los manda solo al principio. */
  private params: Uint8Array | null = null;

  /** Agrega bytes del flujo y devuelve los cuadros que se completaron. */
  push(chunk: Uint8Array): AccessUnit[] {
    let buf: Uint8Array;
    if (this.rest.length) {
      buf = new Uint8Array(this.rest.length + chunk.length);
      buf.set(this.rest);
      buf.set(chunk, this.rest.length);
    } else buf = chunk;
    const out: AccessUnit[] = [];
    let i = 0;
    while (i + PACKET <= buf.length) {
      if (buf[i] !== SYNC) {
        i++; // resincronizar
        continue;
      }
      this.packet(buf.subarray(i, i + PACKET), out);
      i += PACKET;
    }
    this.rest = buf.slice(i);
    return out;
  }

  private packet(p: Uint8Array, out: AccessUnit[]): void {
    const b1 = p[1] ?? 0;
    const pid = ((b1 & 0x1f) << 8) | (p[2] ?? 0);
    const start = (b1 & 0x40) !== 0;
    const afc = ((p[3] ?? 0) >> 4) & 3;
    if (!(afc & 1)) return; // sin datos
    let off = 4;
    if (afc & 2) off += 1 + (p[4] ?? 0);
    if (off >= PACKET) return;
    const payload = p.subarray(off);
    if (pid === 0) {
      if (start) this.pat(payload);
    } else if (pid === this.pmtPid) {
      if (start) this.pmt(payload);
    } else if (pid === this.videoPid) {
      if (start) {
        this.flush(out);
        this.pes = [payload.slice()];
        this.pesSize = payload.length;
      } else if (this.pes.length) {
        this.pesSize += payload.length;
        if (this.pesSize > MAX_PES) {
          this.pes = [];
          this.pesSize = 0;
        } else this.pes.push(payload.slice());
      }
    }
  }

  /** Sección PSI (salta el pointer_field) y su largo útil. */
  private section(payload: Uint8Array): Uint8Array | null {
    const s = payload.subarray(1 + (payload[0] ?? 0));
    if (s.length < 3) return null;
    const len = (((s[1] ?? 0) & 0x0f) << 8) | (s[2] ?? 0);
    return s.subarray(0, Math.min(s.length, 3 + len));
  }

  private pat(payload: Uint8Array): void {
    const s = this.section(payload);
    if (!s || s[0] !== 0x00) return;
    for (let i = 8; i + 4 <= s.length - 4; i += 4) {
      const program = ((s[i] ?? 0) << 8) | (s[i + 1] ?? 0);
      if (program === 0) continue; // red, no programa
      this.pmtPid = (((s[i + 2] ?? 0) & 0x1f) << 8) | (s[i + 3] ?? 0);
      return;
    }
  }

  private pmt(payload: Uint8Array): void {
    const s = this.section(payload);
    if (!s || s[0] !== 0x02) return;
    const infoLen = (((s[10] ?? 0) & 0x0f) << 8) | (s[11] ?? 0);
    for (let i = 12 + infoLen; i + 5 <= s.length - 4; ) {
      const type = s[i] ?? 0;
      const pid = (((s[i + 1] ?? 0) & 0x1f) << 8) | (s[i + 2] ?? 0);
      const esLen = (((s[i + 3] ?? 0) & 0x0f) << 8) | (s[i + 4] ?? 0);
      if (type === 0x1b) {
        if (this.videoPid !== pid) {
          this.videoPid = pid;
          this.pes = [];
          this.pesSize = 0;
        }
        return;
      }
      i += 5 + esLen;
    }
  }

  private flush(out: AccessUnit[]): void {
    if (!this.pes.length) return;
    const pes = new Uint8Array(this.pesSize);
    let o = 0;
    for (const part of this.pes) {
      pes.set(part, o);
      o += part.length;
    }
    this.pes = [];
    this.pesSize = 0;
    if (pes.length < 9 || pes[0] !== 0 || pes[1] !== 0 || pes[2] !== 1) return;
    const flags = pes[7] ?? 0;
    const headerLen = pes[8] ?? 0;
    let pts: number | null = null;
    if (flags & 0x80 && pes.length >= 14) {
      const b = (k: number): number => pes[9 + k] ?? 0;
      // 33 bits a 90 kHz (con números normales: no entra en un entero de 32 bits)
      const ticks = ((b(0) >> 1) & 0x07) * 2 ** 30 + (b(1) << 22) + ((b(2) >> 1) << 15) + (b(3) << 7) + (b(4) >> 1);
      pts = Math.round((ticks * 1000) / 90);
    }
    let data = dropUnusedNals(pes.subarray(9 + headerLen));
    if (!data.length) return;
    const { types, sps } = nalTypes(data);
    if (sps && sps.length >= 4) {
      this.codec = avcCodec(sps);
      this.params = paramSets(data);
    }
    const key = types.includes(5);
    // Cuadro clave sin SPS/PPS: se le agregan los últimos, para que quien se suma tarde (otra pestaña, reabrir la pared)
    // pueda arrancar ahí; sin ellos el decodificador da EncodingError.
    if (key && !types.includes(7) && this.params) {
      const joined = new Uint8Array(this.params.length + data.length);
      joined.set(this.params);
      joined.set(data, this.params.length);
      data = joined;
    }
    out.push({ data, key, pts });
  }
}
