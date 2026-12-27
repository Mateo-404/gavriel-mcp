import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { createMiguelAccount } from '../../src/content/miguel-account';
import { createMiguelChat } from '../../src/content/miguel-chat';
import { until } from '../until';

const UUID = '5267906e-8a85-42d8-82b9-ead8dfec1a23';
type Rt = { sendMessage: unknown; connect: unknown };
const runtime = (globalThis as unknown as { chrome: { runtime: Rt } }).chrome.runtime;
const original = { sendMessage: runtime.sendMessage, connect: runtime.connect };
let sent: { method: string; path: string; body?: unknown }[] = [];
let streams: { serial: string; channel: number; fps: number; codec?: string; wall?: boolean; hd?: boolean }[] = [];
let disconnected = 0;

const DATA: Record<string, unknown> = {
  '/api/paneles': { paneles: [{ marca: 'hpp', id: 'Q1', cuenta: '0100', nombre: 'Casa', modelo: 'AX PRO' }] },
  '/api/hpp/panel/Q1': { host: { ACConnect: true, faultNum: 0, EzvizNetwork: 'wifi' }, areas: [{ id: 1, name: 'Casa', arming: 'away', enabled: true }], zones: [{ id: 3, name: 'Patio', bypassed: true }, { id: 4, name: 'Fondo', status: 'offline' }] },
  '/api/hpp/panel/Q1/network': {
    battery: { percent: 90, voltage: '13.5', status: 'normal' },
    wifi: { ssid: 'CASA-2.4', signal: 80 },
    cellular: { enabled: true, operador: 'Claro', apn: 'igprs.claro.com.ar', dataMB: 10 },
    isup: [{ server: '200.1.2.3:7660', registered: true }],
    ip: { address: '192.168.0.9', gateway: '192.168.0.1' },
  },
  '/api/asistente/ficha/0100': { estado: 'active', eventos72h: { total: 3, porTipo: [{ nombre: 'BUR', n: 3 }] }, deuda: { deudor: false } },
  '/api/dispositivos/cuenta/0100': { equipos: [{ serial: 'NVR1', nombre: 'Grabador', modelo: 'DS-7104HGHI', tipo: 'video', online: true, marca: 'Hikvision', nubes: ['Hik-Partner Pro'] }] },
  '/api/dispositivos/cuenta/0200': { equipos: [{ serial: 'NVR8', nombre: 'Grabador', modelo: 'DS-7108HGHI', tipo: 'video', online: true, marca: 'Hikvision', nubes: ['Hik-Partner Pro'] }] },
  // Alarma 1478: el grabador «1478» está en su cuenta de video 14781; el otro grabador de Gavriel Miguel no lo tiene
  '/api/dispositivos/cuenta/1478': { equipos: [{ serial: 'PDX1', nombre: '1478', modelo: 'SP4000', tipo: 'panel', online: false, marca: 'PARADOX', nubes: [] }] },
  '/api/dispositivos/cuenta/14781': { equipos: [{ serial: 'K266', nombre: '1478', modelo: 'DS-7204HGHI-M1', tipo: 'video', online: true, marca: 'Hikvision', nubes: ['Hik-Partner Pro'] }] },
  '/api/mensajes': { yo: 'yo', canales: [{ id: UUID, nombre: 'General', noLeidos: 1 }], personas: [] },
  [`/api/mensajes/${UUID}`]: { mensajes: [{ id: 'm1', de: 'ana', texto: 'hola equipo', en: '2026-12-13T10:00:00Z' }] },
};

beforeEach(() => {
  sent = [];
  streams = [];
  disconnected = 0;
  runtime.sendMessage = async (m: { type: string; method: string; path: string; body?: unknown }) => {
    if (m.type !== 'gv-miguel') return null;
    sent.push({ method: m.method, path: m.path, ...(m.body === undefined ? {} : { body: m.body }) });
    if (m.method !== 'GET') return { ok: true, status: 200, data: {} };
    return m.path in DATA ? { ok: true, status: 200, data: DATA[m.path] } : { ok: false, status: 404, error: 'Miguel no tiene ese dato.' };
  };
  runtime.connect = () => ({
    onMessage: { addListener(fn: (m: unknown) => void) { frameSinks.push(fn); } },
    onDisconnect: { addListener() {} },
    postMessage: (m: { serial: string; channel: number; fps: number; codec?: string; wall?: boolean; hd?: boolean }) => streams.push(m),
    disconnect: () => disconnected++,
  });
});

