/**
 * Miguel (portal propio de la central, paralelo a Gavriel; issues #40, #41 y #42). Puro: qué se le puede pedir, cómo se
 * vincula una cuenta de Gavriel con Miguel y cómo se resumen sus respuestas.
 *
 * Seguridad (guía de la API de Miguel, 13/12/2026):
 *  - La clave es personal de cada operador (todo queda a su nombre y auditado), se guarda solo en `chrome.storage.local` de
 *    esa PC, la usa únicamente el fondo de la extensión y nunca llega a la página de Gavriel ni al repositorio.
 *  - Lista cerrada de rutas (`allowedRequest`). Las únicas escrituras son las de la mensajería, a nombre del operador
 *    dueño de la clave: mandar un mensaje, marcar mensajes como vistos y guardar su propia bitácora. Nunca armar,
 *    desarmar, anular zonas, enviar la bitácora por mail ni nada con efecto físico.
 *  - Cuerpos copiados del servidor de Miguel (mensajes.js, leído el 13/12/2026): `{texto}`, `{ids}` y `{texto, base}`.
 *  - Un 401 detiene todo hasta que el operador cargue otra clave; un 403 no se reintenta.
 */

export const MIGUEL_MESSAGE = 'gv-miguel';
export const MIGUEL_VIDEO_PORT = 'gv-miguel-video';
/** Puerto de los avisos de cambios (SSE de Miguel) y su ruta fija: solo lectura de un stream que no lleva datos. */
export const MIGUEL_EVENTS_PORT = 'gv-miguel-events';
export const MIGUEL_EVENTS_PATH = '/api/mensajes/eventos';
export const DEFAULT_MIGUEL_URL = 'https://miguel.tumonitoreo.com.ar';
/** Claves de `chrome.storage.local` (nunca `sync`: la clave es de esta PC y de este operador). */
export const MIGUEL_KEY = 'miguelKey';
export const MIGUEL_URL = 'miguelUrl';
/** Orígenes que el manifiesto permite pedir (optional_host_permissions). */
export const MIGUEL_ORIGIN_PATTERN = /^https:\/\/([a-z0-9-]+\.)*tumonitoreo\.com\.ar$/;

/** Origen https válido de Miguel, o null. */
export function normalizeBase(url: unknown): string | null {
  if (typeof url !== 'string') return null;
  try {
    const u = new URL(url.trim());
    return u.protocol === 'https:' && MIGUEL_ORIGIN_PATTERN.test(u.origin) ? u.origin : null;
  } catch {
    return null;
  }
}

/** La clave tiene la forma de las de Miguel (`mgl_…`, sin espacios). */
export const isMiguelKey = (key: unknown): key is string => typeof key === 'string' && /^mgl_[A-Za-z0-9_-]{20,200}$/.test(key);

export type Method = 'GET' | 'POST' | 'PUT';
const SERIAL = '[A-Za-z0-9]{4,40}';
const NUM = '\\d{1,6}';
const DATE = '\\d{4}-\\d{2}-\\d{2}';
/** Id de un canal de Miguel: uuid, «dm:ana|pepe» o de sistema («xxx:nombre»). En la ruta va con encodeURIComponent. */
const CANAL = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[a-z]{2,10}:[A-Za-z0-9._|-]{1,80})$/;
export const isCanal = (id: unknown): id is string => typeof id === 'string' && CANAL.test(id);
/** Ruta de un canal (y su «visto»), o null si el id no es de un canal. */
export const canalPath = (id: string, visto = false): string | null => (isCanal(id) ? `/api/mensajes/${encodeURIComponent(id)}${visto ? '/visto' : ''}` : null);

