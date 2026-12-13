// Prueba de punta a punta: Chrome aparte (perfil temporal) con la extensión cargada, sobre un servidor
// local que imita a Gavriel (mismo host, archivos con no-store y sonidos). No toca el Gavriel real.
//
//   bun run build && bun run e2e
//
// Necesita Chrome instalado (CHROME_PATH si no está en la ruta habitual) y openssl. Verifica con el
// contador de pedidos del servidor: los archivos con hash se bajan una sola vez en tres cargas, los
// sonidos elegidos no se piden y los demás sí, y los content scripts arrancan.
import { spawn, execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { createServer } from 'node:https';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { Readable, Writable } from 'node:stream';

/** Respuestas del protocolo de depuración de Chrome y del registro de resultados: JSON sin esquema, se mira en las verificaciones. */
// oxlint-disable-next-line no-explicit-any
type Json = any;

const extDir = resolve(process.argv[2] ?? 'dist');
const scratch = mkdtempSync(join(tmpdir(), 'gv-e2e-files-'));
const CHROME =
  process.env.CHROME_PATH ??
  [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    '/usr/bin/google-chrome',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].find((p) => existsSync(p));
if (!CHROME) throw new Error('No encontré Chrome: definí CHROME_PATH');
const HOST = 'app.gavriel.com.ar';
const NUL = String.fromCharCode(0);
const hits: Record<string, number> = {};
/** Lo que recibió el PATCH de cierre de intervenciones (rueda de plantillas). */
const patches: { path: string; body: unknown }[] = [];
let pendingCalls = 0;
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', join(scratch, 'k.pem'), '-out', join(scratch, 'c.pem'), '-days', '1', '-subj', `/CN=${HOST}`, '-addext', `subjectAltName=DNS:${HOST},DNS:fonts.googleapis.com,DNS:fonts.gstatic.com,DNS:open.spotify.com,DNS:music.youtube.com`], { stdio: 'ignore' });

const NOSTORE = 'no-cache, no-store, must-revalidate';
const server = createServer({ key: readFileSync(join(scratch, 'k.pem')), cert: readFileSync(join(scratch, 'c.pem')) }, (req, res) => {
  const url = req.url ?? '/';
  const path = url.split('?')[0] ?? '/';
  const reqHost = req.headers.host?.split(':')[0];
  if (reqHost === 'open.spotify.com') {
    res.writeHead(200, { 'content-type': 'text/html' });
    return res.end(`<!doctype html><title>Spotify</title><body>
<audio id="a" loop></audio>
<button data-testid="control-button-skip-back">prev</button>
<button data-testid="control-button-playpause">pp</button>
<button data-testid="control-button-skip-forward">next</button>
<script>
// WAV silencioso de 60 s para que haya duración y posición
const rate = 8000, n = rate * 60, buf = new ArrayBuffer(44 + n), v = new DataView(buf);
const w = (o, t) => [...t].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
w(0, 'RIFF'); v.setUint32(4, 36 + n, true); w(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
v.setUint32(24, rate, true); v.setUint32(28, rate, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true); w(36, 'data'); v.setUint32(40, n, true);
new Uint8Array(buf).fill(128, 44);
const audio = document.getElementById('a');
audio.src = URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
let track = 1;
const meta = () => { navigator.mediaSession.metadata = new MediaMetadata({ title: 'Tema ' + track, artist: 'Banda de prueba' }); };
meta();
audio.addEventListener('play', () => (navigator.mediaSession.playbackState = 'playing'));
audio.addEventListener('pause', () => (navigator.mediaSession.playbackState = 'paused'));
document.querySelector('[data-testid="control-button-playpause"]').onclick = () => (audio.paused ? audio.play() : audio.pause());
document.querySelector('[data-testid="control-button-skip-forward"]').onclick = () => { track++; meta(); };
document.querySelector('[data-testid="control-button-skip-back"]').onclick = () => { track = Math.max(1, track - 1); meta(); };
window.__music = () => ({ paused: audio.paused, volume: audio.volume, muted: audio.muted, track, t: audio.currentTime });
</script></body>`);
  }
  const external = reqHost !== HOST; // fonts.googleapis.com / fonts.gstatic.com
  if (external) {
    const key = `${req.headers.host}${path}`;
    hits[key] = (hits[key] ?? 0) + 1;
    res.writeHead(200, { 'content-type': path.endsWith('.css') || url.includes('css2') ? 'text/css' : 'font/woff2', 'access-control-allow-origin': '*', 'cross-origin-resource-policy': 'cross-origin' });
    return res.end(url.includes('css2') ? "@font-face{font-family:'Geist';src:url(https://fonts.gstatic.com/x.woff2)}" : Buffer.alloc(10));
  }
  if (path === '/favicon.ico') return res.writeHead(404).end();
  if (path === '/service-worker.js') {
    // Como el de Gavriel: ve todo lo que pide la página. Solo se mete con las URL chrome-extension:// (las anota e intenta
    // guardarlas, que es lo que en Gavriel deja el error de Cache.put); el resto sigue de largo para no tocar las demás pruebas
    res.writeHead(200, { 'content-type': 'application/javascript', 'cache-control': NOSTORE });
    return res.end(`const seen = [];
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  const url = e.request.url;
  const ext = url.startsWith('chrome-extension:');
  if (!ext && !url.includes('fonts.googleapis.com')) return;
  if (ext) seen.push(url.split('/').pop());
  // Como Gavriel: primero su caché; si no está, red y se guarda (con chrome-extension:// falla el put)
  e.respondWith(caches.match(e.request).then((hit) => hit ?? fetch(e.request).then((r) => {
    const copy = r.clone();
    caches.open('t').then((c) => c.put(e.request, copy)).catch(() => seen.push('error-put'));
    return r;
  })));
});
self.addEventListener('message', (e) => e.source.postMessage({ seen }));`);
  }
  hits[path] = (hits[path] ?? 0) + 1;
  if (path === '/api/accounts/acc1') {
    res.writeHead(200, { 'content-type': 'application/json', 'x-new-token': 'token-nuevo', etag: 'W/"acc"' });
    return res.end(JSON.stringify({ id: 'acc1', name: 'CLIENTE FICTICIO', accountNumber: '9904', address: 'CALLE FICTICIA 100', city: 'RAFAELA', state: 'Santa Fe', accountContacts: [{ order: 1, name: 'Ana Pérez', phone: '3410000201', description: 'Titular' }, { order: 2, name: 'Beto Gómez', phone: '3410000202', description: 'Hijo' }] }));
  }
  if (path === '/__react.js' || path === '/__react-dom.js') {
    res.writeHead(200, { 'content-type': 'application/javascript' });
    return res.end(readFileSync(join(process.cwd(), path === '/__react.js' ? 'node_modules/react/umd/react.production.min.js' : 'node_modules/react-dom/umd/react-dom.production.min.js')));
  }
  if (path === '/api/events/accounts-with-pending-events') {
    const n = pendingCalls++;
    const group = (code: string, name: string, count: number) => ({ code: { id: code, code, name, eventsType: { title: name } }, count, last_event: { zone: { code: '3', name: 'OFICINA' } } });
    const body: unknown[] = [{ account: { id: 'acc9', name: 'CUENTA NUEVA', accountNumber: '9009' }, events_by_code: { a: group('E130', 'Burglary', n >= 1 ? 2 : 1), b: group('E354', 'Test', 1) } }];
    if (n >= 1) body.push({ account: { id: 'acc8', name: 'OTRA CUENTA', accountNumber: '8008' }, events_by_code: { c: group('E301', 'AC Loss', 1), d: group('R301', 'AC Restoral', 1) } });
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify(body));
  }
  if (path === '/__axios.js') {
    res.writeHead(200, { 'content-type': 'application/javascript' });
    return res.end(readFileSync(join(process.cwd(), 'node_modules/axios/dist/axios.min.js')));
  }
  if (path === '/api/intervention-categories/active') {
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ data: [{ id: 'c21', name: '21.No confirmada (SIN AVISO A 911)', color: '#5297ff' }, { id: 'c22', name: '22.Falsa Alerta - Cancelada-Desactivada (SIN AVISO A 911)', color: '#5297ff' }, { id: 'c90', name: '90.No confirmada Falla Tecnica-usar con cautela-No Abusar', color: '#ffdd00' }] }));
  }
  if (path === '/api/events' && new URL(req.url ?? '/', 'https://x').searchParams.get('accountId') === 'acc1') {
    hits['/api/events?acc1'] = (hits['/api/events?acc1'] ?? 0) + 1;
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ data: [
      { eventCode: 'E130', message: '599E 181657E13001006', currentStatus: 'attending', dateOccurrence: new Date().toISOString(), zone: { code: '6', name: 'Escalera (PMD85)' }, eventsCode: { code: 'E130', eventsType: { name: 'BUR', title: 'Robo' } } },
      { eventCode: 'E301', message: '599E 181657E30101000', currentStatus: 'pending', dateOccurrence: new Date(Date.now() - 60000).toISOString(), zone: null, eventsCode: { code: 'E301', eventsType: { name: 'POW' } } },
    ], meta: {} }));
  }
  if (path === '/api/interventions/cmficticio000000000000001' && req.method === 'GET') {
    hits['/api/interventions/cmxc'] = (hits['/api/interventions/cmxc'] ?? 0) + 1;
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ id: 'cmficticio000000000000001', currentStatus: 'closed', resolution: 'nsr por apagado', closedUser: { username: 'Operadora Uno', email: 'op@x.com' }, category: { name: '99. No confirmada Resolución masiva', color: 'a020f0' }, account: { address: 'CALLE SECRETA 1' } }));
  }
  if (path === '/api/interventions/account/acc1/open') {
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ openIntervention: { id: 'int-acc1', closedAt: null, currentStatus: 'in_progress' }, pendingEventsCount: 1 }));
  }
  if (path === '/api/interventions/int-acc1' && req.method === 'PATCH') {
    let raw = '';
    req.on('data', (c) => (raw += c));
    return req.on('end', () => {
      patches.push({ path, body: JSON.parse(raw) });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{}');
    });
  }
  if (path === '/api/interventions/start' && req.method === 'POST') {
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end('{"ok":true}');
  }
  if (path === '/api/sip/calls') {
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ data: [{ accountId: 'acc1', direction: 'outbound', remoteNumber: '703410000202', startedAt: '2026-11-14T19:31:00.920Z', recordingUrl: 'https://bucket/x?X-Amz-Signature=secreto' }, { accountId: 'acc1', direction: 'outbound', remoteNumber: '703410000201', startedAt: '2026-11-14T17:00:00.000Z' }] }));
  }
  if (!path.startsWith('/assets/') && !path.startsWith('/sounds/') && !path.startsWith('/api/')) {
    // como una SPA: cualquier pantalla devuelve la misma página
    // Gavriel responde con aislamiento de origen cruzado: se imita para comprobar que las tipografías locales cargan igual
    res.writeHead(200, { 'content-type': 'text/html', 'cache-control': NOSTORE, 'cross-origin-opener-policy': 'same-origin', 'cross-origin-embedder-policy': 'credentialless' });
    return res.end(`<!doctype html><title>t</title><body>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600;700;800&family=Geist+Mono:wght@400;500;700&display=swap">
<p style="font-family:Geist,sans-serif">Atención: señal perdida · Ñandú</p><code style="font-family:'Geist Mono',monospace">E130</code>
<script>fetch('/api/accounts/acc1').then(r=>r.json());fetch('/api/sip/calls?page=1&limit=30').then(r=>r.json());</script>
<div id="topbar-actions"><div class="gv-scope monitoring-panel flex items-center gap-2"><span class="flex items-center gap-1">Tiempo real</span><button title="sonido">s</button><div class="monitoring-panel-view-buttonset"><button aria-label="Kanban">k</button></div></div></div>
<script src="/__axios.js"></script>
<script src="/__react.js"></script>
<script src="/__react-dom.js"></script>
<script>
window.__sipClicks = { hangup: 0, panel: 0, colgar: 0 };
window.__mountSip = () => {
  const h = React.createElement;
  const Ctx = React.createContext(null);
  function SipProvider({ children }) {
    const [calling, setCalling] = React.useState(true);
    const value = React.useMemo(() => ({
      status: 'registrado', connected: true, calling, incoming: null,
      call: () => {}, answer: () => {}, reject: () => {},
      hangup: () => { window.__sipClicks.hangup++; setCalling(false); },
    }), [calling]);
    return h(Ctx.Provider, { value }, h('audio', { autoPlay: true, playsInline: true, style: { display: 'none' } }), children);
  }
  function Fab() {
    const sip = React.useContext(Ctx);
    // Como en Gavriel: el botón flotante se pone rojo durante la llamada; «Colgar» solo existe dentro del panel
    return h('div', { className: 'fixed' }, h('button', {
      'aria-label': sip.calling ? 'Abrir softphone' : 'Abrir softphone',
      className: sip.calling ? 'bg-destructive' : '',
      onClick: () => { window.__sipClicks.panel++; },
    }, 'tel'));
  }
  const root = document.createElement('div');
  document.body.append(root);
  ReactDOM.createRoot(root).render(h(SipProvider, null, h(Fab)));
};
</script>
<script>if (location.search.includes('sw=1')) navigator.serviceWorker.register('/service-worker.js');</script>
<script src="/assets/index-ABCD1234.js"></script>
<script src="/assets/plain.js"></script>
<script>
for (const n of ['beep','alarm','siren','ding']) { const a = new Audio('/sounds/'+n+'.mp3'); a.load(); a.play().catch(()=>{}); }
</script></body>`);
  }
  if (path.startsWith('/assets/')) {
    res.writeHead(200, { 'content-type': 'application/javascript', 'cache-control': NOSTORE, etag: 'W/"x"' });
    return res.end('window.__loaded=(window.__loaded||0)+1;');
  }
  if (path.startsWith('/sounds/')) {
    res.writeHead(200, { 'content-type': 'audio/mpeg' });
    return res.end(Buffer.alloc(2048));
  }
  return res.writeHead(404).end();
});
const PORT = Number(process.env.GV_E2E_PORT ?? 8443); // GV_E2E_PORT si el 8443 está ocupado (p. ej. por un túnel)
await new Promise<void>((r) => server.listen(PORT, '127.0.0.1', () => r()));