/** happy-dom trae un IntersectionObserver vacío: este avisa enseguida, y `offscreen` marca lo que quedó fuera de la pantalla. */
let offscreen: (el: Element) => boolean = () => false;
const realIO = globalThis.IntersectionObserver;
class FakeIO {
  private readonly cb: (e: { target: Element; isIntersecting: boolean }[]) => void;
  constructor(cb: (e: { target: Element; isIntersecting: boolean }[]) => void) {
    this.cb = cb;
  }
  observe(target: Element): void {
    queueMicrotask(() => this.cb([{ target, isIntersecting: !offscreen(target) }]));
  }
  unobserve(): void {}
  disconnect(): void {}
}
beforeEach(() => {
  offscreen = () => false;
  (globalThis as { IntersectionObserver: unknown }).IntersectionObserver = FakeIO;
});
afterEach(() => {
  globalThis.IntersectionObserver = realIO;
});

/** Manda un cuadro de video a cada conexión abierta (la pared muestra solo las que dan imagen). */
const frameSinks: ((m: unknown) => void)[] = [];
const sendFrames = (): void => {
  (globalThis as { createImageBitmap?: unknown }).createImageBitmap = async () => ({ width: 1280, height: 720, close() {} });
  for (const fn of frameSinks) fn({ frame: 'AA==' });
};

afterEach(() => {
  frameSinks.length = 0;
  runtime.sendMessage = original.sendMessage;
  runtime.connect = original.connect;
  document.body.innerHTML = '';
});

describe('pestaña Miguel en la cuenta', () => {
  test('aparece junto a las de Gavriel; muestra armado, ficha y equipos; otra pestaña la cierra', async () => {
    document.body.innerHTML = `<div id="tabs"><div role="tablist"><button role="tab" class="t" aria-selected="true">Historial de eventos</button><button role="tab" class="t" id="notas">Notas</button></div><div role="tabpanel">eventos</div></div>`;
    const mg = createMiguelAccount({ accountNumber: () => '0100', configured: async () => true });
    mg.setEnabled(true);
    mg.scan();
    expect(await until(() => !!document.querySelector('.gv-mg-tab'))).toBe(true);
    const tab = document.querySelector<HTMLElement>('.gv-mg-tab')!;
    expect(tab.className).toContain('t'); // con el estilo de las pestañas de Gavriel
    expect(tab.querySelector('svg')).not.toBeNull(); // con ícono, como Historial, Notas y Tickets
    tab.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    expect(await until(() => /Equipos/.test(document.querySelector('.gv-mg')?.textContent ?? ''))).toBe(true);
    const text = document.querySelector('.gv-mg')!.textContent!;
    expect(text).toContain('Armada total');
    expect(text).toContain('Anuladas: Patio');
    expect(text).toContain('Sin comunicación: Fondo');
    expect(text).toContain('BUR 3');
    expect(text).toMatch(/Dato de Miguel/);
    // Salud del panel: 220 V, batería, medio en línea, SIM de respaldo y enlace ISUP, tal como lo informa el equipo
    const health = document.querySelector('.gv-mg-health')!.textContent!;
    for (const dato of ['220 V OK', 'Batería 90 %', 'En línea por WiFi', 'Celular en respaldo · Claro', 'ISUP registrado']) expect(health).toContain(dato);
    // Cada sección con su ícono de color
    expect([...document.querySelectorAll('.gv-mg-sec h3 svg')].map((s) => s.getAttribute('class'))).toEqual(['gv-mg-ico-arm', 'gv-mg-ico-ficha', 'gv-mg-ico-eq']);
    expect(document.getElementById('tabs')!.classList.contains('gv-mg-on')).toBe(true); // el panel de Gavriel se oculta
    expect(streams).toEqual([]); // las cámaras van en la columna de Gavriel, no acá
    // Solo lecturas
    expect(sent.every((s) => s.method === 'GET')).toBe(true);
    document.getElementById('notas')!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(document.querySelector('.gv-mg')).toBeNull();
    mg.setEnabled(false);
  });

  test('sin clave no aparece nada ni se consulta a Miguel', async () => {
    document.body.innerHTML = `<div role="tablist"><button role="tab">Historial de eventos</button></div>`;
    const mg = createMiguelAccount({ accountNumber: () => '0100', configured: async () => false });
    mg.setEnabled(true);
    mg.scan();
    await new Promise((r) => setTimeout(r, 50));
    expect(document.querySelector('.gv-mg-tab')).toBeNull();
    expect(sent).toEqual([]);
    mg.setEnabled(false);
  });
});

