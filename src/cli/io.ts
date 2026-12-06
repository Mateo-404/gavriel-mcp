import { createInterface, type Interface } from "node:readline";

// Error de entrada: exitCode 130 si fue Ctrl-C, 1 si se cerró stdin (EOF).
export class InputError extends Error {
  readonly exitCode: number;
  constructor(message: string, exitCode: number) {
    super(message);
    this.exitCode = exitCode;
  }
}

// Un único lector compartido: con stdin por pipe, un readline por pregunta pierde las líneas ya bufferizadas.
let rl: Interface | undefined;
let ended = false;
const buffered: string[] = [];
const waiters: { resolve: (l: string) => void; reject: (e: Error) => void }[] = [];

function failAll(err: Error): void {
  for (const w of waiters.splice(0)) w.reject(err);
}

function reader(): Interface {
  if (rl) return rl;
  ended = false;
  const r = createInterface({ input: process.stdin, output: process.stderr, terminal: Boolean(process.stdin.isTTY) });
  r.on("line", (l) => {
    const w = waiters.shift();
    if (w) w.resolve(l);
    else buffered.push(l);
  });
  r.on("close", () => {
    ended = true;
    failAll(new InputError("Entrada cerrada", 1));
  });
  r.on("SIGINT", () => failAll(new InputError("Cancelado", 130)));
  rl = r;
  return r;
}

// Cierra el lector (idempotente). release=true al salir del CLI para no retener el proceso.
export function closeInput(release = false): void {
  if (rl) {
    rl.removeAllListeners();
    rl.close();
    rl = undefined;
  }
  ended = false;
  buffered.length = 0;
  for (const w of waiters.splice(0)) w.reject(new InputError("Entrada cerrada", 1));
  try { if (process.stdin.isTTY) process.stdin.setRawMode(false); } catch { /* ignore */ }
  try { process.stdin.pause(); } catch { /* ignore */ }
  if (release) {
    // En TTY el handle de stdin puede mantener vivo el event loop; soltarlo al salir.
    try { (process.stdin as NodeJS.ReadStream & { unref?: () => void }).unref?.(); } catch { /* ignore */ }
    try { process.stdin.destroy(); } catch { /* ignore */ }
  }
}

export function ask(question: string): Promise<string> {
  const r = reader();
  if (buffered.length > 0) {
    process.stderr.write(question);
    return Promise.resolve((buffered.shift() as string).trim());
  }
  if (ended) return Promise.reject(new InputError("Entrada cerrada", 1));
  return new Promise((resolve, reject) => {
    waiters.push({ resolve: (l) => resolve(l.trim()), reject });
    r.setPrompt(question);
    r.prompt();
  });
}

export async function confirm(question: string): Promise<boolean> {
  return /^(s|si|sí|y|yes)$/i.test(await ask(`${question} [s/N] `));
}

const CR = "\r";
const LF = "\n";
const CTRL_C = "\u0003";
const DEL = "\u007f";
const BS = "\b";

// Entrada sin eco (password, semilla). Sin TTY (pipe) lee del mismo lector compartido (el prompt va a stderr).
export function askHidden(question: string, stdin: NodeJS.ReadStream = process.stdin, output: NodeJS.WriteStream = process.stderr): Promise<string> {
  if (!stdin.isTTY) return ask(question);
  // En TTY usamos raw mode: cerramos el lector readline compartido para evitar eco/mezcla.
  closeInput();
  return new Promise((resolve, reject) => {
    output.write(question);
    let buf = "";
    let finished = false;
    let escapeBuf = "";
    const cleanup = (): void => {
      if (finished) return;
      finished = true;
      stdin.removeListener("data", onData);
      stdin.removeListener("end", onEnd);
      stdin.removeListener("close", onClose);
    };
    const finishOk = (): void => {
      cleanup();
      try {
        stdin.setRawMode(false);
      } catch {
        // ignore
      }
      try {
        stdin.pause();
      } catch {
        // ignore
      }
      output.write(LF);
    };
    const rejectWith = (e: Error): void => {
      cleanup();
      try {
        stdin.setRawMode(false);
      } catch {
        // ignore
      }
      try {
        stdin.pause();
      } catch {
        // ignore
      }
      output.write(LF);
      reject(e);
    };
    const onEnd = (): void => rejectWith(new InputError("Entrada cerrada", 1));
    const onClose = (): void => rejectWith(new InputError("Entrada cerrada", 1));
    const onData = (chunk: string): void => {
      for (let i = 0; i < chunk.length; i++) {
        const c = chunk[i]!;
        if (escapeBuf !== "") {
          if (escapeBuf === "\u001b") {
            // CSI (ESC [) o SS3 (ESC O); otro: descartar ESC+c
            escapeBuf = (c === "[" || c === "O") ? `\u001b${c}` : "";
            continue;
          }
          if (escapeBuf === "\u001bO") { escapeBuf = ""; continue; } // SS3: consume 1 char final
          // CSI: consume hasta byte final @..~
          if ((c >= "@" && c <= "~") || escapeBuf.length > 12) escapeBuf = "";
          continue;
        }
        if (c === "\u001b") {
          escapeBuf = "\u001b";
          continue;
        }
        if (c === CR || c === LF) {
          const out = buf.trim();
          finishOk();
          return resolve(out);
        }
        if (c === CTRL_C) {
          return rejectWith(new InputError("Cancelado", 130));
        }
        if (c === DEL || c === BS) {
          if (buf.length > 0) {
            buf = buf.slice(0, -1);
            output.write("\b \b");
          }
          continue;
        }
        if (c >= " " && c !== "\u007f") {
          buf += c;
          output.write("*");
        }
        // Otros controles se ignoran.
      }
    };
    stdin.on("end", onEnd);
    stdin.on("close", onClose);
    stdin.setEncoding("utf8");
    try {
      stdin.setRawMode(true);
      stdin.resume();
    } catch (e) {
      cleanup();
      output.write(LF);
      reject(e instanceof Error ? e : new Error(String(e)));
      return;
    }
    stdin.on("data", onData);
  });
}

export function printJson(v: unknown): void {
  console.log(JSON.stringify(v, null, 2));
}

export function rowsOf(data: unknown): Record<string, unknown>[] {
  const d = data as { data?: unknown; items?: unknown; rows?: unknown } | unknown[];
  const arr = Array.isArray(d) ? d : (d?.data ?? d?.items ?? d?.rows);
  return Array.isArray(arr) ? (arr as Record<string, unknown>[]) : [];
}

// Tabla con las primeras columnas escalares cortas del primer registro.
export function printTable(rows: Record<string, unknown>[]): void {
  if (rows.length === 0) return console.log("(sin resultados)");
  const cols = Object.entries(rows[0])
    .filter(([, v]) => v === null || ["string", "number", "boolean"].includes(typeof v))
    .map(([k]) => k)
    .slice(0, 6);
  const cell = (v: unknown): string => String(v ?? "").replace(/\s+/g, " ").slice(0, 40);
  const width = cols.map((c) => Math.max(c.length, ...rows.map((r) => cell(r[c]).length)));
  const line = (vals: string[]): string => vals.map((v, i) => v.padEnd(width[i])).join("  ");
  console.log(line(cols));
  for (const r of rows) console.log(line(cols.map((c) => cell(r[c]))));
}
