/**
 * Miguel (portal propio de la central, paralelo a Gavriel; issues #40, #41 y #42). Puro: qué se le puede pedir, cómo se
 * vincula una cuenta de Gavriel con Miguel y cómo se resumen sus respuestas.
 *
 * Seguridad (guía de la API de Miguel, 13/12/2026):
 *  - La clave es personal de cada operador (todo queda a su nombre y auditado), se guarda solo en `chrome.storage.local` de
 *    esa PC, la usa únicamente el fondo de la extensión y nunca llega a la página de Gavriel ni al repositorio.
 *  - Lista cerrada de rutas (`allowedRequest`), todas de lectura: con la clave no se escribe nada en Miguel (nunca
 *    armar, desarmar ni anular zonas). La Mensajería embebe la web de Miguel con la sesión del propio operador.
 *  - Un 401 detiene todo hasta que el operador cargue otra clave; un 403 no se reintenta.
 */

export const MIGUEL_MESSAGE = 'gv-miguel';
export const MIGUEL_VIDEO_PORT = 'gv-miguel-video';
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

/** Solo lecturas: la mensajería usa la web de Miguel con la sesión del operador, no la clave. */
export type Method = 'GET';
const SERIAL = '[A-Za-z0-9]{4,40}';
const NUM = '\\d{1,6}';

const ROUTES: readonly [Method, RegExp][] = [
  ['GET', /^\/api\/me$/],
  ['GET', /^\/api\/paneles$/],
  ['GET', new RegExp(`^/api/asistente/ficha/${NUM}$`)],
  ['GET', new RegExp(`^/api/dispositivos/cuenta/${NUM}$`)],
  ['GET', new RegExp(`^/api/hpp/panel/${SERIAL}$`)],
];

export const allowedRequest = (method: unknown, path: unknown): method is Method =>
  typeof path === 'string' && path.length < 200 && ROUTES.some(([m, re]) => m === method && re.test(path));

/** Video en vivo (MJPEG de la app operador de Miguel): grabador y canal. */
export const videoPath = (serial: string, channel: number): string | null =>
  new RegExp(`^${SERIAL}$`).test(serial) && Number.isInteger(channel) && channel >= 1 && channel <= 64 ? `/api/hpp/mjpeg/${serial}/${channel}` : null;

/** Cuánto se reutiliza una lectura (Miguel pide no consultar en bucle). */
export function cacheMs(path: string): number {
  if (path === '/api/paneles') return 10 * 60_000;
  if (path === '/api/me') return 5 * 60_000;
  if (path.startsWith('/api/asistente/') || path.startsWith('/api/dispositivos/')) return 2 * 60_000;
  if (path.startsWith('/api/hpp/panel/')) return 15_000;
  return 0;
}

// --- Miguel embebido en Gavriel (Mensajería) -----------------------------------------------------------------------

/** Id de la regla de sesión de declarativeNetRequest (no choca con las de sonidos, que son dinámicas). */
export const FRAME_RULE_ID = 9100;
export const GAVRIEL_HOST = 'app.gavriel.com.ar';

/**
 * Regla que deja mostrar Miguel dentro de Gavriel: saca `X-Frame-Options` (y el CSP de solo reporte, que mandaría un
 * reporte por cada carga) únicamente de los cuadros que pide Gavriel o el propio Miguel al navegar dentro del cuadro.
 * Cualquier otro sitio que intente embeber Miguel sigue bloqueado (protección contra clickjacking intacta).
 */
export function frameRule(base: string): chrome.declarativeNetRequest.Rule {
  const host = new URL(base).hostname;
  return {
    id: FRAME_RULE_ID,
    priority: 1,
    action: {
      type: 'modifyHeaders' as chrome.declarativeNetRequest.RuleActionType,
      responseHeaders: [
        { header: 'x-frame-options', operation: 'remove' as chrome.declarativeNetRequest.HeaderOperation },
        { header: 'content-security-policy-report-only', operation: 'remove' as chrome.declarativeNetRequest.HeaderOperation },
      ],
    },
    condition: { requestDomains: [host], initiatorDomains: [GAVRIEL_HOST, host], resourceTypes: ['sub_frame' as chrome.declarativeNetRequest.ResourceType] },
  };
}

/** Página de Miguel que se embebe en «Mensajería» (mensajes y «Mi bitácora» están ahí). */
export const MESSAGES_PAGE = '/mensajes';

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
  acPower: boolean | null;
  faults: number;
}

const ARMING_TEXT: Readonly<Record<string, string>> = { disarm: 'Desarmada', away: 'Armada total', stay: 'Armada parcial', arm: 'Armada', alarm: 'En alarma' };
export const armingText = (code: string): string => ARMING_TEXT[code] ?? (code || 'Sin dato');

export function parseArming(raw: unknown): Arming {
  const r = rec(raw);
  const host = rec(r.host);
  const zones = arr(r.zones).map(rec);
  const name = (z: Record<string, unknown>) => str(z.name) || `Zona ${str(z.id)}`;
  return {
    areas: arr(r.areas)
      .map(rec)
      .filter((a) => a.enabled !== false)
      .map((a) => ({ name: str(a.name) || `Partición ${str(a.id)}`, arming: str(a.arming), alarm: a.alarm === true })),
    alarmZones: zones.filter((z) => z.alarm === true).map(name),
    bypassed: zones.filter((z) => z.bypassed === true || z.shielded === true).map(name),
    openZones: zones.filter((z) => str(z.status).toLowerCase() === 'trigger' || str(z.sensorStatus).toLowerCase() === 'open').map(name),
    lowBattery: zones.filter((z) => str(z.charge).toLowerCase() === 'lowpower' || (typeof z.chargeValue === 'number' && z.chargeValue > 0 && z.chargeValue < 20)).map(name),
    acPower: typeof host.ACConnect === 'boolean' ? host.ACConnect : null,
    faults: typeof host.faultNum === 'number' ? host.faultNum : 0,
  };
}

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
