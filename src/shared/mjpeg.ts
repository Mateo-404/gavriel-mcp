/**
 * Lector incremental de MJPEG: cada trozo que llega se mira una sola vez (antes se volvía a recorrer y copiar todo lo
 * pendiente en cada trozo, cuadrático con cuadros de 150 KB en trozos de 16 KB). Un solo búfer que crece al doble y se
 * compacta; solo se copia el cuadro que se va a mandar.
 */
const MAX_PENDING = 3_000_000; // un cuadro roto no crece sin fin

export class MjpegParser {
  private buf = new Uint8Array(256 * 1024);
  private len = 0;
  private scan = 0; // desde dónde falta mirar
  private start = -1; // inicio (FFD8) del cuadro en curso

  /** Agrega un trozo. Con `take`, devuelve una copia del último cuadro completo que cerró en este trozo (si hubo). */
  push(chunk: Uint8Array, take: boolean): Uint8Array | null {
    if (this.len + chunk.length > this.buf.length) {
      const next = new Uint8Array(Math.max(this.buf.length * 2, this.len + chunk.length));
      next.set(this.buf.subarray(0, this.len));
      this.buf = next;
    }
    this.buf.set(chunk, this.len);
    this.len += chunk.length;
    const b = this.buf;
    let lastS = -1;
    let lastE = -1;
    let i = this.scan;
    const end = this.len - 1;
    while (i < end) {
      i = b.indexOf(0xff, i);
      if (i < 0 || i >= end) break;
      const m = b[i + 1];
      if (m === 0xd8 && this.start < 0) {
        this.start = i;
        i += 2;
      } else if (m === 0xd9 && this.start >= 0) {
        lastS = this.start;
        lastE = i + 2;
        this.start = -1;
        i += 2;
      } else i++;
    }
    const frame = take && lastS >= 0 ? b.slice(lastS, lastE) : null;
    // Compactar: lo anterior al cuadro en curso ya no sirve. Si no hay cuadro en curso, solo puede servir el último byte (FF).
    const keepFrom = this.start >= 0 ? this.start : Math.max(Math.min(i, this.len), this.len - 1);
    if (this.len - keepFrom > MAX_PENDING) {
      this.len = 0;
      this.scan = 0;
      this.start = -1;
      return frame;
    }
    b.copyWithin(0, keepFrom, this.len);
    this.len -= keepFrom;
    this.scan = Math.max(0, Math.min(i, end) - keepFrom);
    if (this.start >= 0) this.start -= keepFrom;
    return frame;
  }
}
