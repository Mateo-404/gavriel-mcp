// Prueba en vivo de Miguel (issues #40–#42): Chrome aparte (perfil temporal) con la extensión, una pantalla de cuenta de
// Gavriel imitada en un servidor local y Miguel REAL, solo lecturas. No toca el Gavriel real ni escribe nada en Miguel.
//
//   MIGUEL_API_KEY=mgl_… bun run build && bun e2e/miguel-live.ts
//
// La clave se lee solo de la variable de entorno (nunca de un archivo) y vive en el perfil temporal, que se borra al final.
// Verifica: la pestaña «Miguel» aparece en la cuenta, trae armado y ficha, el video en vivo de la app operador llega y se
// mueve, F muestra todas las cámaras, y el cuadro de Mensajería deja de estar bloqueado por X-Frame-Options.
import { spawn, execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:https';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { Readable, Writable } from 'node:stream';
import { DEFAULT_MIGUEL_URL, parseEquipos, videoRecorders } from '../src/shared/miguel';

// oxlint-disable-next-line no-explicit-any
type Json = any;

const KEY = process.env.MIGUEL_API_KEY ?? '';
if (!KEY.startsWith('mgl_')) {
  console.log('Sin MIGUEL_API_KEY: no se prueba Miguel en vivo.');
  process.exit(0);
}
const BASE = process.env.MIGUEL_URL ?? DEFAULT_MIGUEL_URL;
const CHROME = process.env.CHROME_PATH ?? ['/usr/bin/google-chrome', 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((p) => existsSync(p));
if (!CHROME) throw new Error('No encontré Chrome: definí CHROME_PATH');
const HOST = 'app.gavriel.com.ar';
const NUL = String.fromCharCode(0);
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

// Una cuenta real con grabador Hik en Miguel (solo se usa el número; no se imprime nada del cliente)
const dis = await (await fetch(`${BASE}/api/dispositivos`, { headers: { Authorization: `Bearer ${KEY}` } })).json();
const recorder = videoRecorders(parseEquipos(dis)).find((r) => r.online);
const rawEq = (dis.equipos as Json[]).find((e) => e.serial === recorder?.serial);
const accountNumber: string | undefined = rawEq?.gavriel?.[0]?.cuenta;
assert.ok(accountNumber, 'Miguel no tiene ninguna cuenta con grabador Hik en línea para probar');

// Copia de la extensión con el permiso de Miguel ya dado (en la real lo da el usuario en el cartel de Chrome)
const ext = mkdtempSync(join(tmpdir(), 'gv-mg-ext-'));
cpSync(resolve(process.argv[2] ?? 'dist'), ext, { recursive: true });
const manifest = JSON.parse(readFileSync(join(ext, 'manifest.json'), 'utf8'));
manifest.host_permissions = [...(manifest.host_permissions ?? []), `${BASE}/*`];
writeFileSync(join(ext, 'manifest.json'), JSON.stringify(manifest));

const scratch = mkdtempSync(join(tmpdir(), 'gv-mg-files-'));
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', join(scratch, 'k.pem'), '-out', join(scratch, 'c.pem'), '-days', '1', '-subj', `/CN=${HOST}`, '-addext', `subjectAltName=DNS:${HOST}`], { stdio: 'ignore' });
const PAGE = `<!doctype html><html lang="es" class="dark"><meta charset="utf-8"><title>Gavriel</title>
<style>body{margin:0;font:14px system-ui;background:#0d1210;color:#e8ece9}.app-rail{position:fixed;left:0;top:56px;bottom:0;width:80px;display:flex;flex-direction:column}.app-rail-item{color:inherit;text-decoration:none;padding:8px;text-align:center}main{margin:56px 0 0 90px}[role=tab]{padding:6px 12px;background:none;border:0;color:inherit}[aria-selected=true]{border-bottom:2px solid #a9e6bd}</style>
<nav aria-label="Navegación principal" class="app-rail"><a href="/" class="app-rail-item relative"><span class="app-rail-label">Inicio</span></a><a href="/monitoring-panel" class="app-rail-item relative active"><span class="app-rail-label">Panel</span></a></nav>
<main><div id="tabs"><div role="tablist"><button role="tab" aria-selected="true">Historial de eventos</button><button role="tab" aria-selected="false" id="notas">Notas</button></div><div role="tabpanel">Eventos de Gavriel</div></div></main>
<script>const x = new XMLHttpRequest(); x.open('GET', '/api/accounts/acc1'); x.send();</script></html>`;
const server = createServer({ key: readFileSync(join(scratch, 'k.pem')), cert: readFileSync(join(scratch, 'c.pem')) }, (req, res) => {
  const path = (req.url ?? '/').split('?')[0];
  if (path === '/api/accounts/acc1') {
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ id: 'acc1', name: 'Cuenta de prueba', accountNumber, accountContacts: [] }));
  }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  return res.end(PAGE);
});
const PORT = Number(process.env.GV_E2E_PORT ?? 8444);
await new Promise<void>((r) => server.listen(PORT, '127.0.0.1', () => r()));

