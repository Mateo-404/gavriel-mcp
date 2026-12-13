import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { createMiguelAccount } from '../../src/content/miguel-account';
import { createMiguelChat } from '../../src/content/miguel-chat';
import { until } from '../until';

const UUID = '5267906e-8a85-42d8-82b9-ead8dfec1a23';
type Rt = { sendMessage: unknown; connect: unknown };
const runtime = (globalThis as unknown as { chrome: { runtime: Rt } }).chrome.runtime;
const original = { sendMessage: runtime.sendMessage, connect: runtime.connect };
let sent: { method: string; path: string; body?: unknown }[] = [];
let streams: { serial: string; channel: number; fps: number }[] = [];
let disconnected = 0;

const DATA: Record<string, unknown> = {
  '/api/paneles': { paneles: [{ marca: 'hpp', id: 'Q1', cuenta: '0100', nombre: 'Casa', modelo: 'AX PRO' }] },
  '/api/hpp/panel/Q1': { host: { ACConnect: true, faultNum: 0 }, areas: [{ id: 1, name: 'Casa', arming: 'away', enabled: true }], zones: [{ id: 3, name: 'Patio', bypassed: true }] },
  '/api/asistente/ficha/0100': { estado: 'active', eventos72h: { total: 3, porTipo: [{ nombre: 'BUR', n: 3 }] }, deuda: { deudor: false } },
  '/api/dispositivos/cuenta/0100': { equipos: [{ serial: 'NVR1', nombre: 'Grabador', modelo: 'DS-7104HGHI', tipo: 'video', online: true, marca: 'Hikvision', nubes: ['Hik-Partner Pro'] }] },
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
    onMessage: { addListener() {} },
    onDisconnect: { addListener() {} },
    postMessage: (m: { serial: string; channel: number; fps: number }) => streams.push(m),
    disconnect: () => disconnected++,
  });
});

afterEach(() => {
  runtime.sendMessage = original.sendMessage;
  runtime.connect = original.connect;
  document.body.innerHTML = '';
});

describe('pestaña Miguel en la cuenta', () => {
  test('aparece junto a las de Gavriel; muestra armado, ficha y cámaras; F = todas; otra pestaña la cierra y corta el video', async () => {
    document.body.innerHTML = `<div id="tabs"><div role="tablist"><button role="tab" class="t" aria-selected="true">Historial de eventos</button><button role="tab" class="t" id="notas">Notas</button></div><div role="tabpanel">eventos</div></div>`;
    const mg = createMiguelAccount({ accountNumber: () => '0100', configured: async () => true });
    mg.setEnabled(true);
    mg.scan();
    expect(await until(() => !!document.querySelector('.gv-mg-tab'))).toBe(true);
    const tab = document.querySelector<HTMLElement>('.gv-mg-tab')!;
    expect(tab.className).toContain('t'); // con el estilo de las pestañas de Gavriel
    tab.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    expect(await until(() => !!document.querySelector('.gv-mg-tile'))).toBe(true);
    const text = document.querySelector('.gv-mg')!.textContent!;
    expect(text).toContain('Armada total');
    expect(text).toContain('Anuladas: Patio');
    expect(text).toContain('BUR 3');
    expect(text).toMatch(/Dato de Miguel/);
    expect(document.getElementById('tabs')!.classList.contains('gv-mg-on')).toBe(true); // el panel de Gavriel se oculta
    expect(streams).toEqual([{ serial: 'NVR1', channel: 1, fps: 6 }]);
    // F: las 4 cámaras del DS-7104 a la vez
    const f = new KeyboardEvent('keydown', { code: 'KeyF', key: 'f', bubbles: true, cancelable: true });
    expect(mg.onKey(f)).toBe(true);
    expect(document.querySelectorAll('.gv-mg-grid .gv-mg-tile').length).toBe(4);
    // Solo lecturas
    expect(sent.every((s) => s.method === 'GET')).toBe(true);
    // Otra pestaña de Gavriel: se cierra la de Miguel y se corta el video
    document.getElementById('notas')!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(document.querySelector('.gv-mg')).toBeNull();
    expect(disconnected).toBeGreaterThan(0);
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
  test('ítem con el estilo de Gavriel (enlace, sin marcar); abre la web de Miguel embebida y se marca activo; Esc cierra', async () => {
    document.body.innerHTML = `<nav aria-label="Navegación principal" class="app-rail"><a href="/" class="app-rail-item relative active"><i class="pi pi-home"></i><span class="app-rail-label">Inicio</span></a><a href="/x" class="app-rail-item relative"><i class="pi pi-map"></i><span class="app-rail-label">Mapa</span></a></nav>`;
    const chat = createMiguelChat({ configured: async () => true });
    chat.setEnabled(true);
    chat.scan();
    expect(await until(() => !!document.querySelector('.gv-mgc-nav'))).toBe(true);
    const item = document.querySelector<HTMLAnchorElement>('.gv-mgc-nav')!;
    expect(item.tagName).toBe('A'); // como los de Gavriel: un botón llevaba el fondo gris de Chrome
    expect(item.classList.contains('app-rail-item')).toBe(true);
    expect(item.classList.contains('active')).toBe(false); // no copia el «activo» del ítem de la pantalla actual
    expect(item.querySelector('i.pi.pi-comments')).not.toBeNull();
    expect(item.querySelector('.app-rail-label')!.textContent).toBe('Mensajería');
    expect(item.href).toBe('https://miguel.tumonitoreo.com.ar/mensajes'); // Ctrl+clic: Miguel en otra pestaña
    item.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
    const frame = document.querySelector<HTMLIFrameElement>('.gv-mgc iframe')!;
    expect(frame.src).toBe('https://miguel.tumonitoreo.com.ar/mensajes');
    expect(item.classList.contains('active')).toBe(true);
    expect(item.getAttribute('aria-expanded')).toBe('true');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(document.querySelector('.gv-mgc')).toBeNull();
    expect(item.classList.contains('active')).toBe(false);
    expect(sent).toEqual([]); // la mensajería no usa la clave
    chat.setEnabled(false);
  });
});