const ROUTES: readonly [Method, RegExp][] = [
  ['GET', /^\/api\/me$/],
  ['GET', /^\/api\/paneles$/],
  ['GET', new RegExp(`^/api/asistente/ficha/${NUM}$`)],
  ['GET', new RegExp(`^/api/dispositivos/cuenta/${NUM}$`)],
  ['GET', new RegExp(`^/api/hpp/panel/${SERIAL}$`)],
  ['GET', new RegExp(`^/api/hpp/panel/${SERIAL}/network$`)],
  ['GET', /^\/api\/mensajes$/],
  ['GET', new RegExp(`^/api/mensajes/bitacora/hoja(\\?fecha=${DATE})?$`)],
  ['PUT', new RegExp(`^/api/mensajes/bitacora/hoja/${DATE}$`)],
  // Listas de cámaras de las otras marcas (solo lectura; Miguel no manda claves en ellas)
  ['GET', /^\/api\/ajax\/video\/camaras$/],
  ['GET', /^\/api\/rtsp\/camaras$/],
  ['GET', /^\/api\/hikdirecto\/equipos$/],
  ['GET', /^\/api\/hikdirecto\/[A-Za-z0-9_-]{1,64}\/info$/],
];

/** `/api/mensajes/<canal>` (GET y POST) y `/api/mensajes/<canal>/visto` (POST), con el canal validado. */
function canalRoute(method: unknown, path: string): boolean {
  const m = /^\/api\/mensajes\/([^/?#]+)(\/visto)?$/.exec(path);
  if (!m) return false;
  let id: string;
  try {
    id = decodeURIComponent(m[1]!);
  } catch {
    return false;
  }
  if (!isCanal(id) || canalPath(id) !== `/api/mensajes/${m[1]}`) return false; // una sola forma de escribirlo
  return m[2] ? method === 'POST' : method === 'GET' || method === 'POST';
}

export const allowedRequest = (method: unknown, path: unknown): method is Method =>
  typeof path === 'string' && path.length < 200 && (ROUTES.some(([m, re]) => m === method && re.test(path)) || canalRoute(method, path));

/** Video en vivo (MJPEG de la app operador de Miguel): grabador y canal. */
/** `h264`: el video liviano de la app operador de Miguel (H.264 en MPEG-TS, 1280 px, 12 cuadros/s, ~1,3 Mbps contra ~2 del MJPEG). */
export const videoPath = (serial: string, channel: number, h264 = false, hd = true): string | null =>
  new RegExp(`^${SERIAL}$`).test(serial) && Number.isInteger(channel) && channel >= 1 && channel <= 64 ? `/api/hpp/mjpeg/${serial}/${channel}${h264 ? (hd ? '?fmt=ts&hd=1' : '?fmt=ts') : ''}` : null;

/** Cuánto se reutiliza una lectura (Miguel pide no consultar en bucle). */
export function cacheMs(path: string): number {
  if (path === '/api/paneles') return 10 * 60_000;
  if (path === '/api/me') return 5 * 60_000;
  if (path.startsWith('/api/asistente/') || path.startsWith('/api/dispositivos/')) return 2 * 60_000;
  if (/^\/api\/hpp\/panel\/[^/]+\/network$/.test(path)) return 60_000; // red, batería y SIM cambian poco
  if (path.startsWith('/api/hpp/panel/')) return 15_000;
  if (/^\/api\/(ajax\/video\/camaras|rtsp\/camaras|hikdirecto\/)/.test(path)) return 2 * 60_000; // listas de cámaras
  return 0;
}

// --- Vínculo con Gavriel: el número de cuenta de 4 dígitos ------------------------------------------------------------

export interface MiguelPanel {
  marca: string;
  id: string;
  nombre: string;
  cuenta: string;
  modelo: string;
}

const str = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');
const rec = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** «100», «0100» y «#0100» son la misma cuenta. */
export const sameAccount = (a: string, b: string): boolean => {
  const n = (s: string) => s.replace(/\D/g, '').replace(/^0+/, '');
  return n(a) !== '' && n(a) === n(b);
};

export const panelsOf = (raw: unknown, account: string): MiguelPanel[] =>
  arr(rec(raw).paneles)
    .map((p) => rec(p))
    .map((p) => ({ marca: str(p.marca), id: str(p.id), nombre: str(p.nombre), cuenta: str(p.cuenta), modelo: str(p.modelo) }))
    .filter((p) => p.id && sameAccount(p.cuenta, account));

// --- Estado de armado (solo los paneles Hik / Hik-Partner Pro tienen ruta de estado) -----------------------------------

export interface Arming {
  areas: { name: string; arming: string; alarm: boolean }[];
  alarmZones: string[];
  bypassed: string[];
  openZones: string[];
  lowBattery: string[];
  offlineZones: string[];
  faultyZones: string[];
  tamperedZones: string[];
  acPower: boolean | null;
  faults: number;
  tamper: boolean;
  /** Medio por el que el panel está en línea según el equipo: `mobile`, `wifi`, `wired` o ''. */
  network: string;
}

const ARMING_TEXT: Readonly<Record<string, string>> = { disarm: 'Desarmada', away: 'Armada total', stay: 'Armada parcial', arm: 'Armada', alarm: 'En alarma' };
export const armingText = (code: string): string => ARMING_TEXT[code] ?? (code || 'Sin dato');

/** Estados de zona tal como los nombra Miguel (su propia ficha usa la misma lista). */
const OFFLINE = ['offline', 'heartbeatabnormal', 'inestable'];
const FAULTY = ['breakdown', 'unformatted'];

export function parseArming(raw: unknown): Arming {
  const r = rec(raw);
  const host = rec(r.host);
  const zones = arr(r.zones).map(rec);
  const name = (z: Record<string, unknown>) => str(z.name) || `Zona ${str(z.id)}`;
  const status = (z: Record<string, unknown>) => str(z.status).toLowerCase();
  return {
    areas: arr(r.areas)
      .map(rec)
      .filter((a) => a.enabled !== false)
      .map((a) => ({ name: str(a.name) || `Partición ${str(a.id)}`, arming: str(a.arming), alarm: a.alarm === true })),
    alarmZones: zones.filter((z) => z.alarm === true).map(name),
    bypassed: zones.filter((z) => z.bypassed === true || z.shielded === true).map(name),
    openZones: zones.filter((z) => status(z) === 'trigger' || str(z.sensorStatus).toLowerCase() === 'open').map(name),
    lowBattery: zones.filter((z) => str(z.charge).toLowerCase() === 'lowpower' || (typeof z.chargeValue === 'number' && z.chargeValue > 0 && z.chargeValue < 20)).map(name),
    offlineZones: zones.filter((z) => OFFLINE.includes(status(z))).map(name),
    faultyZones: zones.filter((z) => FAULTY.includes(status(z))).map(name),
    tamperedZones: zones.filter((z) => z.tamperEvident === true).map(name),
    acPower: typeof host.ACConnect === 'boolean' ? host.ACConnect : null,
    faults: typeof host.faultNum === 'number' ? host.faultNum : 0,
    tamper: host.tamperEvident === true,
    network: str(host.EzvizNetwork),
  };
}

// --- Red, batería y enlaces del panel (`/api/hpp/panel/<serial>/network`) ------------------------------------------------

export interface PanelNet {
  battery: { percent: number | null; voltage: string; status: string } | null;
  wifi: { ssid: string; signal: number | null } | null;
  cellular: { enabled: boolean; operador: string; apn: string; dataMB: number | null } | null;
  /** Canales ISUP (enlace directo al receptor de la central): registrado o no. */
  isup: { server: string; registered: boolean }[];
  ip: { address: string; gateway: string } | null;
}

/** Lo que el equipo informa de su enlace y su batería; cada dato que el modelo no expone queda null. */
export function parseNet(raw: unknown): PanelNet {
  const r = rec(raw);
  const bat = rec(r.battery);
  const wifi = rec(r.wifi);
  const cel = rec(r.cellular);
  const ip = rec(r.ip);
  const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  return {
    battery: r.battery && typeof r.battery === 'object' ? { percent: num(bat.percent), voltage: str(bat.voltage), status: str(bat.status) } : null,
    wifi: r.wifi && typeof r.wifi === 'object' ? { ssid: str(wifi.ssid), signal: num(wifi.signal) } : null,
    cellular: r.cellular && typeof r.cellular === 'object' ? { enabled: cel.enabled === true, operador: str(cel.operador), apn: str(cel.apn), dataMB: num(cel.dataMB) } : null,
    isup: arr(r.isup)
      .map(rec)
      .filter((x) => str(x.server) !== '')
      .map((x) => ({ server: str(x.server), registered: x.registered === true })),
    ip: r.ip && typeof r.ip === 'object' ? { address: str(ip.address), gateway: str(ip.gateway) } : null,
  };
}

/** Nombre del medio por el que el panel está en línea (lo informa el propio equipo). */
export const NETWORK_TEXT: Readonly<Record<string, string>> = { mobile: 'Celular', wifi: 'WiFi', wired: 'LAN' };

// --- Ficha de la cuenta --------------------------------------------------------------------------------------------------

export interface Ficha {
  nombre: string;
  estado: string;
  eventos72h: number;
  porTipo: { nombre: string; n: number }[];
  fallasTecnicas: number;
  serviciosAbiertos: number;
  ultimaVisita: string;
  deudor: boolean;
  diasDeuda: number | null;
}

export function parseFicha(raw: unknown): Ficha {
  const r = rec(raw);
  const ev = rec(r.eventos72h);
  const serv = rec(r.servicios);
  const deuda = rec(r.deuda);
  return {
    nombre: str(r.nombre),
    estado: str(r.estado),
    eventos72h: typeof ev.total === 'number' ? ev.total : 0,
    porTipo: arr(ev.porTipo)
      .map(rec)
      .map((t) => ({ nombre: str(t.nombre), n: typeof t.n === 'number' ? t.n : 0 }))
      .slice(0, 6),
    fallasTecnicas: typeof rec(r.fallasTecnicas).total === 'number' ? (rec(r.fallasTecnicas).total as number) : 0,
    serviciosAbiertos: arr(serv.abiertos).length,
    ultimaVisita: str(serv.ultimaVisita),
    deudor: deuda.deudor === true,
    diasDeuda: typeof deuda.dias === 'number' ? deuda.dias : null,
  };
}

// --- Equipos y cámaras ---------------------------------------------------------------------------------------------------

export interface Equipo {
  serial: string;
  nombre: string;
  modelo: string;
  tipo: string;
  online: boolean;
  marca: string;
  nubes: string[];
}

export const parseEquipos = (raw: unknown): Equipo[] =>
  arr(rec(raw).equipos)
    .map(rec)
    .map((e) => ({ serial: str(e.serial), nombre: str(e.nombre), modelo: str(e.modelo), tipo: str(e.tipo), online: e.online === true, marca: str(e.marca), nubes: arr(e.nubes).map(str) }))
    .filter((e) => e.serial);

/** Grabadores con video en vivo por Miguel (Hik-Partner Pro: los de la app operador). */
export const videoRecorders = (equipos: readonly Equipo[]): Equipo[] =>
  equipos.filter((e) => e.tipo === 'video' && /hik/i.test(e.marca) && e.nubes.some((n) => /hik-partner/i.test(n)));

/**
 * Canales de un grabador según el modelo de Hikvision: DS-7108… = 8, DS-7216… = 16, DS-7604… = 4. Si no se reconoce, 4
 * (los que no existen muestran «sin video» y no se vuelven a pedir).
 */
export function channelCount(modelo: string): number {
  const m = /DS-7\d(\d{2})/i.exec(modelo);
  const n = m ? Number(m[1]) : 0;
  return n >= 1 && n <= 64 ? n : 4;
}

// --- Mensajería (forma de las respuestas de mensajes.js de Miguel) -------------------------------------------------------

export interface Canal {
  id: string;
  nombre: string;
  noLeidos: number;
  menciones: number;
  ultimo: string;
  ultimoEn: string;
  persona: boolean;
  enLinea: boolean;
}

export interface Mensaje {
  id: string;
  de: string;
  texto: string;
  en: string;
  bitacora: boolean;
}

export function parseCanales(raw: unknown): { yo: string; canales: Canal[] } {
  const r = rec(raw);
  const ult = (v: unknown) => rec(rec(v).ult);
  const canales = arr(r.canales)
    .map(rec)
    .map((c) => ({ id: str(c.id), nombre: str(c.nombre), noLeidos: Number(c.noLeidos) || 0, menciones: Number(c.menciones) || 0, ultimo: str(ult(c).texto), ultimoEn: str(ult(c).en), persona: false, enLinea: false }));
  const personas = arr(r.personas)
    .map(rec)
    .map((p) => ({ id: str(p.canal), nombre: str(p.usuario), noLeidos: Number(p.noLeidos) || 0, menciones: Number(p.menciones) || 0, ultimo: str(ult(p).texto), ultimoEn: str(ult(p).en), persona: true, enLinea: p.enLinea === true }));
  return { yo: str(r.yo), canales: [...canales, ...personas].filter((c) => isCanal(c.id)) };
}

export const parseMensajes = (raw: unknown): Mensaje[] =>
  arr(rec(raw).mensajes)
    .map(rec)
    .map((m) => ({ id: str(m.id), de: str(m.de), texto: str(m.texto), en: str(m.en), bitacora: m.tipo === 'bitacora' }))
    .filter((m) => m.id);

export interface Hoja {
  hoy: string;
  fecha: string;
  texto: string;
  /** `actualizado` que se vio al leer: va como `base` al guardar, así no se pisa lo guardado desde otra pestaña. */
  actualizado: string;
  /** Fecha de una bitácora anterior sin enviar: hasta enviarla (en Miguel) no se puede guardar esta. */
  trabadaPor: string;
  /** Días con hoja (para ver las anteriores), del más nuevo al más viejo, y si esta ya se envió por mail. */
  fechas: string[];
  enviada: boolean;
}

export function parseHoja(raw: unknown): Hoja {
  const r = rec(raw);
  const h = rec(r.hoja);
  const texto = str(h.texto) || str(r.plantillaInicial); // hoja vacía: la plantilla del día, como en Miguel
  const fechas = Array.isArray(r.fechas) ? r.fechas.filter((f): f is string => typeof f === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(f)) : [];
  return {
    hoy: str(r.hoy),
    fecha: str(h.fecha) || str(r.hoy),
    texto,
    actualizado: str(h.actualizado),
    trabadaPor: str(r.trabadaPor),
    fechas: [...new Set([str(r.hoy), ...fechas].filter(Boolean))].sort().reverse(),
    enviada: Array.isArray(h.envios) && h.envios.length > 0,
  };
}

export const MAX_MESSAGE = 4000; // MAX_TEXTO de Miguel

/** Texto de un mensaje para mandar: sin vacíos y dentro del largo que acepta Miguel. */
export const cleanMessage = (text: string): string | null => {
  const t = text.replace(/\r\n/g, '\n').trim();
  return t && t.length <= MAX_MESSAGE ? t : null;
};

/** Agrupa mensajes como Miguel: separador por día y un bloque por autor seguido (menos de 5 min entre uno y otro). */
export function groupMessages(list: readonly Mensaje[]): ({ dia: string } | { de: string; mensajes: Mensaje[] })[] {
  const out: ({ dia: string } | { de: string; mensajes: Mensaje[] })[] = [];
  let lastDay = '';
  let last: { de: string; mensajes: Mensaje[] } | null = null;
  for (const m of list) {
    const day = m.en.slice(0, 10);
    if (day !== lastDay) {
      out.push({ dia: day });
      lastDay = day;
      last = null;
    }
    const prev = last?.mensajes.at(-1);
    if (last && last.de === m.de && prev && Date.parse(m.en) - Date.parse(prev.en) < 5 * 60_000) last.mensajes.push(m);
    else {
      last = { de: m.de, mensajes: [m] };
      out.push(last);
    }
  }
  return out;
}

/** «hace 3 min» / «hace 2 h» / fecha, para mostrar de cuándo es un dato. */
export function ago(iso: string, now = Date.now()): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '';
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 60) return 'recién';
  if (s < 3600) return `hace ${Math.round(s / 60)} min`;
  if (s < 86_400) return `hace ${Math.round(s / 3600)} h`;
  return new Date(t).toLocaleDateString('es-AR');
}