describe('mensajería en el menú lateral', () => {
  test('otro ítem del menú cierra la Mensajería aunque la ruta no cambie (abierta desde el panel → «Panel»)', async () => {
    document.body.innerHTML = `<nav aria-label="Navegación principal" class="app-rail"><a href="/monitoring-panel" class="app-rail-item relative"><span>Panel</span></a><a href="/x" class="app-rail-item relative">x</a></nav><div class="layout-content"></div>`;
    const chat = createMiguelChat({ configured: async () => true });
    chat.setEnabled(true);
    chat.scan();
    expect(await until(() => !!document.querySelector('.gv-mgc-nav'))).toBe(true);
    document.querySelector<HTMLElement>('.gv-mgc-nav')!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
    expect(document.documentElement.hasAttribute('data-gv-mgc-open')).toBe(true);
    const panelLink = document.querySelector<HTMLAnchorElement>('a[href="/monitoring-panel"]')!;
    panelLink.addEventListener('click', (e) => e.preventDefault()); // happy-dom no navega
    panelLink.querySelector('span')!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
    expect(document.documentElement.hasAttribute('data-gv-mgc-open')).toBe(false);
    expect(document.querySelector('.gv-mgc-nav')!.classList.contains('active')).toBe(false);
    chat.setEnabled(false);
  });

  test('ítem con el estilo de Gavriel; abre canales, mensajes agrupados, manda con Enter, marca visto; Esc cierra', async () => {
    document.body.innerHTML = `<nav aria-label="Navegación principal" class="app-rail"><a href="/" class="app-rail-item relative active"><i class="pi pi-home"></i><span class="app-rail-label">Inicio</span></a><a href="/x" class="app-rail-item relative"><i class="pi pi-map"></i><span class="app-rail-label">Mapa</span></a></nav>`;
    const chat = createMiguelChat({ configured: async () => true });
    chat.setEnabled(true);
    chat.scan();
    expect(await until(() => !!document.querySelector('.gv-mgc-nav'))).toBe(true);
    const item = document.querySelector<HTMLAnchorElement>('.gv-mgc-nav')!;
    expect(item.tagName).toBe('A'); // como los de Gavriel: un botón llevaba el fondo gris de Chrome
    expect(item.classList.contains('app-rail-item')).toBe(true);
    expect(item.classList.contains('active')).toBe(false);
    expect(item.querySelector('i.pi.pi-comments')).not.toBeNull();
    item.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
    expect(item.classList.contains('active')).toBe(true);
    expect(await until(() => !!document.querySelector('.gv-mgc-item'))).toBe(true);
    expect(document.querySelector('.gv-mgc-badge')!.textContent).toBe('1');
    document.querySelector<HTMLButtonElement>('.gv-mgc-item')!.click();
    expect(await until(() => !!document.querySelector('.gv-mgc-bub'))).toBe(true);
    expect(document.querySelector('.gv-mgc-who')!.textContent).toBe('ana');
    expect(document.querySelector('.gv-mgc-text')!.textContent).toBe('hola equipo');
    expect(await until(() => sent.some((x) => x.path === `/api/mensajes/${UUID}/visto`))).toBe(true);
    expect(sent.find((x) => x.path.endsWith('/visto'))!.body).toEqual({ ids: ['m1'] });
    const input = document.querySelector<HTMLTextAreaElement>('.gv-mgc-compose')!;
    input.value = '  listo  ';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    expect(await until(() => sent.some((x) => x.method === 'POST' && x.path === `/api/mensajes/${UUID}`))).toBe(true);
    expect(sent.find((x) => x.method === 'POST' && x.path === `/api/mensajes/${UUID}`)!.body).toEqual({ texto: 'listo' });
    let gavrielSawEsc = false;
    const gavriel = () => (gavrielSawEsc = true);
    document.addEventListener('keydown', gavriel, true); // el «Volver a panel» de Gavriel
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    document.removeEventListener('keydown', gavriel, true);
    expect(document.querySelector('.gv-mgc')).toBeNull();
    expect(gavrielSawEsc).toBe(false);
    expect(item.classList.contains('active')).toBe(false);
    chat.setEnabled(false);
  });

  test('bitácora: plantilla si está vacía, autoguardado con base', async () => {
    DATA['/api/mensajes/bitacora/hoja'] = { hoy: '2026-12-13', hoja: { fecha: '2026-12-13', texto: '', actualizado: 'T1' }, plantillaInicial: '## Turno', trabadaPor: null };
    document.body.innerHTML = `<nav aria-label="Navegación principal"><a href="/x" class="app-rail-item relative">x</a></nav>`;
    const chat = createMiguelChat({ configured: async () => true });
    chat.setEnabled(true);
    chat.scan();
    expect(await until(() => !!document.querySelector('.gv-mgc-nav'))).toBe(true);
    chat.toggle();
    [...document.querySelectorAll<HTMLButtonElement>('.gv-mgc-tab')][1]!.click();
    expect(await until(() => !!document.querySelector('.gv-mgc-sheet'))).toBe(true);
    const area = document.querySelector<HTMLTextAreaElement>('.gv-mgc-sheet')!;
    expect(area.value).toBe('## Turno');
    area.value = '## Turno\nTodo tranquilo';
    area.dispatchEvent(new Event('input'));
    area.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true, cancelable: true }));
    expect(await until(() => sent.some((x) => x.method === 'PUT'))).toBe(true);
    expect(sent.find((x) => x.method === 'PUT')).toEqual({ method: 'PUT', path: '/api/mensajes/bitacora/hoja/2026-12-13', body: { texto: '## Turno\nTodo tranquilo', base: 'T1' } });
    chat.setEnabled(false);
  });
});

