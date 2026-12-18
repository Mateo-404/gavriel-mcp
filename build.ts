/**
 * Compila la extensión con Bun: src/**.ts -> dist/**.js y copia static/ a dist/.
 * Carpetas a cargar: dist/ en Chrome/Chromium ("Cargar descomprimida") y dist-firefox/ en Firefox
 * (about:debugging -> Cargar complemento temporal -> manifest.json).
 *
 *   bun run build     compila una vez
 *   bun run dev       recompila al guardar
 */
import { watch } from 'node:fs';
import { transform } from 'lightningcss';
import { minify } from 'terser';
import { cp, readFile, rm, writeFile } from 'node:fs/promises';
import { CHROME_MIN_VERSION, forChrome, forFirefox, type Manifest } from './manifest-targets';
import { requestReload } from './scripts/dev-reload';
import { verifyBudget } from './scripts/verify-budget';
import { verifyPackage } from './scripts/verify-package';

const ENTRYPOINTS = [
  'src/background.ts',
  'src/content/bridge.ts',
  'src/content/main.ts', // cuenta + atajos: un solo script, un solo observador
  'src/content/mute.ts',
  'src/content/music.ts', // pestañas de Spotify Web / YouTube Music
  'src/content/voice.ts',
  'src/miguel-mobile.ts', // solo la app del celular lo carga (Miguel en la página contra su intermediario nativo) // pestañas de Meet / Discord (solo con el permiso opcional, ver voice-router.ts)
  'src/options/options.ts',
  'src/popup/popup.ts',
];

const watching = process.argv.includes('--watch');

async function build(): Promise<void> {
  const started = performance.now();
  await rm('dist', { recursive: true, force: true });
  await rm('dist-firefox', { recursive: true, force: true });

  // Los content scripts no pueden ser módulos ES: cada entrada sale como IIFE autocontenido.
  const result = await Bun.build({
    entrypoints: ENTRYPOINTS,
    outdir: 'dist',
    root: 'src',
    target: 'browser',
    format: 'iife',
    // Producción: minificado (menos que parsear en cada página). En `bun run dev` queda legible y con mapa.
    minify: !watching,
    sourcemap: watching ? 'linked' : 'none',
    // `GV_DEV=1`: build de desarrollo con la recarga automática (src/dev-reload.ts). Sin eso el código de recarga no entra al paquete.
    define: { __GV_DEV__: process.env.GV_DEV === '1' ? 'true' : 'false' },
    // Producción: sin `console.*` en el paquete (solo había avisos de diagnóstico de errores). En desarrollo se conservan.
    drop: !watching && process.env.GV_DEV !== '1' ? ['console'] : [],
  });
  if (!result.success) {
    for (const log of result.logs) console.error(log);
    throw new Error('Falló la compilación');
  }

  // Producción: una segunda pasada con terser (compresión en 3 pasadas + nombres cortos) sobre lo que sacó Bun. Deja el JS
  // ~10-45 % más chico que el minificador de Bun solo: menos para leer y compilar en cada pestaña. Solo transformaciones seguras.
  if (!watching) {
    await Promise.all(
      result.outputs
        .filter((out) => out.path.endsWith('.js'))
        .map(async (out) => {
          const min = await minify(await readFile(out.path, 'utf8'), { ecma: 2020, compress: { passes: 3 }, mangle: true, format: { comments: false } });
          if (!min.code) throw new Error(`terser no devolvió código para ${out.path}`);
          await writeFile(out.path, min.code);
        }),
    );
  }

  await cp('static', 'dist', { recursive: true });
  // CSS propio minificado (el de producción es lo que se inyecta en cada pantalla de Gavriel); en `dev` queda legible
  if (!watching) {
    for (const css of ['content/shortcuts.css', 'options/options.css', 'popup/popup.css']) {
      // lightningcss con el Chrome mínimo del manifest: sin prefijos ni reescrituras para navegadores viejos
      const { code } = transform({ filename: css, code: await readFile(`static/${css}`), minify: true, targets: { chrome: Number(CHROME_MIN_VERSION) << 16 } });
      await writeFile(`dist/${css}`, code);
    }
    // HTML: sin comentarios y con los espacios juntados (un espacio entre etiquetas se ve igual; no hay <pre> ni <textarea> con texto)
    for (const html of ['options/options.html', 'popup/popup.html']) {
      const src = await readFile(`static/${html}`, 'utf8');
      if (/<(pre|textarea)[^>]*>[^<]/.test(src)) throw new Error(`${html}: hay texto en un <pre> o <textarea>; no se puede juntar espacios`);
      await writeFile(`dist/${html}`, src.replace(/<!--[\s\S]*?-->/g, '').replace(/\s+/g, ' ').trim());
    }
  }

  // La versión del manifest sale de package.json: una sola fuente de verdad
  const pkg = JSON.parse(await readFile('package.json', 'utf8')) as { version: string };
  const base = JSON.parse(await readFile('static/manifest.json', 'utf8')) as Manifest;
  const problems = verifyPackage(base);
  if (problems.length > 0) throw new Error(`Paquete inválido:\n - ${problems.join('\n - ')}`);
  // Presupuesto de tamaño (solo con el código minificado: en `dev` queda legible y pesa de más)
  if (!watching) {
    if (process.env.GV_DEV !== '1') {
      for (const out of result.outputs) {
        if (out.path.endsWith('.js') && /\bconsole\s*\./.test(await readFile(out.path, 'utf8'))) throw new Error(`Quedó un console.* en ${out.path}`);
      }
    }
    // el tope es del paquete que se instala: el de desarrollo suma el cliente de recarga (src/dev-reload.ts)
    const over = process.env.GV_DEV === '1' ? [] : verifyBudget('dist');
    if (over.length > 0) throw new Error(`Presupuesto de tamaño superado (ver scripts/verify-budget.ts):\n - ${over.join('\n - ')}`);
  }
  const write = (dir: string, manifest: Manifest): Promise<void> =>
    writeFile(`${dir}/manifest.json`, `${JSON.stringify(manifest, null, 2)}\n`);
  await write('dist', forChrome(base, pkg.version));
  await cp('dist', 'dist-firefox', { recursive: true });
  await write('dist-firefox', forFirefox(base, pkg.version));

  const ms = Math.round(performance.now() - started);
  console.log(`✔ dist/ y dist-firefox/ listos (v${pkg.version}, ${result.outputs.length} archivos JS, ${ms} ms)`);
  if (process.env.GV_DEV === '1') {
    const n = await requestReload();
    console.log(n < 0 ? '  (sin servidor de recarga: bun run dev:reload)' : `  recarga pedida a ${n} extensión(es) conectada(s)`);
  }
}

await build();

if (watching) {
  console.log('Mirando src/ y static/ … (Ctrl+C para salir)');
  let timer: ReturnType<typeof setTimeout> | undefined;
  const rebuild = (): void => {
    clearTimeout(timer);
    timer = setTimeout(() => build().catch((e: unknown) => console.error(e)), 150);
  };
  for (const dir of ['src', 'static']) watch(dir, { recursive: true }, rebuild);
}