const profile = mkdtempSync(join(tmpdir(), 'gv-mg-'));
const chrome = spawn(CHROME, [
  `--user-data-dir=${profile}`, '--remote-debugging-pipe', '--remote-debugging-port=9334', '--enable-unsafe-extension-debugging',
  `--host-resolver-rules=MAP ${HOST} 127.0.0.1:${PORT}`, '--ignore-certificate-errors', '--no-first-run', '--no-default-browser-check',
  '--window-size=1400,1000', ...(process.env.HEADFUL ? [] : ['--headless=new']), 'about:blank',
], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
const pipeOut = chrome.stdio[3] as Writable;
const pipeIn = chrome.stdio[4] as Readable;
let pipeBuf = '';
const waiters = new Map<number, (m: Json) => void>();
pipeIn.on('data', (d: Buffer) => {
  pipeBuf += d.toString();
  let i: number;
  while ((i = pipeBuf.indexOf(NUL)) >= 0) {
    const m = JSON.parse(pipeBuf.slice(0, i));
    pipeBuf = pipeBuf.slice(i + 1);
    if (m.id) waiters.get(m.id)?.(m);
  }
});
let pipeId = 0;
const pipeSend = (method: string, params: object = {}): Promise<Json> => new Promise((r) => { const id = ++pipeId; waiters.set(id, r); pipeOut.write(JSON.stringify({ id, method, params }) + NUL); });

const cdp = async (wsUrl: string) => {
  const ws = new WebSocket(wsUrl);
  await new Promise((r) => (ws.onopen = r));
  let id = 0;
  const pending = new Map<number, (d: Json) => void>();
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id) pending.get(d.id)?.(d); };
  const send = (method: string, params: object = {}): Promise<Json> => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const evalJs = async (expression: string): Promise<Json> => {
    const r = (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result;
    if (r?.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r?.result?.value;
  };
  return { ws, send, evalJs };
};
const until = async (fn: () => Promise<boolean>, ms: number): Promise<boolean> => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await sleep(250); } return false; };

