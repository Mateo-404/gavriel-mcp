/**
 * Utilidades de robustez y rendimiento de los content scripts.
 *
 *  - alive():    ¿sigue válido el contexto de la extensión? Al recargarla desde chrome://extensions,
 *                los scripts ya inyectados quedan huérfanos y cualquier chrome.* tira
 *                "Extension context invalidated".
 *  - guard():    una falla en un manejador nunca rompe la página ni al resto de la extensión; se
 *                avisa una sola vez por consola y la próxima vez se reintenta.
 *  - watchDom(): observa cambios del DOM. TODOS los suscriptores comparten un único MutationObserver
 *                (y un único respaldo): cada uno solo agrega su propio agrupado (debounce). Ignora lo
 *                que dibuja la propia extensión, no gasta nada con la pestaña oculta y se apaga solo
 *                si el contexto se invalida.
 *  - Cambios de URL: la SPA de Gavriel cambia de pantalla sin tocar el DOM. Donde existe la Navigation
 *                API (Chrome 102+) se escucha `currententrychange`, sin sondeo; si no (Firefox), un
 *                intervalo de respaldo.
 */
import { fault } from '../shared/fault';
import { ATTR } from '../shared/html-attrs';

/**
 * Todo lo que dibuja la extensión (insignias de atajos, aviso, tarjeta de llamada, mascota y su escenario, reproductor, buscador
 * de cuentas, cartel de llamada entrante, barra y tildes de la ronda, botón de silencio). Sus cambios no despiertan al observador:
 * la mascota, por ejemplo, se redibuja varias veces por segundo y no debe disparar una pasada de indicadores en cada cuadro.
 */
const OWN = [
  '.gv-upd',
  '.gv-ivres',
  '.gv-wa',
  '.gv-leader',
  '[data-gv-hint]',
  '.gv-toast',
  '.gv-callcard',
  '.gv-mascot',
  '.gv-media',
  '.gv-asearch',
  '.gv-incoming',
  '.gv-round-bar',
  '.gv-round-check',
  '.gv-lock',
  '.gv-mgv-idle',
  '.gv-mgc-title',
  '.gv-mutebtn',
  '.gv-hidebtn',
  '.gv-hidemenu',
  '.gv-obstip',
  '.gv-wheel',
].join(', ');
const reported = new Set<string>();

export function alive(): boolean {
  try {
    return !!chrome.runtime?.id;
  } catch {
    return false;
  }
}

/**
 * Red de seguridad para las pestañas viejas: al recargar la extensión, cualquier
 * llamada a chrome.* que quedó en un evento o reloj de la página tira «Extension
 * context invalidated». Sin contexto ya no hay nada que hacer: se ataja en silencio.
 */
const invalidated = (reason: unknown): boolean =>
  !alive() && /Extension context invalidated/i.test(String((reason as { message?: unknown } | null)?.message ?? reason));
if (typeof window !== 'undefined' && !(window as { __gvCtxNet?: boolean }).__gvCtxNet) {
  (window as { __gvCtxNet?: boolean }).__gvCtxNet = true;
  window.addEventListener('error', (e) => {
    if (invalidated(e.error ?? e.message)) e.preventDefault();
  });
  window.addEventListener('unhandledrejection', (e) => {
    if (invalidated(e.reason)) e.preventDefault();
  });
}

export function guard<A extends unknown[]>(label: string, fn: (...args: A) => void): (...args: A) => void {
  return (...args: A) => {
    if (!alive()) return;
    try {
      fn(...args);
    } catch (error) {
      if (!reported.has(label)) {
        reported.add(label);
        console.warn(`[Gavriel Tools] ${label}:`, error);
      }
      fault('guard', error); // contado en <html data-gv-errors> (ver shared/fault.ts)
    }
  };
}

/** ¿Este nodo lo dibujó la extensión? */
export function isOwnNode(node: Node): boolean {
  const el = node instanceof Element ? node : node.parentElement;
  return !!el && el.closest(OWN) !== null;
}

/** ¿Algún cambio del DOM es de la página (y no solo de lo que dibuja la extensión)? */
export function hasForeignChange(records: readonly MutationRecord[]): boolean {
  for (const record of records) {
    if (isOwnNode(record.target)) continue;
    for (const node of record.addedNodes) if (!isOwnNode(node)) return true;
    for (const node of record.removedNodes) if (!isOwnNode(node)) return true;
  }
  return false;
}

interface NavigationLike extends EventTarget {
  readonly currentEntry?: unknown;
}