// --- Candado junto al nombre de la cuenta ------------------------------------------------------------------------------

/** `partial`: armado parcial como lo llama Gavriel (CLA/CLP): modo presente (stay, gente en casa) o solo algunas particiones. */
export type LockState = 'armed' | 'partial' | 'disarmed' | 'alarm' | 'unknown';

/**
 * Estado del candado a partir del armado de los paneles Hik de la cuenta: en alarma si alguna área lo está; armada si
 * todas las áreas con dato están armadas; parcial si hay de las dos; desarmada si ninguna; sin dato si no hay áreas.
 */
export function lockState(panels: readonly (Arming | null)[]): LockState {
  const areas = panels.flatMap((a) => a?.areas ?? []).filter((x) => x.arming);
  if (areas.length === 0) return 'unknown';
  if (areas.some((x) => x.alarm || x.arming === 'alarm')) return 'alarm';
  const armed = areas.filter((x) => x.arming !== 'disarm');
  if (armed.length === 0) return 'disarmed';
  return armed.length < areas.length || armed.some((x) => x.arming === 'stay') ? 'partial' : 'armed';
}

export const LOCK_TEXT: Readonly<Record<LockState, string>> = {
  armed: 'Armado',
  partial: 'Armado parcial',
  disarmed: 'Desarmado',
  alarm: 'Alarma disparada',
  unknown: 'Sin dato de armado en Miguel',
};