const profile = mkdtempSync(join(tmpdir(), 'gv-e2e-'));
const chrome = spawn(CHROME, [
  `--user-data-dir=${profile}`, '--remote-debugging-pipe', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--remote-debugging-port=9333', '--enable-unsafe-extension-debugging',
  // REAL_FONTS=1: Google Fonts real por internet (solo Gavriel se imita). HEADFUL=1: con ventana.
  process.env.REAL_FONTS
    ? `--host-resolver-rules=MAP ${HOST} 127.0.0.1:${PORT}, MAP open.spotify.com 127.0.0.1:${PORT}, MAP music.youtube.com 127.0.0.1:${PORT}`
    : `--host-resolver-rules=MAP ${HOST} 127.0.0.1:${PORT}, MAP fonts.googleapis.com 127.0.0.1:${PORT}, MAP fonts.gstatic.com 127.0.0.1:${PORT}, MAP open.spotify.com 127.0.0.1:${PORT}, MAP music.youtube.com 127.0.0.1:${PORT}`,
  '--ignore-certificate-errors',
  // Las notificaciones de prueba («OTRA CUENTA») no deben salir en el Windows del usuario: se quedan en el centro propio de Chrome
  '--disable-features=NativeNotifications,SystemNotifications',
  '--autoplay-policy=no-user-gesture-required', '--no-first-run', '--no-default-browser-check', ...(process.env.HEADFUL ? [] : ['--headless=new']), 'about:blank',
], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });

