/**
 * Formato de WhatsApp para la vista previa de los mensajes: *negrita*, _cursiva_, ~tachado~.
 * Solo para mostrar: lo que se copia sigue siendo el texto con los símbolos (así WhatsApp lo formatea al pegar).
 * Reglas de WhatsApp: el símbolo de apertura va al principio o después de un espacio/puntuación y pegado a una letra;
 * el de cierre, pegado a una letra y seguido de espacio, puntuación o fin. «**» (dato que falta) queda tal cual.
 */
export type WaStyle = 'b' | 'i' | 's';
export interface WaSpan {
  text: string;
  styles: WaStyle[];
}

const MARKS: Record<string, WaStyle> = { '*': 'b', _: 'i', '~': 's' };
const OPEN_BEFORE = /[\s([{"'¿¡•\-–—:.,;]/u;
const CLOSE_AFTER = /[\s)\]}"'.,;:!?¡¿…\-–—]/u;

/** Parte una línea en tramos con sus estilos (anidados permitidos, como en WhatsApp). */
export function parseWaLine(line: string): WaSpan[] {
  const out: WaSpan[] = [];
  const push = (text: string, styles: WaStyle[]): void => {
    if (!text) return;
    const last = out[out.length - 1];
    if (last && last.styles.join() === styles.join()) last.text += text;
    else out.push({ text, styles: [...styles] });
  };
  const walk = (s: string, styles: WaStyle[]): void => {
    let i = 0;
    let plain = '';
    while (i < s.length) {
      const ch = s[i]!;
      const style = MARKS[ch];
      const prev = i === 0 ? ' ' : s[i - 1]!;
      const next = s[i + 1];
      if (style && !styles.includes(style) && OPEN_BEFORE.test(prev) && next !== undefined && !/\s/u.test(next) && next !== ch) {
        // buscar el cierre: mismo símbolo, pegado a algo que no es espacio, seguido de separador o fin
        let j = i + 2;
        let end = -1;
        while (j < s.length) {
          if (s[j] === ch && !/\s/u.test(s[j - 1]!) && (j + 1 >= s.length || CLOSE_AFTER.test(s[j + 1]!))) {
            end = j;
            break;
          }
          j++;
        }
        if (end > i + 1) {
          push(plain, styles);
          plain = '';
          walk(s.slice(i + 1, end), [...styles, style]);
          i = end + 1;
          continue;
        }
      }
      plain += ch;
      i++;
    }
    push(plain, styles);
  };
  walk(line, []);
  return out;
}

/** Pinta el texto con formato dentro de `box` (solo nodos de texto y <b>/<i>/<s>: nada de HTML del texto). */
export function renderWa(box: HTMLElement, text: string): void {
  const doc = box.ownerDocument;
  box.replaceChildren();
  text.split('\n').forEach((line, n) => {
    if (n > 0) box.append(doc.createElement('br'));
    for (const span of parseWaLine(line)) {
      for (const piece of span.text.split(/(\*\*)/)) {
        if (!piece) continue;
        let node: Node = doc.createTextNode(piece);
        if (piece === '**') {
          // dato que falta: resaltado para completarlo antes de mandar
          const hole = doc.createElement('mark');
          hole.className = 'gv-wa-hole';
          hole.append(node);
          node = hole;
        }
        for (const style of [...span.styles].reverse()) {
          const el = doc.createElement(style);
          el.append(node);
          node = el;
        }
        box.append(node);
      }
    }
  });
}