// --- Grabadores de una cuenta: la alarma (4 dígitos) y sus cuentas de video (alarma + 1 dígito) ------------------------

/**
 * Cuentas donde buscar los grabadores de una alarma, como Miguel (src/cuentaVideo.js): las cámaras de 3404 viven en 34041,
 * 34042… (una cuenta de video por grabador). Se miran las tres primeras; una cuenta que no es de alarma se mira sola.
 */
export const videoAccountsOf = (n: string): string[] => (/^\d{4}$/.test(n) ? [n, `${n}1`, `${n}2`, `${n}3`] : /^\d{1,6}$/.test(n) ? [n] : []);

export interface Recorder {
  serial: string;
  name: string;
  channels: number;
}

/** Grabadores con video en línea de todas esas listas de equipos, sin repetir. */
export function recordersOf(lists: readonly Equipo[][]): Recorder[] {
  const seen = new Map<string, Recorder>();
  for (const list of lists) for (const e of videoRecorders(list)) if (e.online && !seen.has(e.serial)) seen.set(e.serial, { serial: e.serial, name: e.nombre.trim(), channels: channelCount(e.modelo) });
  return [...seen.values()];
}

const norm = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim().toUpperCase();

/**
 * Grabador de un cuadro de Gavriel por la parte del rótulo antes de « · Canal N» («1478 · Canal 2» → «1478»): el de ese
 * nombre; si no hay ninguno con ese nombre pero hay un solo grabador y todos los cuadros dicen lo mismo, ese. Si no, null
 * (el cuadro queda con el video de Gavriel: no se adivina).
 */
export function recorderFor(prefix: string, recs: readonly Recorder[], prefixes: readonly string[]): Recorder | null {
  const p = norm(prefix);
  const byName = recs.filter((r) => r.name && norm(r.name) === p);
  if (byName.length === 1) return byName[0]!;
  if (byName.length > 1) return null;
  const distinct = new Set(prefixes.map(norm));
  return recs.length === 1 && distinct.size === 1 ? recs[0]! : null;
}