// Extensions.loadUnpacked solo existe por la tubería de depuración (Chrome de marca ya no acepta --load-extension)
const pipeOut = chrome.stdio[3] as Writable;
const pipeIn = chrome.stdio[4] as Readable;
let pipeBuf = '';
const waiters = new Map<number, (msg: Json) => void>();
pipeIn.on('data', (d: Buffer) => {
  pipeBuf += d.toString();
  let i: number;
  while ((i = pipeBuf.indexOf(NUL)) >= 0) {
    const msg = JSON.parse(pipeBuf.slice(0, i));
    pipeBuf = pipeBuf.slice(i + 1);
    if (msg.id) waiters.get(msg.id)?.(msg);
  }
});
let pipeId = 0;
const pipeSend = (method: string, params: object = {}): Promise<Json> => new Promise((r) => { const id = ++pipeId; waiters.set(id, r); pipeOut.write(JSON.stringify({ id, method, params }) + NUL); });

const out: Json = {};
try {
  await sleep(2000);
  const loaded = await pipeSend('Extensions.loadUnpacked', { path: process.platform === 'win32' ? extDir.replace(/\//g, '\\') : extDir }); // en Linux, barras normales
  out.loadUnpacked = loaded.result ?? loaded.error;

  let targets: Json[] = [];
  for (let i = 0; i < 40; i++) {
    try { targets = await (await fetch('http://127.0.0.1:9333/json')).json(); if (targets.length) break; } catch {}
    await sleep(500);
  }
  const page = targets.find((t) => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  let id = 0;
  const pending = new Map<number, (d: Json) => void>();
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id) pending.get(d.id)?.(d); };
  const send = (method: string, params: object = {}): Promise<Json> => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const evalJs = async (expression: string): Promise<Json> => {
    const r = (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result;
    if (r?.exceptionDetails) throw new Error('Error en la página: ' + (r.exceptionDetails.exception?.description ?? r.exceptionDetails.text));
    return r?.result?.value;
  };
  await send('Page.enable');

  await sleep(4000); // el fondo sincroniza las reglas dinámicas al instalarse
  const all: Json[] = await (await fetch('http://127.0.0.1:9333/json/list')).json();
  const mine = loaded.result?.id;
  out.myTargets = all.filter((t) => mine && t.url.includes(mine)).map((t) => t.type + ' ' + t.url.split('/').pop());
  const sw = all.find((t) => t.type === 'service_worker' && mine && t.url.includes(mine));
  if (sw) {
    const w2 = new WebSocket(sw.webSocketDebuggerUrl);
    await new Promise((r) => (w2.onopen = r));
    const ask = (expression: string): Promise<Json> => new Promise((r) => { const i = 9000 + Math.floor(Math.random() * 999); w2.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id === i) r(d.result?.result?.value ?? JSON.stringify(d.result?.exceptionDetails ?? d.error)); }; w2.send(JSON.stringify({ id: i, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } })); });
    out.dynamicRules = await ask('chrome.declarativeNetRequest.getDynamicRules().then(r=>r.map(x=>x.condition.urlFilter))');
    out.enabledRulesets = await ask('chrome.declarativeNetRequest.getEnabledRulesets()');
    out.version = await ask('chrome.runtime.getManifest().name+" "+chrome.runtime.getManifest().version');
    w2.close();
  }

  const load = async () => { await send('Page.navigate', { url: `https://${HOST}/` }); await sleep(2500); };
  await load(); await load(); await load();
  out.hits = { ...hits };
  const cached = (u: string) => evalJs(`fetch('${u}',{cache:'only-if-cached',mode:'same-origin'}).then(r=>r.status).catch(e=>'no-esta-en-cache')`);
  out.hashedInCache = await cached('/assets/index-ABCD1234.js');
  out.plainInCache = await cached('/assets/plain.js');
  // ¿qué tipografías cargó la página realmente? (FontFace con estado 'loaded' y de dónde vinieron)
  // ¿Pasó algún pedido de la extensión por el service worker de la página? (en Gavriel cada uno era un error de Cache.put)
  // Fase propia, después de las pruebas de caché: se registra, la segunda y tercera carga quedan controladas por él
  for (let i = 0; i < 3; i++) { await send('Page.navigate', { url: `https://${HOST}/?sw=1` }); await sleep(2500); }
  out.swSawExtension = await evalJs(`(async () => {
    const reg = await navigator.serviceWorker.ready;
    const sw = navigator.serviceWorker.controller ?? reg.active;
    if (!sw) return 'sin-sw';
    return await new Promise((res) => { navigator.serviceWorker.addEventListener('message', (e) => res(e.data.seen), { once: true }); sw.postMessage('q'); setTimeout(() => res('sin-respuesta'), 3000); });
  })()`);
  out.swControlled = await evalJs('!!navigator.serviceWorker.controller');
  out.fontsLoaded = await evalJs(`document.fonts.ready.then(()=>[...document.fonts].filter(f=>f.status==='loaded').map(f=>f.family+':'+f.unicodeRange.slice(0,8)))`);
  // --- Alt+Shift y Alt+C con teclas reales sobre «una cuenta»: deben salir de los datos que la página recibió
  await send('Browser.grantPermissions', { permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'], origin: `https://${HOST}` }).catch(() => {});
  await send('Page.navigate', { url: `https://${HOST}/monitoring-panel/account-analysis?accountId=acc1` });
  await sleep(2500);
  const key = (type: string, k: string, code: string, vk: number, modifiers: number, text?: string) => send('Input.dispatchKeyEvent', { type, key: k, code, windowsVirtualKeyCode: vk, modifiers, ...(text ? { text } : {}) });
  const toast = () => evalJs(`document.querySelector('.gv-toast')?.textContent ?? ''`);
  await key('keyDown', 'Alt', 'AltLeft', 18, 1); await key('keyDown', 'Shift', 'ShiftLeft', 16, 9);
  await key('keyUp', 'Shift', 'ShiftLeft', 16, 1); await key('keyUp', 'Alt', 'AltLeft', 18, 0);
  await sleep(500);
  out.altShiftToast = await toast();
  out.altShiftClipboard = await evalJs(`navigator.clipboard.readText().catch(e=>'error:'+e.message)`);
  await key('keyDown', 'c', 'KeyC', 67, 1); await key('keyUp', 'c', 'KeyC', 67, 1);
  await sleep(500);
  out.altCToast = await toast();
  out.altCClipboard = await evalJs(`navigator.clipboard.readText().catch(e=>'error:'+e.message)`);
  out.contentScriptAttrs = await evalJs(`document.documentElement.getAttributeNames().filter(a=>a.startsWith('data-gv')||a.startsWith('data-gavriel')).join(',')`);
  // --- ¿Un depurador conectado (como el de la extensión de Claude) saltea el bloqueo de red?
  const linkTest = () => evalJs(`new Promise((res) => { const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = 'https://fonts.googleapis.com/css2?family=Geist:wght@400&display=swap&t=' + Math.random(); l.onload = () => res('cargó'); l.onerror = () => res('bloqueado'); document.head.append(l); setTimeout(() => res('sin respuesta'), 4000); })`);
  out.fontLinkWithoutNetworkDomain = await linkTest();
  // Pedido como el de la precarga de Chrome (sin destino de hoja de estilo): también debe bloquearse
  out.fontNoCorsFetch = await evalJs(`fetch('https://fonts.googleapis.com/css2?family=Geist:wght@400&display=swap&f=' + Math.random(), { mode: 'no-cors' }).then(() => 'cargó').catch(() => 'bloqueado')`);
  await send('Network.enable');
  out.fontLinkWithNetworkDomain = await linkTest();
  await send('Network.setCacheDisabled', { cacheDisabled: true });
  out.fontLinkWithCacheDisabled = await linkTest();
  await send('Fetch.enable', { patterns: [{ urlPattern: '*fonts.googleapis.com*' }] });
  ws.addEventListener('message', (m) => { const d = JSON.parse(m.data); if (d.method === 'Fetch.requestPaused') ws.send(JSON.stringify({ id: 99999, method: 'Fetch.continueRequest', params: { requestId: d.params.requestId } })); });
  out.fontLinkWithFetchInterception = await linkTest();
  await send('Fetch.disable');
  await send('Network.disable');
  // --- axios real (como Gavriel): el segundo pedido idéntico de la cuenta sale de memoria
  const before = hits['/api/accounts/acc1'] ?? 0;
  const run = (body: string) => evalJs(`(async () => { ${body} })()`);
  out.axios = await run(`
    const get = () => axios.get('/api/accounts/acc1', { headers: { Authorization: 'Bearer prueba' } });
    const a = await get(); const b = await get();
    return { name: [a.data.name, b.data.name], status: [a.status, b.status], etag: [a.headers.etag, b.headers.etag], newToken: [a.headers['x-new-token'] ?? null, b.headers['x-new-token'] ?? null] };
  `);
  out.axiosHitsAfterTwoGets = (hits['/api/accounts/acc1'] ?? 0) - before;
  await run(`await axios.post('/api/interventions/start', {}, { headers: { Authorization: 'Bearer prueba' } });`);
  await run(`await axios.get('/api/accounts/acc1', { headers: { Authorization: 'Bearer prueba' } });`);
  out.axiosHitsAfterWrite = (hits['/api/accounts/acc1'] ?? 0) - before;
  await run(`await axios.get('/api/accounts/acc1', { headers: { Authorization: 'Bearer otra-sesion' } });`);
  out.axiosHitsOtherSession = (hits['/api/accounts/acc1'] ?? 0) - before;
  // --- Avisos por tipo: base, luego eventos nuevos
  await evalJs("fetch('/api/events/accounts-with-pending-events').then((r) => r.json())");
  await sleep(300);
  await evalJs("fetch('/api/events/accounts-with-pending-events').then((r) => r.json())");
  await sleep(900);
  // El fondo puede tardar en aparecer en la lista (en Linux, en GitHub Actions, no estaba en el primer intento): se espera hasta 10 s
  let sw3: Json | undefined;
  for (let i = 0; i < 20 && !sw3; i++) {
    sw3 = (await (await fetch('http://127.0.0.1:9333/json/list')).json()).find((t: Json) => t.type === 'service_worker' && mine && t.url.includes(mine));
    if (!sw3) await sleep(500);
  }
  if (!sw3) {
    const list = (await (await fetch('http://127.0.0.1:9333/json/list')).json()) as Json[];
    throw new Error(`El fondo de la extensión no apareció en la lista de Chrome (id ${mine}; destinos: ${list.map((t) => `${t.type} ${String(t.url).slice(0, 60)}`).join(' | ')}; al arrancar: ${JSON.stringify(out.myTargets)})`);
  }
  const w3 = new WebSocket(sw3.webSocketDebuggerUrl);
  await new Promise((r) => (w3.onopen = r));
  out.notifications = await new Promise((r) => {
    w3.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id === 77) r(d.result?.result?.value); };
    w3.send(JSON.stringify({ id: 77, method: 'Runtime.evaluate', params: { expression: 'new Promise((res) => chrome.notifications.getAll((all) => res(Object.keys(all).sort())))', awaitPromise: true, returnByValue: true } }));
  });
  w3.close();
  // --- Reproductor: una pestaña de «Spotify» y el control desde la barra de Gavriel
  const music = await (await fetch('http://127.0.0.1:9333/json/new?https://open.spotify.com/', { method: 'PUT' })).json();
  const mws = new WebSocket(music.webSocketDebuggerUrl);
  await new Promise((r) => (mws.onopen = r));
  let mid = 0;
  const mpending = new Map<number, (d: Json) => void>();
  mws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id) mpending.get(d.id)?.(d); };
  const musicEval = (expression: string): Promise<Json> => new Promise<Json>((r) => { const i = ++mid; mpending.set(i, r); mws.send(JSON.stringify({ id: i, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } })); }).then((d) => d.result?.result?.value);
  await sleep(2500);
  await send('Page.bringToFront');
  await send('Page.navigate', { url: `https://${HOST}/monitoring-panel` });
  await sleep(3000);
  const bar = () => evalJs(`(() => { const r = document.querySelector('.gv-media'); if (!r) return null; return { hidden: r.hidden, title: r.querySelector('.gv-media-title').textContent, sub: r.querySelector('.gv-media-sub').textContent, play: r.querySelector('.gv-media-play').getAttribute('aria-label'), playing: r.classList.contains('gv-playing'), order: [...r.parentElement.children].map((c) => c.id || c.className.split(' ')[0] || c.tagName).join('>'), vol: r.querySelector('.gv-media-volume').value }; })()`);
  const press = (label: string) => evalJs(`document.querySelector('.gv-media [aria-label="${label}"]').click()`);
  out.mediaAttr = await evalJs("document.documentElement.getAttribute('data-gv-media')");
  out.musicBar = { inicial: await bar() };
  await press('Reproducir');
  await sleep(1500);
  out.musicBar.reproduciendo = { barra: await bar(), pestaña: await musicEval('window.__music()') };
  await press('Siguiente');
  await sleep(1200);
  out.musicBar.siguiente = { barra: await bar(), pestaña: await musicEval('window.__music()') };
  await evalJs(`(() => { const s = document.querySelector('.gv-media-volume'); s.value = '30'; s.dispatchEvent(new Event('input')); })()`);
  await sleep(800);
  out.musicBar.volumen = await musicEval('window.__music()');
  await press('Silenciar');
  await sleep(600);
  out.musicBar.silencio = await musicEval('window.__music()');
  await press('Pausar');
  await sleep(1200);
  out.musicBar.pausa = { barra: await bar(), pestaña: await musicEval('window.__music()') };
  mws.close();
  await fetch(`http://127.0.0.1:9333/json/close/${music.id}`);
  await sleep(1500);
  out.musicBar.cerrada = await bar();
  // --- Ronda de llamadas: Alt+Enter llama al siguiente contacto tildado, cortando la llamada en curso
  await send('Page.navigate', { url: `https://${HOST}/monitoring-panel/account-analysis?accountId=acc1` });
  await sleep(2500);
  await evalJs(`(() => {
    document.body.insertAdjacentHTML('beforeend', '<section id="rs"><p>Contactos de emergencia</p>' +
      ['Paula', 'Guillermo', 'Maria'].map((n, i) => '<div class="card"><span>' + i + '. ' + n + '</span><button aria-label="Llamar">c</button></div>').join('') +
      '</section><button id="fab" aria-label="Abrir softphone">tel</button><div id="softphone" hidden><button aria-label="Colgar">Colgar</button></div>');
    window.__rcalls = [];
    const fab = document.getElementById('fab'), phone = document.getElementById('softphone');
    document.querySelectorAll('#rs button[aria-label="Llamar"]').forEach((b) => b.addEventListener('click', () => {
      if (fab.className) return;
      window.__rcalls.push(b.parentElement.querySelector('span').textContent.replace(/^[0-9]+. /, ''));
      fab.className = 'bg-destructive';
    }));
    fab.addEventListener('click', () => { phone.hidden = false; });
    phone.querySelector('button').addEventListener('click', () => { fab.className = ''; phone.hidden = true; });
  })()`);
  await sleep(600);
  const altEnter = async () => {
    await key('keyDown', 'Alt', 'AltLeft', 18, 1);
    await key('keyDown', 'Enter', 'Enter', 13, 1);
    await key('keyUp', 'Enter', 'Enter', 13, 1);
    await key('keyUp', 'Alt', 'AltLeft', 18, 0);
    await sleep(2200);
  };
  const altEnterCut = async () => { await altEnter(); await sleep(5200); }; // con llamada en curso: corta y espera 5 s
  const roundView = () => evalJs(`JSON.stringify({ calls: window.__rcalls, colors: [...document.querySelectorAll('#rs .card')].map((c) => c.getAttribute('data-gv-round') ?? 'sin'), text: document.querySelector('.gv-round-text')?.textContent, checks: [...document.querySelectorAll('.gv-round-check')].map((c) => c.checked) })`).then(JSON.parse);
  out.round = { inicial: await roundView() };
  // se destilda a Guillermo con un clic real del tilde
  await evalJs(`document.querySelectorAll('.gv-round-check')[1].click()`);
  await sleep(400);
  await altEnter();
  out.round.llamada1 = await roundView();
  const antes = Date.now();
  await altEnterCut(); // con la llamada en curso: corta, espera 5 s y llama a la siguiente
  out.round.espera = Date.now() - antes;
  out.round.llamada2 = await roundView();
  await altEnterCut();
  await altEnterCut();
  out.round.llamada4 = await roundView();
  await altEnterCut();
  out.round.fin = { toast: await toast(), view: await roundView() };
  await evalJs(`document.querySelector('.gv-round-reset').click()`);
  await sleep(400);
  out.round.reiniciada = await roundView();
  await evalJs(`document.getElementById('rs').remove(); document.getElementById('fab').remove(); document.getElementById('softphone').remove()`);
  await sleep(400);

  // --- Marcador: los números se escriben solos en «Número…» (solo dígitos)
  await evalJs("document.body.insertAdjacentHTML('beforeend', '<div id=\"dial\"><input placeholder=\"Número…\"><textarea id=\"other\"></textarea></div>')");
  await sleep(300);
  const typeKey = async (k: string, code: string, vk: number) => { await key('keyDown', k, code, vk, 0, k.length === 1 ? k : undefined); await key('keyUp', k, code, vk, 0); };
  await typeKey('3', 'Digit3', 51); await typeKey('4', 'Digit4', 52); await typeKey('a', 'KeyA', 65); await typeKey('7', 'Digit7', 55);
  out.dial = { escrito: await evalJs("document.querySelector('input[placeholder=\"Número…\"]').value") };
  // con el foco en otro campo, los números van a ese campo y no al marcador
  await evalJs("document.getElementById('other').focus()");
  await typeKey('9', 'Digit9', 57);
  out.dial.otro = await evalJs("document.getElementById('other').value");
  out.dial.marcadorTrasOtro = await evalJs("document.querySelector('input[placeholder=\"Número…\"]').value");
  await evalJs("document.getElementById('dial').remove()");
  // --- Todo con el teclado: F etiqueta lo cliqueable (un div con onClick y un menú que abre con pointerdown, como Radix);
  // tecleando la etiqueta se activa; Tab llega al div y Enter lo activa
  await evalJs(`(() => { document.activeElement?.blur(); window.__kb = { card: 0, menu: 0 };
    document.body.insertAdjacentHTML('beforeend', '<div id="kbzone" style="position:fixed;top:120px;left:20px;z-index:9999;background:#222;padding:8px"><div id="kbcard" style="cursor:pointer;width:120px;height:30px">Tarjeta</div><button id="kbmenu" type="button">Menú</button></div>');
    document.getElementById('kbcard').addEventListener('click', () => window.__kb.card++);
    document.getElementById('kbmenu').addEventListener('pointerdown', () => window.__kb.menu++);
    return 'ok'; })()`);
  await sleep(200);
  await typeKey('f', 'KeyF', 70);
  await sleep(200);
  const kbLabels = (await evalJs(`JSON.stringify(['kbcard','kbmenu'].map((id) => { const r = document.getElementById(id).getBoundingClientRect(); const tag = [...document.querySelectorAll('.gv-hint')].find((t) => { const m = /translate\\((\\d+)px, (\\d+)px\\)/.exec(t.style.transform); return m && Math.abs(+m[1] - Math.round(r.left)) < 2 && Math.abs(+m[2] - Math.round(r.top)) < 2; }); return tag ? tag.textContent : null; }))`).then((v) => JSON.parse(String(v)))) as (string | null)[];
  out.keyboard = { labels: kbLabels, hints: await evalJs("document.querySelectorAll('.gv-hint').length") };
  const typeLabel = async (label: string | null) => { for (const ch of label ?? '') await typeKey(ch, `Key${ch.toUpperCase()}`, ch.toUpperCase().charCodeAt(0)); await sleep(250); };
  await typeLabel(kbLabels[1] ?? null); // el menú: tiene que recibir pointerdown
  await typeKey('f', 'KeyF', 70); await sleep(200);
  const cardLabel = (await evalJs(`(() => { const r = document.getElementById('kbcard').getBoundingClientRect(); const t = [...document.querySelectorAll('.gv-hint')].find((t) => t.style.transform === 'translate(' + Math.round(r.left) + 'px, ' + Math.round(r.top) + 'px)'); return t ? t.textContent : null; })()`)) as string | null;
  await typeLabel(cardLabel);
  out.keyboard.tras = await evalJs('JSON.stringify(window.__kb)').then((v) => JSON.parse(String(v)));
  out.keyboard.capaCerrada = await evalJs("document.querySelector('.gv-hints') === null");
  // Tab hasta la tarjeta y Enter
  await evalJs("document.getElementById('kbmenu').focus()");
  await key('keyDown', 'Tab', 'Tab', 9, 8); await key('keyUp', 'Tab', 'Tab', 9, 8); // Shift+Tab: vuelve a la tarjeta
  await sleep(200);
  out.keyboard.foco = await evalJs("document.activeElement?.id ?? ''");
  await typeKey('Enter', 'Enter', 13);
  await sleep(200);
  out.keyboard.trasEnter = await evalJs('window.__kb.card');
  await evalJs("document.getElementById('kbzone').remove()");
  // --- Colgar: Ctrl+Enter llama a hangup() del contexto de React, sin abrir el panel ni cambiar de pestaña
  await evalJs('window.__mountSip()');
  await sleep(500);
  // --- Silencio del micrófono: Alt+M y el botón, con el micrófono falso de Chrome
  await evalJs("navigator.mediaDevices.getUserMedia({ audio: true }).then((st) => { window.__mic = st.getAudioTracks()[0]; return 'ok'; })");
  await sleep(1200);
  const micView = () => evalJs("JSON.stringify({ enabled: window.__mic.enabled, button: !!document.querySelector('.gv-mutebtn'), pressed: document.querySelector('.gv-mutebtn')?.getAttribute('aria-pressed') ?? null })").then(JSON.parse);
  const altM = async () => { await key('keyDown', 'Alt', 'AltLeft', 18, 1); await key('keyDown', 'm', 'KeyM', 77, 1); await key('keyUp', 'm', 'KeyM', 77, 1); await key('keyUp', 'Alt', 'AltLeft', 18, 0); await sleep(700); };
  out.mic = { inicial: await micView() };
  await altM();
  out.mic.conAltM = await micView();
  await evalJs("document.querySelector('.gv-mutebtn').click()");
  await sleep(700);
  out.mic.conClic = await micView();
  await altM(); // silenciado otra vez: debe quedar así al colgar y reactivarse solo
  out.mic.silenciado = await micView();
  // Ctrl+Enter en llamada ya no corta: solo recuerda Alt+Q (11/12/2026)
  await key('keyDown', 'Control', 'ControlLeft', 17, 2); await key('keyDown', 'Enter', 'Enter', 13, 2);
  await key('keyUp', 'Enter', 'Enter', 13, 2); await key('keyUp', 'Control', 'ControlLeft', 17, 0);
  await sleep(500);
  out.mic.ctrlEnterEnLlamada = { clicks: await evalJs('window.__sipClicks'), aviso: await toast() };
  // Alt+Q corta
  await key('keyDown', 'Alt', 'AltLeft', 18, 1); await key('keyDown', 'q', 'KeyQ', 81, 1);
  await key('keyUp', 'q', 'KeyQ', 81, 1); await key('keyUp', 'Alt', 'AltLeft', 18, 0);
  await sleep(500);
  out.mic.trasColgar = await micView();
  out.sipClicks = await evalJs('window.__sipClicks');
  out.sipToast = await toast();
  // --- Mensajes de WhatsApp: la página pide sus eventos (dos veces: la segunda puede salir de memoria) y «,» los usa
  await evalJs("document.activeElement?.blur?.()");
  await evalJs("axios.get('/api/events?page=1&limit=20&accountId=acc1', { headers: { Authorization: 'Bearer prueba' } }).then(() => axios.get('/api/events?page=1&limit=20&accountId=acc1', { headers: { Authorization: 'Bearer prueba' } })).then(() => 1)");
  await sleep(400);
  out.waAntes = await evalJs("({ modal: document.body.style.pointerEvents, dialogos: document.querySelectorAll('[data-slot=\"dialog-content\"], [role=\"alertdialog\"]').length, foco: document.activeElement?.tagName, ruta: location.pathname + location.search })");
  await key('keyDown', ',', 'Comma', 188, 0, ','); await key('keyUp', ',', 'Comma', 188, 0);
  await sleep(300);
  out.whatsapp = await evalJs(`(() => ({
    items: [...document.querySelectorAll('.gv-wa-item .gv-wa-label')].map((e) => e.textContent),
    preview: document.querySelector('.gv-wa-preview')?.textContent ?? '',
  }))()`);
  await key('keyDown', 'Escape', 'Escape', 27, 0); await key('keyUp', 'Escape', 'Escape', 27, 0);
  await sleep(200);
  out.whatsapp.cerrada = await evalJs("document.querySelectorAll('.gv-wa').length");
  // --- Teclas solas: W abre los mensajes; escribiendo en un campo, W es una letra; G y esperar muestra las pantallas
  await evalJs("document.activeElement?.blur?.()");
  await key('keyDown', 'w', 'KeyW', 87, 0, 'w'); await key('keyUp', 'w', 'KeyW', 87, 0);
  await sleep(300);
  out.leader = { wa: await evalJs("document.querySelectorAll('.gv-wa').length") };
  await key('keyDown', 'Escape', 'Escape', 27, 0); await key('keyUp', 'Escape', 'Escape', 27, 0);
  await sleep(200);
  await evalJs("(() => { const i = document.createElement('input'); i.id = 'tipeo'; document.body.append(i); i.focus(); return 1; })()");
  for (const [k2, c2, v2] of [['w', 'KeyW', 87], ['1', 'Digit1', 49], ['g', 'KeyG', 71], ['n', 'KeyN', 78]] as const) {
    await key('keyDown', k2, c2, v2, 0, k2); await key('keyUp', k2, c2, v2, 0);
  }
  await sleep(300);
  out.leader.escrito = await evalJs("document.getElementById('tipeo').value");
  out.leader.waEscribiendo = await evalJs("document.querySelectorAll('.gv-wa, .gv-leader').length");
  await evalJs("document.getElementById('tipeo').remove(); document.activeElement?.blur?.(); 1");
  await key('keyDown', 'g', 'KeyG', 71, 0, 'g'); await key('keyUp', 'g', 'KeyG', 71, 0);
  await sleep(650);
  out.leader.menu = await evalJs("document.querySelector('.gv-leader')?.textContent ?? ''");
  await key('keyDown', 'Escape', 'Escape', 27, 0); await key('keyUp', 'Escape', 'Escape', 27, 0);
  await sleep(200);
  out.leader.menuDespues = await evalJs("document.querySelectorAll('.gv-leader').length");
  // --- Resolución en los eventos: una tarjeta con «Intervención [id]» recibe la línea con la resolución (un solo GET, recortado)
  await evalJs(`document.body.insertAdjacentHTML('beforeend', '<div id="evcard"><div class="r1"><span>Intervención</span> <span>[cmficticio000000000000001]</span></div><div class="r2"><span>Intervención</span> <span>[cmficticio000000000000001]</span></div></div>')`);
  await sleep(1500);
  out.ivnotes = await evalJs(`(() => ({
    lineas: [...document.querySelectorAll('#evcard .gv-ivres')].map((e) => e.textContent),
    debajo: document.querySelector('#evcard .r1')?.nextElementSibling?.className ?? '',
  }))()`);
  out.ivnotes.pedidos = hits['/api/interventions/cmxc'] ?? 0;
  // --- Rueda de cierre con plantillas: «.» y un número cierran la intervención contra la API y vuelven al panel sin recargar
  await evalJs("document.activeElement?.blur?.()");
  await evalJs("axios.get('/api/accounts/acc1', { headers: { Authorization: 'Bearer prueba' } }).then(() => 1)"); // la página manda su sesión (el puente la usa en memoria)
  await evalJs("window.__sinRecarga = 'misma-pagina'");
  await key('keyDown', '.', 'Period', 190, 0, '.'); await key('keyUp', '.', 'Period', 190, 0);
  await sleep(300);
  out.wheel = { abierta: await evalJs("document.querySelectorAll('.gv-wheel-slice').length") };
  await key('keyDown', '8', 'Digit8', 56, 0, '8'); await key('keyUp', '8', 'Digit8', 56, 0);
  await sleep(1500);
  out.wheel.patches = patches;
  out.wheel.ruta = await evalJs('location.pathname');
  out.wheel.misma = await evalJs('window.__sinRecarga');
  out.wheel.cerrada = await evalJs("document.querySelectorAll('.gv-wheel').length");
  out.netStatus = await evalJs(`document.documentElement.getAttribute('data-gv-net')`);
  ws.close();
} catch (e) {
  out.error = String(e);
} finally {
  chrome.kill();
  server.close();
}
console.log(JSON.stringify(out, null, 2));

