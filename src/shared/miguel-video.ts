/**
 * Video de Miguel de todas las marcas (leído en su código, solo lectura: `src/VideoPanel.jsx` y `cuentaVideo.js`).
 *
 * Cada marca tiene su ruta de vivo y todas aceptan `?fmt=ts&hd=1` (H.264 en MPEG-TS, el formato de su app operador):
 * - Hik-Partner Pro: `/api/hpp/mjpeg/<serie>/<canal>`
 * - Dahua DoLynk (nube): `/api/dolynk/video/<serie>/<canal>/stream` (una cámara IP de Dahua en la nube es el canal 0)
 * - Ajax (VIDEO_EDGE): `/api/ajax/video/<espacio>/<edge>/<canal>/mjpeg`
 * - Hikvision / Dahua directo (red local por SDK): `/api/hikdirecto/<id>/<canal>/stream`
 * - Cámaras directas (RTSP/web/RTMP): `/api/rtsp/mjpeg/<id>`
 * - Dahua con registro activo: `/api/dahua-remote/mjpeg/<id>`
 * Imou (HLS con su propio reproductor) y Ezviz / Hik-Connect / Teams (EZUIKit, sin video por Miguel) quedan afuera.
 */

import { type Equipo } from './miguel';

export type VideoSrc =
  | { kind: 'hpp'; serial: string; channel: number }
  | { kind: 'dolynk'; serial: string; channel: number }
  | { kind: 'ajax'; espacio: string; edge: string; canal: string }
  | { kind: 'hikdir'; id: string; channel: number }
  | { kind: 'rtsp'; id: string }
  | { kind: 'dahua'; id: string };

export interface VideoCam {
  src: VideoSrc;
  label: string;
}

const SERIAL = /^[A-Za-z0-9]{4,40}$/;
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const ch = (n: unknown, min: number, max: number): n is number => Number.isInteger(n) && (n as number) >= min && (n as number) <= max;
const e = encodeURIComponent;

/** Ruta del vivo de una cámara, o null si algún dato no es válido (el fondo solo pide estas rutas). */
/** `hd`: la versión HD de Miguel; sin ella, la liviana (¼ de los píxeles), para cuadros chicos de la pared. */
export function videoSrcPath(src: unknown, h264 = false, hd = true): string | null {
  if (typeof src !== 'object' || src === null) return null;
  const s = src as Record<string, unknown>;
  const q = h264 ? (hd ? '?fmt=ts&hd=1' : '?fmt=ts') : '';
  const str = (k: string, re: RegExp): string | null => (typeof s[k] === 'string' && re.test(s[k]) ? s[k] : null);
  switch (s.kind) {
    case 'hpp': {
      const serial = str('serial', SERIAL);
      return serial && ch(s.channel, 1, 64) ? `/api/hpp/mjpeg/${serial}/${s.channel}${q}` : null;
    }
    case 'dolynk': {
      const serial = str('serial', SERIAL);
      return serial && ch(s.channel, 0, 64) ? `/api/dolynk/video/${serial}/${s.channel}/stream${q}` : null;
    }
    case 'ajax': {
      const [a, b, c] = [str('espacio', ID), str('edge', ID), str('canal', ID)];
      return a && b && c ? `/api/ajax/video/${e(a)}/${e(b)}/${e(c)}/mjpeg${q}` : null;
    }
    case 'hikdir': {
      const id = str('id', ID);
      return id && ch(s.channel, 1, 512) ? `/api/hikdirecto/${e(id)}/${s.channel}/stream${q}` : null;
    }
    case 'rtsp': {
      const id = str('id', ID);
      return id ? `/api/rtsp/mjpeg/${e(id)}${q}` : null;
    }
    case 'dahua': {
      const id = str('id', ID);
      return id ? `/api/dahua-remote/mjpeg/${e(id)}${q}` : null;
    }
    default:
      return null;
  }
}

