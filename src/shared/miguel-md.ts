/**
 * Markdown de la bitácora y los mensajes de Miguel, en tokens para armar el DOM sin innerHTML (nada del texto se interpreta
 * como HTML). Lo que usa Miguel (src/markdown.js y el contrato de mensajes2, leídos el 13/12/2026):
 *  - bloques: `## título`, `- ítem`, `- [ ]`/`- [x]` tareas, línea vacía;
 *  - en línea: `**negrita**`, `~~tachado~~`, chips `[[tipo:valor]]` (persona, fecha, estado, etiqueta, cuenta) y
 *    `<span style="color:…">texto</span>` del editor visual, del que se queda solo el texto.
 */

export type Inline = { t: 'text' | 'b' | 's'; v: string } | { t: 'chip'; tipo: string; v: string };
export type Block = { t: 'h'; c: Inline[] } | { t: 'li'; c: Inline[]; tarea?: boolean; hecha?: boolean; line?: number } | { t: 'p'; c: Inline[] } | { t: 'gap' };

const CHIP_TIPOS = new Set(['persona', 'fecha', 'estado', 'etiqueta', 'cuenta']);

/** Saca las etiquetas HTML (Miguel solo mete <span style> de color); el texto queda. */
const stripTags = (s: string): string => s.replace(/<\/?span\b[^>]*>/gi, '').replace(/<br\s*\/?>/gi, ' ');

export function parseInline(raw: string): Inline[] {
  const s = stripTags(raw);
  const out: Inline[] = [];
  const re = /\*\*(.+?)\*\*|~~(.+?)~~|\[\[([a-z]+):([^\]\n]{1,500})\]\]/g;
  let last = 0;
  for (let m = re.exec(s); m; m = re.exec(s)) {
    if (m.index > last) out.push({ t: 'text', v: s.slice(last, m.index) });
    if (m[1] !== undefined) out.push({ t: 'b', v: m[1] });
    else if (m[2] !== undefined) out.push({ t: 's', v: m[2] });
    else if (CHIP_TIPOS.has(m[3]!)) out.push({ t: 'chip', tipo: m[3]!, v: m[4]! });
    else out.push({ t: 'text', v: m[0] }); // tipo desconocido: texto tal cual (como Miguel)
    last = re.lastIndex;
  }
  if (last < s.length) out.push({ t: 'text', v: s.slice(last) });
  return out;
}

/** Marca o desmarca la tarea de esa línea del Markdown (`- [ ]` ↔ `- [x]`); si la línea no es una tarea, no cambia nada. */
export function toggleTask(md: string, line: number): string {
  const lines = md.split('\n');
  const l = lines[line];
  if (l === undefined) return md;
  lines[line] = l.replace(/^(\s*[-*]\s+)\[( |x|X)\]/, (_, pre: string, mark: string) => `${pre}[${mark === ' ' ? 'x' : ' '}]`);
  return lines.join('\n');
}

export function parseBlocks(md: string): Block[] {
  const out: Block[] = [];
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  for (const [at, line] of lines.entries()) {
    const l = line.trimEnd();
    let m: RegExpExecArray | null;
    if (!l.trim()) {
      if (out.at(-1)?.t !== 'gap') out.push({ t: 'gap' });
    } else if ((m = /^#{1,6}\s+(.*)$/.exec(l))) out.push({ t: 'h', c: parseInline(m[1]!) });
    else if ((m = /^\s*[-*]\s+\[( |x|X)\]\s*(.*)$/.exec(l))) out.push({ t: 'li', c: parseInline(m[2]!), tarea: true, hecha: m[1] !== ' ', line: at });
    else if ((m = /^\s*[-*](?:\s+(.*))?$/.exec(l))) {
      if (m[1]?.trim()) out.push({ t: 'li', c: parseInline(m[1]) }); // «-» solo: renglón vacío de la plantilla
    } else out.push({ t: 'p', c: parseInline(l) });
  }
  while (out[0]?.t === 'gap') out.shift();
  while (out.at(-1)?.t === 'gap') out.pop();
  return out;
}

/** Texto que muestra un chip, como Miguel: «@ana», «#tag», «Cuenta 1234», la fecha o el estado. */
export function chipText(tipo: string, v: string): string {
  if (tipo === 'persona') return `@${v}`;
  if (tipo === 'cuenta') return `Cuenta ${v}`;
  if (tipo === 'estado') return v.replace(/-/g, ' ');
  if (tipo === 'etiqueta') return `#${v}`;
  return v; // fecha: el valor
}
