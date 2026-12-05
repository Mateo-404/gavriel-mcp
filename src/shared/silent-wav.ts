/**
 * Un WAV de silencio (0,1 s, 8 kHz, 8 bits, mono; 844 bytes) para los sonidos silenciados de Gavriel.
 *
 * Gavriel crea `new Audio('/sounds/alarm.mp3')` en cada repetición de la alarma. Si el archivo se bloquea en la red, el
 * audio falla y Gavriel deja dos errores en la consola cada vez. Con esta fuente no hay pedido ni error: el audio carga,
 * «suena» en silencio y termina con un `ended` normal (ver content/mute.ts).
 */
export function silentWav(samples = 800, rate = 8000): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(44 + samples);
  const view = new DataView(bytes.buffer);
  const ascii = (at: number, text: string): void => {
    for (let i = 0; i < text.length; i++) bytes[at + i] = text.charCodeAt(i);
  };
  ascii(0, 'RIFF');
  view.setUint32(4, 36 + samples, true);
  ascii(8, 'WAVE');
  ascii(12, 'fmt ');
  view.setUint32(16, 16, true); // tamaño del bloque fmt
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, rate, true);
  view.setUint32(28, rate, true); // bytes por segundo (8 bits, mono)
  view.setUint16(32, 1, true); // bytes por muestra
  view.setUint16(34, 8, true); // bits por muestra
  ascii(36, 'data');
  view.setUint32(40, samples, true);
  bytes.fill(128, 44); // 128 = silencio en PCM de 8 bits
  return bytes;
}
