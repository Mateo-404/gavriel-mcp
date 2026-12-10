/**
 * Publica la versión para las otras PCs: `bun run release`.
 * Compila en producción, copia `dist/` (sin `_metadata`, que arma Chrome en cada PC) a `release/` y escribe `release/release.json`
 * con la versión, las novedades y el SHA-256 de cada archivo (ver src/shared/updater.ts). Después se hace commit y push de `release/`:
 * las extensiones instaladas lo leen de GitHub (rama gavriel-extension) y ofrecen «Actualizar» en Ajustes.
 * `release/` también sirve para instalar en una PC nueva: bajar el repositorio y «Cargar descomprimida» sobre esa carpeta.
 */
import { createHash } from 'node:crypto';
import { cp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { spawnSync } from 'node:child_process';
import { parseRelease, type ReleaseFile } from '../src/shared/updater';

const walk = async (dir: string): Promise<string[]> => {
  const out: string[] = [];
  for (const name of await readdir(dir)) {
    const path = join(dir, name);
    if (name === '_metadata') continue;
    if ((await stat(path)).isDirectory()) out.push(...(await walk(path)));
    else out.push(path);
  }
  return out;
};

const build = spawnSync('bun', ['run', 'build'], { stdio: 'inherit', env: { ...process.env, GV_DEV: '' } });
if (build.status !== 0) throw new Error('Falló el build de producción');

await rm('release', { recursive: true, force: true });
await cp('dist', 'release', { recursive: true, filter: (src) => !src.replaceAll('\\', '/').includes('/_metadata') && !src.endsWith('_metadata') });

const files: ReleaseFile[] = [];
for (const file of (await walk('release')).sort()) {
  const data = await readFile(file);
  files.push({ path: relative('release', file).replaceAll('\\', '/'), size: data.length, sha256: createHash('sha256').update(data).digest('hex') });
}
const { version } = JSON.parse(await readFile('package.json', 'utf8')) as { version: string };
const notes = (process.env.RELEASE_NOTES ?? spawnSync('git', ['log', '-1', '--format=%s'], { encoding: 'utf8' }).stdout).trim().slice(0, 240);
const release = { version, notes, files };
if (!parseRelease(release)) throw new Error('El release.json armado no pasa la validación (¿una ruta o un tipo de archivo no permitido?)');
await writeFile('release/release.json', `${JSON.stringify(release, null, 2)}\n`);
console.log(`✔ release/ listo: v${version}, ${files.length} archivos. Falta: git add release && git commit && git push`);
