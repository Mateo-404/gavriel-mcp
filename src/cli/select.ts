import { closeInput, InputError } from "./io.js";
import * as ui from "./ui.js";

// ── Selector inline (flechas / j k / números / Enter / Esc) ──────────────────
// Inline y no pantalla completa: conserva el scrollback del shell y devuelve un valor limpio (skill tui-design).
export interface Item<T> {
  label: string;
  hint?: string;
  value: T;
}

const CSI = "\x1b[";

export async function select<T>(
  title: string,
  items: readonly Item<T>[],
  opts: { initial?: number; footer?: string; stdin?: NodeJS.ReadStream; out?: NodeJS.WriteStream } = {},
): Promise<T | undefined> {
  if (items.length === 0) return undefined;
  const stdin = opts.stdin ?? process.stdin;
  const out = opts.out ?? process.stderr;
  if (!stdin.isTTY) throw new Error("El menú requiere una terminal interactiva.");
  const p = ui.painter(out);
  const g = ui.glyphs();
  let index = Math.min(Math.max(opts.initial ?? 0, 0), items.length - 1);
  const width = Math.max(...items.map((i) => ui.visibleWidth(i.label)));
  const footer = opts.footer ?? `↑↓ mover ${g.dot} Enter elegir ${g.dot} Esc volver ${g.dot} 1-9 atajo`.replace(/↑↓/, ui.unicodeOn() ? "↑↓" : "up/down");

  const frame = (): string[] => [
    `${p.paint("brand", g.ask, { bold: true })} ${p.bold(title)}`,
    ...items.map((it, i) => {
      const num = i < 9 ? `${i + 1}` : " ";
      const hint = it.hint ? `  ${p.paint("muted", ui.truncate(it.hint, Math.max(10, (out.columns ?? 80) - width - 14)))}` : "";
      return i === index
        ? `  ${p.paint("brand", g.arrow, { bold: true })} ${p.paint("faint", num)} ${p.paint("brand", ui.padLabel(it.label, width), { bold: true })}${hint}`
        : `    ${p.paint("faint", num)} ${ui.padLabel(it.label, width)}${hint}`;
    }),
    p.paint("faint", `  ${footer}`),
  ];

  closeInput(); // un único dueño de stdin: el lector de líneas no puede convivir con el modo raw
  const height = items.length + 2;
  const draw = (first: boolean): void => {
    if (!first) out.write(`${CSI}${height}A${CSI}0J`);
    out.write(`${frame().join("\n")}\n`);
  };
  const hide = `${CSI}?25l`, show = `${CSI}?25h`;
  const onExit = (): void => { out.write(show); };
  process.once("exit", onExit);
  out.write(hide);
  draw(true);

  return new Promise<T | undefined>((resolve, reject) => {
    const finish = (result: T | undefined, err?: Error): void => {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.off("data", onData);
      process.off("exit", onExit);
      out.write(`${CSI}${height}A${CSI}0J${show}`);
      if (err) return reject(err);
      if (result !== undefined) {
        const chosen = items.find((i) => i.value === result);
        out.write(`${p.paint("ok", g.ok, { bold: true })} ${p.bold(title)} ${p.paint("muted", g.arrow)} ${p.paint("brand", chosen?.label ?? "")}\n`);
      }
      resolve(result);
    };
    const onData = (chunk: string): void => {
      const key = chunk;
      if (key === "\u0003") return finish(undefined, new InputError("Cancelado", 130));
      if (key === "\u001b" || key === "q") return finish(undefined);
      if (key === "\r" || key === "\n" || key === " ") return finish(items[index].value);
      if (key === `${CSI}A` || key === "k") index = (index - 1 + items.length) % items.length;
      else if (key === `${CSI}B` || key === "j" || key === "\t") index = (index + 1) % items.length;
      else if (key === `${CSI}H` || key === `${CSI}1~`) index = 0;
      else if (key === `${CSI}F` || key === `${CSI}4~`) index = items.length - 1;
      else if (/^[1-9]$/.test(key) && Number(key) <= items.length) return finish(items[Number(key) - 1].value);
      else return;
      draw(false);
    };
    stdin.setEncoding("utf8");
    stdin.setRawMode(true);
    stdin.resume();
    stdin.on("data", onData);
  });
}