const out: Json = {};
try {
  await sleep(1500);
  const loaded = await pipeSend('Extensions.loadUnpacked', { path: ext });
  const extId = loaded.result?.id;
  assert.ok(extId, 'la extensión no cargó');
  let targets: Json[] = [];
  for (let i = 0; i < 40 && !targets.some((t) => t.type === 'service_worker' && t.url.includes(extId)); i++) { await sleep(500); targets = await (await fetch('http://127.0.0.1:9334/json/list')).json(); }
  const sw = await cdp(targets.find((t) => t.type === 'service_worker' && t.url.includes(extId)).webSocketDebuggerUrl);
  await sw.evalJs(`chrome.storage.local.set({ miguelKey: ${JSON.stringify(KEY)}, miguelUrl: ${JSON.stringify(BASE)} })`);
  await sleep(800);
  out.reglaCuadro = await sw.evalJs(`chrome.declarativeNetRequest.getSessionRules().then((r) => r.map((x) => x.condition.initiatorDomains.join(',')))`);
  sw.ws.close();

  const page = await cdp(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
  await page.send('Page.enable');
  await page.send('Page.navigate', { url: `https://${HOST}/monitoring-panel/account-analysis?accountId=acc1` });
  out.pestana = await until(() => page.evalJs(`!!document.querySelector('.gv-mg-tab')`), 15_000);
  await page.evalJs(`document.querySelector('.gv-mg-tab').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))`);
  out.video = await until(() => page.evalJs(`(() => { const i = document.querySelector('.gv-mg-tile img'); return !!i && i.src.startsWith('blob:') && i.naturalWidth > 0; })()`), 30_000);
  const frame1 = await page.evalJs(`document.querySelector('.gv-mg-tile img').src`);
  await sleep(2500);
  out.videoSeMueve = (await page.evalJs(`document.querySelector('.gv-mg-tile img').src`)) !== frame1;
  out.resolucion = await page.evalJs(`(() => { const i = document.querySelector('.gv-mg-tile img'); return i.naturalWidth + 'x' + i.naturalHeight; })()`);
  out.secciones = await page.evalJs(`[...document.querySelectorAll('.gv-mg-sec h3')].map((h) => h.textContent)`);
  out.avisos = await page.evalJs(`[...document.querySelectorAll('.gv-mg .gv-mg-warn')].map((w) => w.textContent)`);
  out.ocultaGavriel = await page.evalJs(`getComputedStyle(document.querySelector('#tabs > [role=tabpanel]:not(.gv-mg)')).display`);
  out.panelVisible = await page.evalJs(`(() => { const p = document.querySelector('.gv-mg'); return !!p && getComputedStyle(p).display !== 'none' && p.getBoundingClientRect().height > 100; })()`);
  writeFileSync(join(scratch, 'una.png'), Buffer.from((await page.send('Page.captureScreenshot', { format: 'png' })).result.data, 'base64'));
  // F: todas las cámaras a la vez
  await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'f', code: 'KeyF', windowsVirtualKeyCode: 70 });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'f', code: 'KeyF', windowsVirtualKeyCode: 70 });
  out.mosaico = await page.evalJs(`document.querySelectorAll('.gv-mg-grid .gv-mg-tile').length`);
  await until(() => page.evalJs(`[...document.querySelectorAll('.gv-mg-grid img')].filter((i) => i.naturalWidth > 0).length >= 2`), 30_000);
  await sleep(3000);
  out.mosaicoConVideo = await page.evalJs(`[...document.querySelectorAll('.gv-mg-grid img')].filter((i) => i.naturalWidth > 0).length`);
  out.mosaicoSinVideo = await page.evalJs(`[...document.querySelectorAll('.gv-mg-grid .gv-mg-off figcaption')].map((c) => c.textContent.split(' · ').pop())`);
  writeFileSync(join(scratch, 'mosaico.png'), Buffer.from((await page.send('Page.captureScreenshot', { format: 'png' })).result.data, 'base64'));
  // Otra pestaña de Gavriel: cierra la de Miguel y corta el video
  await page.evalJs(`document.getElementById('notas').dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))`);
  out.cerroAlCambiar = await page.evalJs(`document.querySelector('.gv-mg') === null`);
  // Mensajería: el cuadro de Miguel ya no queda bloqueado (sin sesión en este perfil muestra el ingreso de Miguel)
  out.itemMenu = await until(() => page.evalJs(`!!document.querySelector('.gv-mgc-nav')`), 10_000);
  await page.evalJs(`document.querySelector('.gv-mgc-nav').click()`);
  await sleep(4000);
  const tree = (await page.send('Page.getFrameTree')).result.frameTree;
  // Sin sesión, /mensajes redirige al ingreso, que se protege con frame-ancestors 'none' (a propósito no se toca).
  // La regla se prueba con una ruta que solo trae X-Frame-Options: sin la regla quedaría en chrome-error://
  out.cuadroUrl = (tree.childFrames ?? []).map((f: Json) => f.frame.url.replace(/\?.*/, ''));
  out.ingresoProtegido = await page.evalJs(`getComputedStyle(document.querySelector('.gv-mgc-hint')).display !== 'none'`);
  await page.evalJs(`(() => { const f = document.createElement('iframe'); f.id = 'xfo'; f.src = ${JSON.stringify(BASE)} + '/api/me'; document.body.append(f); })()`);
  await sleep(3000);
  // Los cuadros de otro origen corren aparte (OOPIF): están en la lista de destinos de Chrome, no en el árbol de la página
  const frames: Json[] = (await (await fetch('http://127.0.0.1:9334/json/list')).json()).filter((x: Json) => x.type === 'iframe');
  out.cuadros = frames.map((f) => f.url.replace(/\?.*/, ''));
  out.cuadroXfo = out.cuadros.find((u: string) => u.endsWith('/api/me')) ?? 'bloqueado';
  out.cuadroBloqueado = out.cuadroXfo === 'bloqueado';
  writeFileSync(join(scratch, 'mensajeria.png'), Buffer.from((await page.send('Page.captureScreenshot', { format: 'png' })).result.data, 'base64'));
  out.errores = await page.evalJs(`document.documentElement.getAttribute('data-gv-errors')`);
  page.ws.close();
} finally {
  chrome.kill();
  server.close();
  await sleep(500);
  rmSync(profile, { recursive: true, force: true }); // con la clave adentro
  rmSync(ext, { recursive: true, force: true });
}
console.log(JSON.stringify(out, null, 1));
console.log('capturas en', scratch);
assert.ok(out.pestana, 'la pestaña Miguel no apareció');
assert.ok(out.video, 'no llegó el video en vivo');
assert.ok(out.videoSeMueve, 'el video no se mueve');
assert.equal(out.ocultaGavriel, 'none', 'el panel de Gavriel debía ocultarse con la pestaña Miguel abierta');
assert.ok(out.mosaico >= 2 && out.mosaicoConVideo >= 2, 'F debía mostrar varias cámaras con video');
assert.ok(out.cerroAlCambiar, 'elegir otra pestaña debía cerrar la de Miguel');
assert.ok(out.itemMenu && out.ingresoProtegido, 'Mensajería debía abrir el panel con el aviso de iniciar sesión');
assert.ok(!out.cuadroBloqueado, `la regla debía sacar X-Frame-Options para los cuadros de Gavriel: ${out.cuadroXfo}`);
assert.ok(out.panelVisible, 'el panel de Miguel debía verse (no quedar oculto con el de Gavriel)');
assert.equal(out.errores, null, 'no debía haber errores atajados');
console.log('OK: Miguel en vivo (cámaras, armado y mensajería)');