/** Clave estable de una cámara (para no abrirla dos veces y recordar sus reintentos). */
export const camKey = (src: VideoSrc): string => videoSrcPath(src) ?? '';

/**
 * ¿La cuenta del equipo es la que se atiende o una de sus cuentas de video (alarma de 4 dígitos + 1 dígito)? Igual que
 * `cuentaDelVideo` de Miguel: 3404 trae 3404, 34041, 34042…; «12» nunca trae «123».
 */
export function videoAccountMatch(cuentaEquipo: unknown, cuenta: string): boolean {
  const c = String(cuentaEquipo ?? '').trim();
  const n = cuenta.trim();
  if (!c || !n) return false;
  return c === n || (/^\d{4}$/.test(n) && /^\d{5}$/.test(c) && c.startsWith(n));
}

const rec = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const txt = (v: unknown): string => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');

/** Cámaras Ajax de la cuenta (`/api/ajax/video/camaras`): una por canal en línea. */
export function ajaxCams(raw: unknown, cuenta: string): VideoCam[] {
  return list(raw)
    .map(rec)
    .filter((x) => videoAccountMatch(x.cuenta, cuenta))
    .flatMap((x) =>
      list(x.canales)
        .map(rec)
        .filter((c) => c.online !== false)
        .map((c, i) => ({ src: { kind: 'ajax' as const, espacio: txt(x.espacio), edge: txt(x.edge), canal: txt(c.id) }, label: `${txt(x.edgeNombre) || 'Ajax'} · ${txt(c.nombre) || `Canal ${i + 1}`}` })),
    )
    .filter((c) => videoSrcPath(c.src));
}

/** Cámaras directas de la cuenta (`/api/rtsp/camaras`). */
export function rtspCams(raw: unknown, cuenta: string): VideoCam[] {
  return list(raw)
    .map(rec)
    .filter((x) => videoAccountMatch(x.cuenta, cuenta) && x.online !== false)
    .map((x) => ({ src: { kind: 'rtsp' as const, id: txt(x.id) }, label: txt(x.nombre) || 'Cámara directa' }))
    .filter((c) => videoSrcPath(c.src));
}

/** Grabadores por red local (Hikvision y Dahua directo) de la cuenta (`/api/hikdirecto/equipos`). */
export function directRecorders(raw: unknown, cuenta: string): { id: string; name: string }[] {
  return list(raw)
    .map(rec)
    .filter((x) => videoAccountMatch(x.cuenta, cuenta) && ID.test(txt(x.id)))
    .map((x) => ({ id: txt(x.id), name: txt(x.nombre) }));
}

/** Canales en línea de un grabador directo (`/api/hikdirecto/<id>/info`). */
export function directCams(raw: unknown, rec0: { id: string; name: string }): VideoCam[] {
  return list(rec(raw).canales)
    .map(rec)
    .filter((c) => c.online !== false && ch(c.numero, 1, 512))
    .map((c) => ({ src: { kind: 'hikdir' as const, id: rec0.id, channel: c.numero as number }, label: `${rec0.name || 'Grabador'} · ${txt(c.nombre) || `Canal ${String(c.numero)}`}` }));
}

/** Cámaras de nubes que vienen en los equipos de la cuenta: Dahua DoLynk y Dahua con registro activo. */
export function equipoCams(equipos: readonly Equipo[]): VideoCam[] {
  const out: VideoCam[] = [];
  for (const q of equipos) {
    if (q.tipo !== 'video' || !q.online) continue;
    const label = q.nombre || q.serial;
    if (q.nubes.includes('Dahua DoLynk')) out.push({ src: { kind: 'dolynk', serial: q.serial, channel: 0 }, label });
    else if (q.nubes.includes('Dahua')) out.push({ src: { kind: 'dahua', id: q.serial }, label });
  }
  return out.filter((c) => videoSrcPath(c.src));
}