describe('video de Miguel en los cuadros de Gavriel', () => {
  const tile = (ch: number, live = true) =>
    `<div class="relative min-h-0 flex-1"><video></video><div><span class="truncate">33501 · Canal ${ch}</span><div>0100 · Cuenta</div>${live ? '<span>EN VIVO</span>' : ''}</div><div class="absolute inset-0 flex flex-col">SIN CONEXIÓN</div></div>`;

  test('pide el grabador de la cuenta y abre el video del canal del rótulo, solo en vivo', async () => {
    const { createMiguelVideoSwap } = await import('../../src/content/miguel-video-swap');
    const proto = HTMLCanvasElement.prototype as unknown as { getContext: unknown };
    const real = proto.getContext;
    proto.getContext = () => ({ drawImage() {}, transferFromImageBitmap() {} }); // happy-dom no trae canvas 2D
    document.body.innerHTML = tile(2) + tile(3, false);
    const swap = createMiguelVideoSwap({ accountNumber: () => '0100', configured: async () => true });
    swap.setEnabled(true);
    swap.setAutoShow(true);
    swap.scan();
    expect(await until(() => streams.length > 0)).toBe(true);
    expect(sent.map((x) => x.path)).toContain('/api/dispositivos/cuenta/0100');
    expect(streams).toEqual([{ serial: 'NVR1', channel: 2, fps: 8, codec: 'mjpeg', wall: false, hd: true }]); // el canal 3 está en grabación: queda Gavriel
    swap.setEnabled(false);
    expect(disconnected).toBe(1);
    proto.getContext = real;
  });

  test('agrega los canales del grabador que Gavriel no tiene, con el video de Miguel', async () => {
    const { createMiguelVideoSwap } = await import('../../src/content/miguel-video-swap');
    const proto = HTMLCanvasElement.prototype as unknown as { getContext: unknown };
    const real = proto.getContext;
    proto.getContext = () => ({ drawImage() {}, transferFromImageBitmap() {} });
    // Gavriel arma 4 cuadros aunque el grabador tenga 8 canales
    const slots = [1, 2, 3, 4].map((n) => `<div class="min-w-0 size-full min-h-0">${tile(n)}</div>`).join('');
    document.body.innerHTML = `<div id="grid">${slots}</div>`;
    const swap = createMiguelVideoSwap({ accountNumber: () => '0200', configured: async () => true });
    swap.setEnabled(true);
    swap.setAutoShow(true);
    swap.scan();
    expect(await until(() => document.querySelectorAll('.gv-mgv-extra').length === 4)).toBe(true);
    expect(await until(() => streams.length === 8)).toBe(true);
    const extras = [...document.querySelectorAll<HTMLElement>('.gv-mgv-extra')];
    expect(extras.map((x) => x.dataset.ch).sort()).toEqual(['5', '6', '7', '8']);
    expect(extras.every((x) => x.parentElement?.id === 'grid' && x.classList.contains('min-w-0'))).toBe(true);
    expect(streams.map((s) => s.channel).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    swap.setEnabled(false);
    expect(document.querySelectorAll('.gv-mgv-extra').length).toBe(0);
    proto.getContext = real;
  });

  test('con un solo cuadro (vista de una cámara) no agrega nada', async () => {
    const { createMiguelVideoSwap } = await import('../../src/content/miguel-video-swap');
    const proto = HTMLCanvasElement.prototype as unknown as { getContext: unknown };
    const real = proto.getContext;
    proto.getContext = () => ({ drawImage() {}, transferFromImageBitmap() {} });
    document.body.innerHTML = tile(1);
    const swap = createMiguelVideoSwap({ accountNumber: () => '0100', configured: async () => true });
    swap.setEnabled(true);
    swap.setAutoShow(true);
    swap.scan();
    expect(await until(() => streams.length > 0)).toBe(true);
    swap.scan();
    expect(document.querySelectorAll('.gv-mgv-extra').length).toBe(0);
    swap.setEnabled(false);
    proto.getContext = real;
  });

  test('F sin Miguel para la cuenta aprieta «Ver cámaras» de Gavriel; no con el foco en un campo', async () => {
    const { createMiguelVideoSwap } = await import('../../src/content/miguel-video-swap');
    document.body.innerHTML = '<button>Ver cámaras</button><input>';
    let clicks = 0;
    document.querySelector('button')!.addEventListener('click', () => clicks++);
    const swap = createMiguelVideoSwap({ accountNumber: () => '0100', configured: async () => false });
    const key = (target: Element, code = 'KeyF') => {
      const e = new KeyboardEvent('keydown', { key: 'f', code, bubbles: true, cancelable: true });
      Object.defineProperty(e, 'target', { value: target });
      return swap.onKey(e);
    };
    expect(key(document.querySelector('input')!)).toBe(false);
    expect(key(document.body)).toBe(true);
    expect(await until(() => clicks === 1)).toBe(true);
  });

  test('F abre la pared con TODAS las cámaras del grabador; clic y 1–9 dejan una sola; F y Esc vuelven', async () => {
    const { createMiguelVideoSwap } = await import('../../src/content/miguel-video-swap');
    const proto = HTMLCanvasElement.prototype as unknown as { getContext: unknown };
    const real = proto.getContext;
    proto.getContext = () => ({ drawImage() {}, transferFromImageBitmap() {} });
    document.body.innerHTML = '<button>Ver cámaras</button>';
    const swap = createMiguelVideoSwap({ accountNumber: () => '0100', configured: async () => true });
    const key = (init: KeyboardEventInit) => swap.onKey(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }));
    expect(key({ code: 'KeyF', key: 'f' })).toBe(true);
    expect(await until(() => document.querySelectorAll('.gv-wall-cell').length === 4)).toBe(true); // DS-7104: 4 canales
    expect(await until(() => streams.length === 4)).toBe(true);
    expect(streams.every((x) => x.serial === 'NVR1' && x.fps === 8)).toBe(true);
    expect(swap.isOpen()).toBe(true);
    expect(document.querySelectorAll('.gv-wall-cell:not([hidden])').length).toBe(0); // sin imagen todavía: no ocupan lugar
    sendFrames();
    expect(await until(() => document.querySelectorAll('.gv-wall-cell:not([hidden])').length === 4)).toBe(true);
    // 2: esa sola (se cierran las otras tres y se reabre la elegida con más cuadros por segundo)
    expect(key({ key: '2', code: 'Digit2' })).toBe(true);
    expect(document.querySelectorAll<HTMLElement>('.gv-wall-cell:not([hidden])').length).toBe(1);
    expect(streams.at(-1)).toEqual({ serial: 'NVR1', channel: 2, fps: 10, codec: 'mjpeg', wall: true, hd: true });
    // Esc: vuelve a la pared; F: cierra todo
    expect(key({ key: 'Escape', code: 'Escape' })).toBe(true);
    expect(document.querySelectorAll('.gv-wall-cell:not([hidden])').length).toBe(4);
    expect(key({ code: 'KeyF', key: 'f' })).toBe(true);
    expect(document.querySelector('.gv-wall')).toBeNull();
    expect(swap.isOpen()).toBe(false);
    expect(sent.every((x) => x.method === 'GET')).toBe(true);
    proto.getContext = real;
  });
});