interface Subscriber {
  run: () => void;
  delayMs: number;
  timer: number | undefined;
  /** Solo corre en las pantallas cuya ruta (pathname) coincide; sin esto corre en todas. */
  routes?: RegExp | undefined;
  /** Nombre para la medición (data-gv-perf). */
  name: string;
  /** Respaldo propio: red de seguridad (con la Navigation API, 15 s) o sondeo (Firefox, `fallbackMs`). */
  fallbackTimer: number | undefined;
}

const subscribers = new Set<Subscriber>();
let observer: MutationObserver | undefined;
let wired = false;

/** Medición por suscriptor (se prende poniendo data-gv-perfon en <html>): pasadas, ms totales y la más lenta de cada uno. */
const perf = new Map<string, { passes: number; ms: number; max: number }>();

function perfLine(): string {
  let passes = 0;
  let ms = 0;
  let max = 0;
  const parts: string[] = [];
  for (const [name, p] of perf) {
    passes += p.passes;
    ms += p.ms;
    max = Math.max(max, p.max);
    parts.push(`${name} ${p.passes}/${p.ms.toFixed(1)} ms`);
  }
  return `${passes} pasadas · ${ms.toFixed(1)} ms · máx ${max.toFixed(1)} ms · ${parts.join(' · ')}`;
}

const onRoute = (subscriber: Subscriber): boolean => !subscriber.routes || subscriber.routes.test(location.pathname);

function schedule(subscriber: Subscriber): void {
  if (subscriber.timer !== undefined || document.hidden || !onRoute(subscriber)) return;
  subscriber.timer = window.setTimeout(() => {
    subscriber.timer = undefined;
    if (!alive()) return stopAll();
    if (!onRoute(subscriber)) return; // la pantalla cambió mientras esperaba
    const root = document.documentElement;
    if (!root.hasAttribute(ATTR.perfOn)) return subscriber.run();
    const started = performance.now();
    subscriber.run();
    const took = performance.now() - started;
    const p = perf.get(subscriber.name) ?? { passes: 0, ms: 0, max: 0 };
    p.passes++;
    p.ms += took;
    p.max = Math.max(p.max, took);
    perf.set(subscriber.name, p);
    root.setAttribute(ATTR.perf, perfLine());
  }, subscriber.delayMs);
}

const scheduleAll = (): void => subscribers.forEach(schedule);

function stopAll(): void {
  observer?.disconnect();
  observer = undefined;
  for (const subscriber of subscribers) {
    clearTimeout(subscriber.timer);
    clearInterval(subscriber.fallbackTimer);
  }
  subscribers.clear();
  document.removeEventListener('visibilitychange', scheduleAll);
  (window as { navigation?: NavigationLike }).navigation?.removeEventListener('currententrychange', scheduleAll);
  wired = false;
}

function wire(): void {
  if (wired) return;
  wired = true;
  observer = new MutationObserver((records) => {
    if (hasForeignChange(records)) scheduleAll();
  });
  observer.observe(document.body, { childList: true, subtree: true });
  document.addEventListener('visibilitychange', scheduleAll);
  // Sin sondeo: la API avisa de cada cambio de URL (Chrome); los respaldos de cada suscriptor son solo una red de seguridad
  (window as { navigation?: NavigationLike }).navigation?.addEventListener('currententrychange', scheduleAll);
}

/**
 * Llama a `onChange` (agrupado por `delayMs`) cuando la página cambia, al volver a la pestaña y al
 * cambiar la URL. Devuelve cómo dejar de suscribirse.
 *
 * `routes`: solo corre en las pantallas cuyo pathname coincide (así `account` no corre en el panel). `fallbackMs`: sondeo propio
 * donde no hay Navigation API (Firefox); cada suscriptor tiene el suyo, ya no lo fija el primero para todos.
 */
export function watchDom(
  onChange: () => void,
  { delayMs, fallbackMs, routes, name = 'otro' }: { delayMs: number; fallbackMs: number; routes?: RegExp; name?: string },
): () => void {
  const subscriber: Subscriber = { run: onChange, delayMs, timer: undefined, routes, name, fallbackTimer: undefined };
  subscribers.add(subscriber);
  wire();
  const hasNavigation = !!(window as { navigation?: NavigationLike }).navigation;
  subscriber.fallbackTimer = window.setInterval(() => schedule(subscriber), hasNavigation ? 15_000 : fallbackMs);
  schedule(subscriber);
  return () => {
    clearTimeout(subscriber.timer);
    clearInterval(subscriber.fallbackTimer);
    subscribers.delete(subscriber);
    if (subscribers.size === 0) stopAll();
  };
}
