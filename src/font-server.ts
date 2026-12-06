/** Fondo: entrega a las pestañas de Gavriel los bytes de las tipografías de la extensión (ver shared/font-bytes.ts). */
import { FONT_MESSAGE, bytesToBase64, isFontFile } from './shared/font-bytes';
import { fromGavriel } from './notifications';
import { asRecord } from './shared/schema';

const memory = new Map<string, Promise<string | null>>();

const read = (file: string): Promise<string | null> => {
  let p = memory.get(file);
  if (!p) {
    p = fetch(chrome.runtime.getURL(`fonts/${file}`))
      .then(async (r) => (r.ok ? bytesToBase64(new Uint8Array(await r.arrayBuffer())) : null))
      .catch(() => null);
    memory.set(file, p);
  }
  return p;
};

export function installFontServer(): void {
  chrome.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
    const m = asRecord(message);
    if (m?.type !== FONT_MESSAGE) return false;
    if (!fromGavriel(sender) || !isFontFile(m.file)) {
      sendResponse(null);
      return false;
    }
    void read(m.file).then(sendResponse);
    return true; // respuesta asíncrona
  });
}