describe('pared de cámaras: arranque escalonado y caída de Miguel', () => {
  test('abre una cámara por vez; si Miguel no responde a ninguna, un solo aviso y nada más reintenta en bucle', async () => {
    const { createMiguelVideoSwap } = await import('../../src/content/miguel-video-swap');
    const proto = HTMLCanvasElement.prototype as unknown as { getContext: unknown };
    const real = proto.getContext;
    proto.getContext = () => ({ drawImage() {}, transferFromImageBitmap() {} });
    document.body.innerHTML = '<button>Ver cámaras</button>';
    const swap = createMiguelVideoSwap({ accountNumber: () => '0100', configured: async () => true });
    swap.onKey(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, code: 'KeyF', key: 'f' }));
    expect(await until(() => streams.length === 1)).toBe(true);
    await Bun.sleep(100);
    expect(streams.length).toBe(1); // escalonadas: la segunda sale a los 350 ms
    expect(await until(() => streams.length === 4)).toBe(true);
    // Miguel colgado: las cuatro avisan 504 (el fondo cortó por tiempo)
    for (const fn of frameSinks) fn({ error: 'Miguel no responde.', status: 504 });
    expect(await until(() => /Miguel no está dando video/.test(document.querySelector('.gv-wall-empty')?.textContent ?? ''))).toBe(true);
    const before = streams.length;
    await Bun.sleep(600);
    expect(streams.length).toBe(before); // ni MJPEG ni reintentos de las cuatro: solo la sonda, más tarde
    swap.onKey(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, code: 'KeyF', key: 'f' }));
    proto.getContext = real;
  });
});

