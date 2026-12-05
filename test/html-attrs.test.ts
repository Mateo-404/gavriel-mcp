import { describe, expect, test } from 'bun:test';
import { Glob } from 'bun';
import { ALL_ATTRS } from '../src/shared/html-attrs';

const NAME = /data-g(?:v|avriel)-[a-z][a-z-]*[a-z]/g;

async function scan(pattern: string): Promise<{ file: string; text: string }[]> {
  const out: { file: string; text: string }[] = [];
  for await (const file of new Glob(pattern).scan('.')) out.push({ file, text: await Bun.file(file).text() });
  return out;
}

describe('atributos data-gv: un solo registro (shared/html-attrs.ts)', () => {
  test('el código, el CSS y el HTML solo usan nombres registrados (un error de tipeo falla acá, no en silencio)', async () => {
    const files = [...(await scan('src/**/*.ts')), ...(await scan('static/**/*.css')), ...(await scan('static/**/*.html'))];
    const unknown: string[] = [];
    for (const { file, text } of files) for (const name of text.match(NAME) ?? []) if (!ALL_ATTRS.has(name)) unknown.push(`${file}: ${name}`);
    expect(unknown).toEqual([]);
  });

  test('en el código no quedan nombres escritos a mano fuera del registro', async () => {
    const literal = /['"]data-g(?:v|avriel)-[a-z-]+['"]/; // con comillas: los `nombres` entre backticks son de comentarios
    const offenders = (await scan('src/**/*.ts')).filter(({ file, text }) => !file.replaceAll('\\', '/').endsWith('shared/html-attrs.ts') && literal.test(text)).map((f) => f.file);
    expect(offenders).toEqual([]);
  });
});