/** Junta las cámaras sin repetir. Las de red local solo si ninguna nube dio cámaras (un grabador visible por las dos abriría todo dos veces). */
export function mergeCams(cloud: readonly VideoCam[], direct: readonly VideoCam[], max = 16): VideoCam[] {
  const seen = new Set<string>();
  return [...cloud, ...(cloud.length ? [] : direct)].filter((c) => {
    const k = camKey(c.src);
    return k !== '' && !seen.has(k) && !!seen.add(k);
  }).slice(0, max);
}

/**
 * Permiso de video del operador en Miguel (`/api/me` → `perms.video` y `perms.video_solo_alerta`, ver su video-permiso.js):
 * - `none`: no ve video (cualquier ruta de video da 403).
 * - `alert`: solo cuando la cuenta del equipo tiene una alerta; Miguel resuelve la cuenta por la serie, así que las rutas sin
 *   serie (directas, Ajax, Dahua con registro activo) se rechazan SIEMPRE: ni se piden.
 * - `all`: sin restricción. Si `/api/me` no dice nada (clave vieja, otra versión) se asume `all` y manda el 403 de cada ruta.
 */
export type VideoAccess = 'all' | 'alert' | 'none';
export function videoAccess(me: unknown): VideoAccess {
  const perms = rec(rec(me).perms);
  if (perms.video === false) return 'none';
  return perms.video_solo_alerta === true ? 'alert' : 'all';
}

/** ¿Miguel puede atar esta cámara a una cuenta por su serie? (las únicas que pasan con «solo con alerta») */
export const hasSerial = (src: VideoSrc): boolean => src.kind === 'hpp' || src.kind === 'dolynk' || src.kind === 'hikdir';

/** Las cámaras que este operador puede ver. */
export const allowedCams = (cams: readonly VideoCam[], access: VideoAccess): VideoCam[] => (access === 'none' ? [] : access === 'alert' ? cams.filter((c) => hasSerial(c.src)) : [...cams]);

/** Miguel dice que ese canal no tiene cámara (un grabador de 16 con 9 cámaras anuncia los 16). */
export const isAbsentChannel = (message: string): boolean => /canal no existe|canal .*offline/i.test(message);
/** Cuánto se deja en paz a un canal sin cámara: ni conexión, ni prueba en MJPEG, ni lugar en el arranque de la pared. */
export const ABSENT_MS = 5 * 60_000;
/** Canales sin cámara vistos en esta pestaña (en memoria): hasta cuándo no se piden. */
export function createAbsent(now: () => number = Date.now): { mark: (src: VideoSrc) => void; wait: (src: VideoSrc) => number } {
  const until = new Map<string, number>();
  return {
    mark: (src) => void until.set(camKey(src), now() + ABSENT_MS),
    /** Milisegundos que faltan para volver a probarlo (0 = se puede pedir). */
    wait: (src) => Math.min(ABSENT_MS, Math.max(0, (until.get(camKey(src)) ?? 0) - now())),
  };
}
export const absent = createAbsent();

/** Rótulo de la foto de espera, como la app de Miguel: cuánto hace que se sacó (o que es guardada, si no se sabe). */
export function stillLabel(takenAt: number | null, now: number): string {
  if (takenAt === null || !Number.isFinite(takenAt)) return 'Foto de hasta 10 min · conectando video…'; // la guardada de Miguel
  const s = Math.max(0, Math.round((now - takenAt) / 1000));
  if (s < 60) return `Foto de hace ${s} s · conectando video…`;
  const min = Math.round(s / 60);
  return min < 60 ? `Foto de hace ${min} min · conectando video…` : `Foto de hace ${Math.round(min / 60)} h · conectando video…`;
}

/** Foto guardada de un canal de Hik-Partner Pro (Miguel la guarda 10 min y la devuelve al instante): cuadro de espera del H.264. */
export const snapshotPath = (src: VideoSrc): string | null => (src.kind === 'hpp' && videoSrcPath(src) ? `/api/hpp/snapshot/${src.serial}/${src.channel}` : null);