describe('candado junto al nombre de la cuenta', () => {
  test('naranja y cerrado si está armada; nada fuera de la cuenta; solo lecturas', async () => {
    const { createMiguelLock } = await import('../../src/content/miguel-lock');
    const before = location.pathname + location.search;
    history.replaceState(null, '', '/monitoring-panel/account-analysis?accountId=x');
    document.body.innerHTML = '<div class="layout-topbar"><div class="flex"><h1>1-CASA (HIK AX)</h1></div></div>';
    const lock = createMiguelLock({ accountNumber: () => '0100', configured: async () => true, events: () => [] });
    lock.setEnabled(true);
    expect(await until(() => document.querySelector('.gv-lock')?.classList.contains('gv-lock-armed') === true)).toBe(true);
    const node = document.querySelector<HTMLElement>('.gv-lock')!;
    expect(node.classList.contains('gv-lock-armed')).toBe(true);
    expect(node.previousElementSibling?.tagName).toBe('H1');
    expect(node.getAttribute('aria-label')).toBe('Armado');
    expect(document.querySelector('h1')!.textContent).toBe('1-CASA (HIK AX)'); // el título de Gavriel no se toca
    expect(sent.every((x) => x.method === 'GET')).toBe(true);
    lock.setEnabled(false);
    expect(document.querySelector('.gv-lock')).toBeNull();
    history.replaceState(null, '', before);
  });
});

describe('candado sin panel Hik', () => {
  test('usa el último evento de armado o desarmado; sin eventos queda gris «sin dato»', async () => {
    const { createMiguelLock } = await import('../../src/content/miguel-lock');
    const before = location.pathname + location.search;
    history.replaceState(null, '', '/monitoring-panel/account-analysis?accountId=y');
    document.body.innerHTML = '<div class="layout-topbar"><div class="flex"><h1>OTRA CUENTA</h1></div></div>';
    let evs: { id: string; interventionId: string; type: string; code: string; status: string; zone: null; ref: string; user: string; device: string; at: number }[] = [];
    const lock = createMiguelLock({ accountNumber: () => '0999', configured: async () => true, events: () => evs });
    lock.setEnabled(true);
    expect(await until(() => document.querySelector('.gv-lock')?.classList.contains('gv-lock-unknown') === true)).toBe(true);
    evs = [{ id: 'e1', interventionId: '', type: 'OPN', code: 'E401', status: 'processed', zone: null, ref: '', user: '', device: '', at: Date.now() }];
    lock.setEnabled(false);
    lock.setEnabled(true);
    expect(await until(() => document.querySelector('.gv-lock')?.classList.contains('gv-lock-disarmed') === true)).toBe(true);
    expect(document.querySelector('.gv-lock')!.getAttribute('title')).toContain('último evento');
    lock.setEnabled(false);
    history.replaceState(null, '', before);
  });
});

describe('video de Miguel: grabadores en las cuentas de video', () => {
  test('1478: busca en 14781 y reemplaza solo los cuadros del grabador que Miguel tiene', async () => {
    const { createMiguelVideoSwap } = await import('../../src/content/miguel-video-swap');
    const proto = HTMLCanvasElement.prototype as unknown as { getContext: unknown };
    const real = proto.getContext;
    proto.getContext = () => ({ drawImage() {}, transferFromImageBitmap() {} });
    const cell = (label: string) => `<div class="min-w-0"><div class="relative min-h-0 flex-1"><video></video><div><span class="truncate">${label}</span><span>EN VIVO</span></div></div></div>`;
    document.body.innerHTML = `<div id="grid">${[1, 2].map((n) => cell(`1478 · Canal ${n}`)).join('')}${[1, 2].map((n) => cell(`1478 Picone Gabriela (S-C) · Canal ${n}`)).join('')}</div>`;
    const swap = createMiguelVideoSwap({ accountNumber: () => '1478', configured: async () => true });
    swap.setEnabled(true);
    swap.setAutoShow(true);
    swap.scan();
    expect(await until(() => streams.length === 2)).toBe(true);
    expect(sent.map((x) => x.path)).toEqual(expect.arrayContaining(['/api/dispositivos/cuenta/1478', '/api/dispositivos/cuenta/14781', '/api/dispositivos/cuenta/14782', '/api/dispositivos/cuenta/14783']));
    expect(streams.map((x) => `${x.serial}:${x.channel}`).sort()).toEqual(['K266:1', 'K266:2']);
    expect(document.querySelectorAll('.gv-mgv-extra').length).toBe(0); // hay cuadros de otro grabador: no se agregan canales
    swap.setEnabled(false);
    proto.getContext = real;
  });
});

