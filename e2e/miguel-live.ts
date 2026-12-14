// Prueba en vivo de Miguel (issues #40–#42): Chrome aparte (perfil temporal) con la extensión, una pantalla de cuenta de
// Gavriel imitada en un servidor local y Miguel REAL, solo lecturas. No toca el Gavriel real ni escribe nada en Miguel.
//
//   MIGUEL_API_KEY=mgl_… bun run build && bun e2e/miguel-live.ts
//
// La clave se lee solo de la variable de entorno (nunca de un archivo) y vive en el perfil temporal, que se borra al final.
// Verifica: la pestaña «Miguel» aparece en la cuenta con armado, ficha y equipos; F aprieta «Ver cámaras» de Gavriel y sus
// <video> pasan a mostrar el video de Miguel (en movimiento, sin el cartel «SIN CONEXIÓN»); la Mensajería lista canales y
// abre la bitácora. Solo lecturas: no abre ningún canal (eso marcaría leído) ni guarda nada.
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
<main><div class="cams"><button id="ver">Ver cámaras</button><div id="grid" class="max-h-full overflow-y-auto" style="display:grid;grid-template-columns:minmax(0,1fr);grid-auto-rows:auto"></div></div><div id="tabs"><div role="tablist"><button role="tab" aria-selected="true">Historial de eventos</button><button role="tab" aria-selected="false" id="notas">Notas</button></div><div role="tabpanel">Eventos de Gavriel</div></div></main>
<script>
document.getElementById('ver').onclick = () => { document.getElementById('grid').innerHTML = [1, 2, 3, 4].map((n) => '<div class="min-w-0" style="aspect-ratio:1.33"><div class="relative min-h-0 flex-1" style="position:relative;height:200px;background:#000"><video muted style="width:100%;height:100%"></video><div><span class="truncate">33501 · Canal ' + n + '</span><div>cuenta</div><span>EN VIVO</span></div><div class="absolute inset-0 flex flex-col" style="position:absolute;inset:0;color:red">SIN CONEXIÓN</div></div></div>').join(''); };
const x = new XMLHttpRequest(); x.open('GET', '/api/accounts/acc1'); x.send();</script></html>`;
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
  sw.ws.close();

  const page = await cdp(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
  await page.send('Page.enable');
  await page.send('Page.navigate', { url: `https://${HOST}/monitoring-panel/account-analysis?accountId=acc1` });
  out.pestana = await until(() => page.evalJs(`!!document.querySelector('.gv-mg-tab')`), 15_000);
  await page.evalJs(`document.querySelector('.gv-mg-tab').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))`);
  out.secciones = (await until(() => page.evalJs(`document.querySelectorAll('.gv-mg-sec h3').length >= 2`), 20_000)) && (await page.evalJs(`[...document.querySelectorAll('.gv-mg-sec h3')].map((h) => h.textContent)`));
  out.panelVisible = await page.evalJs(`(() => { const p = document.querySelector('.gv-mg'); return !!p && p.getBoundingClientRect().height > 100; })()`);
  await page.evalJs(`document.getElementById('notas').dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))`);
  out.cerroAlCambiar = await page.evalJs(`document.querySelector('.gv-mg') === null`);
  // «Ver cámaras» de Gavriel, y sus <video> con el video de Miguel
  await page.evalJs(`document.getElementById('ver').click()`);
  out.cuadros = await until(() => page.evalJs(`document.querySelectorAll('#grid video').length === 4`), 5000);
  // Los canales que Gavriel no armó (su tope son 4) se agregan con el video de Miguel
  out.agregadas = await until(() => page.evalJs(`document.querySelectorAll('#grid .gv-mgv-extra').length > 0 && document.querySelectorAll('#grid video').length > 4`), 30_000);
  out.todas = out.agregadas && (await page.evalJs(`document.querySelectorAll('#grid video').length`));
  out.conMiguel = (await until(() => page.evalJs(`[...document.querySelectorAll('#grid video')].filter((v) => v.videoWidth > 0 && v.hasAttribute('data-gv-miguel-video')).length >= 2`), 30_000)) && (await page.evalJs(`[...document.querySelectorAll('#grid video')].filter((v) => v.videoWidth > 0).length`));
  const t1 = await page.evalJs(`[...document.querySelectorAll('#grid video')].map((v) => v.currentTime)`);
  await sleep(2500);
  out.seMueve = await page.evalJs(`[...document.querySelectorAll('#grid video')].map((v, i) => v.currentTime > ${JSON.stringify(t1)}[i]).filter(Boolean).length`);
  out.resolucion = await page.evalJs(`(() => { const v = document.querySelector('#grid video'); return v.videoWidth + 'x' + v.videoHeight; })()`);
  out.cartelOculto = await page.evalJs(`getComputedStyle(document.querySelector('[data-gv-miguel-video] > .absolute')).display`);
  writeFileSync(join(scratch, 'camaras.png'), Buffer.from((await page.send('Page.captureScreenshot', { format: 'png' })).result.data, 'base64'));
  // F: pared con TODAS las cámaras del grabador (a pantalla completa), Esc/F vuelven
  await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'f', code: 'KeyF', windowsVirtualKeyCode: 70 });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'f', code: 'KeyF', windowsVirtualKeyCode: 70 });
  out.pared = await until(() => page.evalJs(`document.querySelectorAll('.gv-wall-cell').length > 0`), 10_000);
  out.paredCuadros = await page.evalJs(`document.querySelectorAll('.gv-wall-cell').length`);
  out.paredConVideo = (await until(() => page.evalJs(`[...document.querySelectorAll('.gv-wall-cell canvas')].filter((c) => c.width > 300).length >= 3`), 30_000)) && (await page.evalJs(`[...document.querySelectorAll('.gv-wall-cell canvas')].filter((c) => c.width > 300).length`));
  out.paredLlena = await page.evalJs(`(() => { const c = document.querySelector('.gv-wall-cell canvas'); return getComputedStyle(c).objectFit; })()`);
  writeFileSync(join(scratch, 'pared.png'), Buffer.from((await page.send('Page.captureScreenshot', { format: 'png' })).result.data, 'base64'));
  await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'f', code: 'KeyF', windowsVirtualKeyCode: 70 });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'f', code: 'KeyF', windowsVirtualKeyCode: 70 });
  out.paredCerrada = await until(() => page.evalJs(`!document.querySelector('.gv-wall')`), 5000);
  // Mensajería: lista de canales y bitácora (solo lecturas)
  out.itemMenu = await until(() => page.evalJs(`!!document.querySelector('.gv-mgc-nav')`), 10_000);
  await page.evalJs(`document.querySelector('.gv-mgc-nav').click()`);
  out.canales = (await until(() => page.evalJs(`document.querySelectorAll('.gv-mgc-item').length > 0`), 15_000)) && (await page.evalJs(`document.querySelectorAll('.gv-mgc-item').length`));
  await page.evalJs(`document.querySelectorAll('.gv-mgc-tab')[1].click()`);
  out.bitacora = await until(() => page.evalJs(`!!document.querySelector('.gv-mgc-sheet')`), 15_000);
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
assert.ok(out.pestana && out.panelVisible, 'la pestaña Miguel no apareció o no se ve');
assert.ok(out.secciones, 'la pestaña Miguel no trajo datos');
assert.ok(out.cerroAlCambiar, 'elegir otra pestaña debía cerrar la de Miguel');
assert.ok(out.cuadros, 'F debía apretar «Ver cámaras»');
assert.ok(out.agregadas && out.todas > 4, 'la grilla debía sumar los canales que Gavriel no muestra');
assert.ok(out.conMiguel >= 2 && out.seMueve >= 2, 'los cuadros de Gavriel debían mostrar el video de Miguel en movimiento');
assert.equal(out.cartelOculto, 'none', 'el cartel «SIN CONEXIÓN» de Gavriel debía ocultarse');
assert.ok(out.pared && out.paredCuadros >= 4 && out.paredConVideo >= 3, 'F debía abrir la pared con todas las cámaras del grabador y video en varias');
assert.equal(out.paredLlena, 'cover', 'el video llena su cuadro (recorte de borde acotado)');
assert.ok(out.paredCerrada, 'F de nuevo debía cerrar la pared');
assert.ok(out.itemMenu && out.canales > 0 && out.bitacora, 'la Mensajería debía listar canales y abrir la bitácora');
assert.equal(out.errores, null, 'no debía haber errores atajados');
console.log('OK: Miguel en vivo (pestaña, cámaras en los cuadros de Gavriel y mensajería)');