// --- verificaciones
assert.equal(out.error, undefined, out.error);
assert.ok(out.loadUnpacked?.id, 'la extensión no cargó');
assert.ok(out.keyboard?.labels?.every((l: string | null) => !!l), `F debía etiquetar la tarjeta y el menú: ${JSON.stringify(out.keyboard)}`);
assert.deepEqual(out.keyboard.tras, { card: 1, menu: 1 }, 'las etiquetas debían cliquear la tarjeta (click) y el menú (pointerdown)');
assert.equal(out.keyboard.capaCerrada, true, 'la capa de pistas debía cerrarse al elegir');
assert.equal(out.keyboard.foco, 'kbcard', 'Shift+Tab debía llegar a la tarjeta (div cliqueable vuelto enfocable)');
assert.equal(out.keyboard.trasEnter, 2, 'Enter sobre la tarjeta enfocada debía cliquearla');
assert.deepEqual([...out.enabledRulesets].sort(), ['cache', 'fonts', 'push'], 'los conjuntos de reglas de caché y tipografías deben estar activos');
assert.equal(out.hits['/assets/index-ABCD1234.js'], 1, 'el archivo con hash debía bajarse una sola vez en tres cargas');
assert.equal(out.hits['/assets/plain.js'], 3, 'el archivo sin hash no debe guardarse (control)');
assert.equal(out.hits['/'], 3, 'la página principal debe pedirse siempre');
for (const name of ['beep', 'alarm', 'siren']) {
  assert.equal(out.hits[`/sounds/${name}.mp3`], undefined, `${name} debía estar bloqueado`);
}
assert.ok(out.hits['/sounds/ding.mp3'] >= 1, 'un sonido no silenciado debe descargarse');
assert.equal(out.hits['fonts.googleapis.com/css2'], undefined, 'el CSS de Google Fonts no debía pedirse');
assert.equal(out.hits['fonts.gstatic.com/x.woff2'], undefined, 'no debía pedirse nada a gstatic');
assert.equal(out.swControlled, true, 'la página debía quedar controlada por el service worker (como Gavriel)');
assert.deepEqual(out.swSawExtension, [], 'ningún pedido chrome-extension:// debe pasar por el service worker de la página');
assert.ok(out.fontsLoaded.some((f: string) => f.startsWith('Geist:')), 'Geist no cargó desde la extensión');
assert.ok(out.fontsLoaded.some((f: string) => f.startsWith('Geist Mono:')), 'Geist Mono no cargó desde la extensión');
assert.equal(out.altShiftToast, 'Copiado: Beto Gómez', 'Alt+Shift debía copiar al último contacto llamado desde los datos de la página');
assert.equal(out.altShiftClipboard, 'Beto Gómez');
// Windows entrega el portapapeles con CRLF
assert.equal(out.altCClipboard.replaceAll(String.fromCharCode(13, 10), String.fromCharCode(10)), 'Estimado/a cliente: *CLIENTE FICTICIO*\nAlarma de: *CALLE FICTICIA 100, RAFAELA · Santa Fe*');
assert.deepEqual(out.axios.name, ['CLIENTE FICTICIO', 'CLIENTE FICTICIO'], 'axios debía recibir la cuenta las dos veces');
assert.deepEqual(out.axios.status, [200, 200]);
assert.equal(out.axiosHitsAfterTwoGets, 1, 'el segundo pedido idéntico debía salir de memoria (1 solo pedido al servidor)');
assert.equal(out.axios.etag[1], out.axios.etag[0], 'la copia en memoria conserva las cabeceras');
assert.equal(out.axios.newToken[1], null, 'la copia en memoria no devuelve un token de renovación viejo');
assert.equal(out.axiosHitsAfterWrite, 2, 'después de una escritura el pedido debe volver al servidor');
// Gavriel rota el token en cada pedido: la clave del caché no lo incluye (desde v0.60), así que otro token reutiliza la copia
assert.equal(out.axiosHitsOtherSession, 2, 'con otro token (rotado) la copia vigente se reutiliza');
// El CSS de Geist se redirige a uno vacío de la extensión: responde bien (sin error en el service worker de Gavriel) y Google nunca lo recibe
assert.equal(out.fontNoCorsFetch, 'cargó', 'el pedido sin destino de hoja de estilo también debe redirigirse');
assert.equal(out.fontLinkWithoutNetworkDomain, 'cargó');
assert.equal(hits['fonts.googleapis.com/css2'], undefined, 'ningún pedido de prueba llegó a Google');
assert.deepEqual(out.notifications, ['gv-alert-acc8-E301-2', 'gv-alert-acc9-E130-2'], 'debían avisar el E130 (+1) y el E301 nuevos, y no la restauración ni lo que no cambió');
assert.equal(out.musicBar.inicial?.hidden, false, 'el reproductor debía aparecer con una pestaña de Spotify abierta');
assert.equal(out.musicBar.inicial.title, 'Tema 1');
assert.equal(out.musicBar.inicial.sub, 'Banda de prueba · Spotify');
assert.match(out.musicBar.inicial.order, /^flex>BUTTON>gv-media>monitoring-panel-view-buttonset(>|$)/, 'debía ir entre el parlante y las vistas');
assert.equal(out.musicBar.reproduciendo.pestaña.paused, false, 'el botón de reproducir debía hacer sonar la pestaña de música');
assert.equal(out.musicBar.reproduciendo.barra.play, 'Pausar');
assert.equal(out.musicBar.reproduciendo.barra.playing, true);
assert.equal(out.musicBar.siguiente.pestaña.track, 2);
assert.equal(out.musicBar.siguiente.barra.title, 'Tema 2');
assert.equal(out.musicBar.volumen.volume, 0.3);
assert.equal(out.musicBar.silencio.muted, true);
assert.equal(out.musicBar.pausa.pestaña.paused, true);
assert.equal(out.musicBar.pausa.barra.play, 'Reproducir');
assert.ok(out.musicBar.cerrada === null || out.musicBar.cerrada.hidden === true, 'al cerrar la pestaña de música el reproductor debía desaparecer');
assert.deepEqual(out.round.inicial.checks, [true, true, true], 'todos los contactos nacen tildados');
assert.equal(out.round.inicial.text, 'Ronda 1 de 2 · 0/3 llamados');
assert.deepEqual(out.round.llamada1.calls, ['Paula'], 'Alt+Enter debía llamar al primero');
assert.ok(out.round.espera >= 5000, 'tras cortar debía esperar 5 s antes de llamar al siguiente');
assert.equal(out.round.llamada1.colors[0], 'calling', 'el que está llamando va en verde');
assert.deepEqual(out.round.llamada2.calls, ['Paula', 'Maria'], 'con llamada en curso corta y llama al siguiente tildado (saltea a Guillermo)');
assert.equal(out.round.llamada2.colors[0], 'once', 'llamado una vez va en amarillo');
assert.equal(out.round.llamada2.colors[1], 'off', 'el destildado queda atenuado');
assert.deepEqual(out.round.llamada4.calls, ['Paula', 'Maria', 'Paula', 'Maria'], 'la segunda ronda vuelve al primero');
assert.deepEqual(out.round.llamada4.colors, ['twice', 'off', 'calling'], 'rojo a los llamados dos veces');
assert.match(out.round.fin.toast, /Ronda terminada/, 'tras la segunda ronda avisa que terminó');
assert.equal(out.round.fin.view.calls.length, 4, 'no se llama de más');
assert.deepEqual(out.round.reiniciada.checks, [true, true, true], '«Reiniciar ronda» vuelve a tildar todo');
assert.equal(out.round.reiniciada.text, 'Ronda 1 de 2 · 0/3 llamados');
assert.deepEqual(out.mic.inicial, { enabled: true, button: true, pressed: 'false' }, 'durante la llamada debe aparecer el botón de micrófono');
assert.equal(out.mic.conAltM.enabled, false, 'Alt+M debía silenciar la pista de audio');
assert.equal(out.mic.conAltM.pressed, 'true');
assert.equal(out.mic.conClic.enabled, true, 'el clic en el botón debía reactivarlo');
assert.equal(out.mic.silenciado.enabled, false);
assert.equal(out.mic.ctrlEnterEnLlamada.clicks.hangup, 0, 'Ctrl+Enter en llamada NO debe cortar');
assert.match(out.mic.ctrlEnterEnLlamada.aviso, /Alt\+Q/, 'Ctrl+Enter en llamada debe recordar Alt+Q');
assert.equal(out.mic.trasColgar.enabled, true, 'al colgar (Alt+Q) el micrófono debe volver a quedar activo');
assert.equal(out.mic.trasColgar.button, false, 'sin llamada no hay botón');
assert.equal(out.dial.escrito, '347', 'los dígitos debían escribirse solos en el marcador (y la letra no)');
assert.equal(out.dial.otro, '9', 'con otro campo enfocado, el número va a ese campo');
assert.equal(out.dial.marcadorTrasOtro, '347');
assert.equal(out.sipClicks.hangup, 1, 'Ctrl+Enter debía llamar una vez a hangup() del softphone');
assert.equal(out.sipClicks.panel, 0, 'no debía abrir el panel del softphone');
assert.equal(out.sipToast, 'Llamada cortada');
assert.deepEqual(out.whatsapp.items.slice(0, 2), ['bur', 'pow'], '«,» debía sugerir primero bur y pow por los eventos de la cuenta');
assert.equal(out.whatsapp.items.length, 10, 'debían estar las 10 plantillas');
assert.ok(out.whatsapp.preview.includes('* Zona 6: Escalera (PMD85)'), 'el mensaje debía traer la zona del evento');
assert.equal(out.whatsapp.cerrada, 0, 'Esc debía cerrar los mensajes');
assert.equal(out.leader.wa, 1, 'W sola debía abrir los mensajes de WhatsApp');
assert.equal(out.leader.escrito, 'w1gn', 'escribiendo en un campo, las teclas solas tienen que escribirse');
assert.equal(out.leader.waEscribiendo, 0, 'escribiendo no se abre nada');
assert.match(out.leader.menu, /Cuentas/, 'G y esperar: aparece el menú de pantallas');
assert.equal(out.leader.menuDespues, 0, 'Esc cierra el menú');
assert.equal(out.ivnotes.lineas.length, 2, 'cada fila de intervención debía tener su resolución');
assert.match(out.ivnotes.lineas[0], /nsr por apagado/);
assert.match(out.ivnotes.lineas[0], /Operadora Uno/);
assert.doesNotMatch(out.ivnotes.lineas[0], /CALLE SECRETA|op@x.com/, 'no debe cruzar nada más que lo que se muestra');
assert.equal(out.ivnotes.debajo, 'gv-ivres', 'la resolución va justo debajo de la fila de la intervención');
assert.equal(out.ivnotes.pedidos, 1, 'dos filas de la misma intervención: un solo pedido');
assert.equal(out.wheel.abierta, 10, '«.» dentro de una cuenta debía abrir la rueda con diez plantillas');
assert.deepEqual(out.wheel.patches, [{ path: '/api/interventions/int-acc1', body: { currentStatus: 'closed', categoryId: 'c90', resolution: 'Dispositivo Restaura la Comunicación Correctamente.' } }], 'el 8 debía cerrar con la categoría 90 y su resolución');
assert.equal(out.wheel.ruta, '/monitoring-panel', 'tras cerrar debía volver al panel');
assert.equal(out.wheel.misma, 'misma-pagina', 'volver al panel no debe recargar la página');
assert.equal(out.wheel.cerrada, 0, 'la rueda debía cerrarse');
const net = JSON.parse(out.netStatus ?? '{}');
assert.deepEqual([...(net.rulesets ?? [])].sort(), ['cache', 'fonts', 'push'], 'el fondo debe publicar las reglas activas');
assert.equal(net.dynamic, 3, 'el fondo debe publicar los sonidos bloqueados');
assert.equal(net.error, null);
assert.match(out.contentScriptAttrs, /data-gavriel-mute/, 'los content scripts no arrancaron');
console.log('OK: caché, bloqueo de sonidos y content scripts verificados');
process.exit(0);