describe('video de Miguel en los cuadros en reposo', () => {
  test('pinta Miguel dentro de los botones «1478 · Canal N» de su grabador, sin tocar los de otro', async () => {
    const { createMiguelVideoSwap } = await import('../../src/content/miguel-video-swap');
    const proto = HTMLCanvasElement.prototype as unknown as { getContext: unknown };
    const real = proto.getContext;
    proto.getContext = () => ({ drawImage() {}, transferFromImageBitmap() {} });
    const btn = (label: string) => `<button class="flex min-h-16"><svg></svg><span class="line-clamp-2">${label}</span></button>`;
    document.body.innerHTML = `<div class="gap-1">${btn('1478 · Canal 1')}${btn('1478 · Canal 2')}${btn('1478 Picone Gabriela (S-C) · Canal 1')}</div>`;
    const swap = createMiguelVideoSwap({ accountNumber: () => '1478', configured: async () => true });
    swap.setEnabled(true);
    swap.setAutoShow(true);
    swap.scan();
    expect(await until(() => streams.length === 2)).toBe(true);
    expect(streams.map((x) => `${x.serial}:${x.channel}:${x.fps}:${x.codec}`).sort()).toEqual(['K266:1:4:mjpeg', 'K266:2:4:mjpeg']); // happy-dom no trae VideoDecoder: va en MJPEG
    swap.setEnabled(false);
    expect(document.querySelectorAll('.gv-mgv-idle').length).toBe(0);
    proto.getContext = real;
  });
});

describe('cámaras solo a pedido (autoCameras apagado)', () => {
  const setup = async (account: () => string | null) => {
    const { createMiguelVideoSwap } = await import('../../src/content/miguel-video-swap');
    const proto = HTMLCanvasElement.prototype as unknown as { getContext: unknown };
    const real = proto.getContext;
    proto.getContext = () => ({ drawImage() {}, transferFromImageBitmap() {} });
    const swap = createMiguelVideoSwap({ accountNumber: account, configured: async () => true });
    swap.setEnabled(true);
    return { swap, end: () => (swap.setEnabled(false), (proto.getContext = real)) };
  };
  const btn = (n: number) => `<button class="cam"><span>1478 · Canal ${n}</span></button>`;
  const page = `<button id="ver">Ver cámaras</button>${[1, 2, 3].map(btn).join('')}`;

  test('viene apagado de fábrica', async () => {
    const { SWITCH_DEFAULTS } = await import('../../src/shared/constants');
    expect(SWITCH_DEFAULTS.autoCameras).toBe(false);
  });

  test('al entrar a la cuenta no pide nada ni aprieta nada; «Ver cámaras» arranca; otra cuenta vuelve a esperar', async () => {
    let n = '1478';
    document.body.innerHTML = page;
    let clicks = 0;
    document.querySelector('#ver')!.addEventListener('click', () => clicks++);
    const { swap, end } = await setup(() => n);
    swap.scan();
    await Bun.sleep(400); // «no pasó nada»: hace falta tiempo
    swap.scan();
    expect([sent.length, streams.length, clicks]).toEqual([0, 0, 0]);
    document.querySelector<HTMLElement>('#ver')!.click();
    expect(await until(() => streams.length === 3)).toBe(true);
    expect(streams.every((x) => x.hd === false && x.wall === false)).toBe(true); // cuadros chicos: versión liviana
    n = '0100';
    swap.scan();
    expect(disconnected).toBe(3);
    const before = sent.length;
    await Bun.sleep(400);
    swap.scan();
    expect([sent.length, streams.length]).toEqual([before, 3]);
    end();
  });

  test('solo baja los cuadros que se ven', async () => {
    document.body.innerHTML = page;
    offscreen = (el) => /Canal 3/.test(el.textContent ?? '');
    const { end } = await setup(() => '1478');
    document.querySelector<HTMLElement>('.cam')!.click();
    expect(await until(() => streams.length === 2)).toBe(true);
    await Bun.sleep(350);
    expect(streams.map((x) => x.channel).sort()).toEqual([1, 2]);
    end();
  });

  test('F abre la pared sin haber pedido nada antes; al cerrarla no queda video de fondo', async () => {
    document.body.innerHTML = page;
    const { swap, end } = await setup(() => '1478');
    swap.scan();
    expect(sent.length).toBe(0);
    const f = () => swap.onKey(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, code: 'KeyF', key: 'f' }));
    expect(f()).toBe(true);
    expect(await until(() => streams.length === 4)).toBe(true);
    f();
    expect(disconnected).toBe(4);
    await Bun.sleep(400);
    expect(streams.length).toBe(4);
    end();
  });

  test('la pared arranca con los grabadores sin esperar a las otras marcas, que se suman después', async () => {
    document.body.innerHTML = page;
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => (release = r));
    const send = runtime.sendMessage as (m: { type: string; method: string; path: string }) => Promise<unknown>;
    runtime.sendMessage = async (m: { type: string; method: string; path: string }) => {
      if (m.path !== '/api/rtsp/camaras') return send(m);
      await gate;
      return { ok: true, status: 200, data: [{ id: 'cam9', nombre: 'Vereda', cuenta: '1478', online: true }] };
    };
    const { swap, end } = await setup(() => '1478');
    swap.onKey(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, code: 'KeyF', key: 'f' }));
    expect(await until(() => document.querySelectorAll('.gv-wall-cell').length === 4)).toBe(true);
    release();
    expect(await until(() => document.querySelectorAll('.gv-wall-cell').length === 5)).toBe(true);
    end();
  });

  test('un canal sin cámara no se prueba en MJPEG, no se reintenta y no gasta turno al reabrir', async () => {
    document.body.innerHTML = page;
    const { swap, end } = await setup(() => '0200'); // grabador de 8 canales
    const f = () => swap.onKey(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, code: 'KeyF', key: 'f' }));
    f();
    expect(await until(() => streams.length === 8, 5000)).toBe(true);
    for (const fn of frameSinks.slice(4)) fn({ error: 'El canal no existe o está offline', status: 502 });
    await Bun.sleep(700);
    expect(streams.length).toBe(8);
    f();
    streams = [];
    f();
    expect(await until(() => streams.length === 4)).toBe(true);
    await Bun.sleep(500);
    expect(streams.map((x) => x.channel)).toEqual([1, 2, 3, 4]);
    end();
  });

  test('si el reproductor de Gavriel pisa el video después, Miguel vuelve a ponerse con el cuadro siguiente', async () => {
    document.body.innerHTML = '<button id="ver">Ver cámaras</button><div><video></video><span>1478 · Canal 1</span><span>EN VIVO</span></div>';
    const stream = { getTracks: () => [] };
    const proto = HTMLCanvasElement.prototype as unknown as { captureStream?: unknown };
    const real = proto.captureStream;
    proto.captureStream = () => stream;
    const video = document.querySelector('video')!;
    Object.defineProperty(video, 'srcObject', { value: null, writable: true });
    const { end } = await setup(() => '1478');
    document.querySelector<HTMLElement>('#ver')!.click();
    expect(await until(() => streams.length === 1)).toBe(true);
    sendFrames();
    expect(await until(() => (video.srcObject as unknown) === stream)).toBe(true);
    video.srcObject = null; // lo que hace Gavriel
    await Bun.sleep(20);
    sendFrames();
    expect(await until(() => (video.srcObject as unknown) === stream)).toBe(true);
    end();
    proto.captureStream = real;
  });

  test('Miguel sin llegada a la nube («fetch failed»): no se abre además el MJPEG de cada cámara', async () => {
    document.body.innerHTML = page;
    const g = globalThis as unknown as { VideoDecoder?: unknown; EncodedVideoChunk?: unknown };
    g.VideoDecoder = g.EncodedVideoChunk = class {}; // con H.264 disponible: es el caso que antes duplicaba conexiones
    const { swap, end } = await setup(() => '0100');
    swap.onKey(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, code: 'KeyF', key: 'f' }));
    expect(await until(() => streams.length === 4)).toBe(true);
    expect(streams.every((x) => x.codec === 'h264')).toBe(true);
    for (const fn of frameSinks) fn({ error: 'fetch failed', status: 502 });
    await Bun.sleep(300);
    expect(streams.length).toBe(4);
    end();
    delete g.VideoDecoder;
    delete g.EncodedVideoChunk;
  });
});
