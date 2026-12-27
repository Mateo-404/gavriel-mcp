/**
 * Cámaras de la cuenta (columna «Cámaras» de Gavriel) con el video de Miguel (MJPEG de la app operador, que anda mucho
 * mejor que el de Gavriel) dentro del MISMO `<video>` de Gavriel: los cuadros se pintan en un canvas y su `captureStream()`
 * va como `srcObject` del video. Así siguen andando todas las funciones nativas de Gavriel (captura, pantalla completa,
 * ventana aparte, silencio, calidad…) sobre la imagen de Miguel.
 *
 * - Solo en vivo: si el operador pasa un cuadro a grabación («Hace…»), se suelta y Gavriel reproduce lo suyo.
 * - Si Miguel no responde (o no tiene el grabador o el canal), se suelta el video y vuelve el de Gavriel; se reintenta Miguel
 *   a los 30 s.
 * - Grabadores: los de la cuenta Y los de sus cuentas de video (alarma de 4 dígitos + 1: 1478 → 14781, 14782, 14783), como
 *   hace Miguel. Cada cuadro de Gavriel se asigna por su rótulo («1478 · Canal 2» → el grabador «1478», canal 2); un cuadro
 *   cuyo grabador Miguel no tiene se queda con el video de Gavriel (no se adivina). Se hace siempre, en todas las cuentas.
 * - Gavriel solo arma cuadros para las cámaras que tiene cargadas (4 de 8 en el mismo grabador): al ver todas, los canales del
 *   grabador de Miguel que le faltan se agregan al final de su grilla como cuadros propios (`.gv-mgv-extra`, mismo tamaño).
 * - Cuadros en reposo: Gavriel muestra un botón «1478 · Canal 1» con ▶ y sin `<video>` hasta que se lo aprieta. Adentro se
 *   pinta el video de Miguel en un canvas propio (`.gv-mgv-idle`, sin capturar el clic: apretarlo sigue abriendo el de
 *   Gavriel, que a su vez se reemplaza). Así la columna se ve en vivo con Miguel siempre, sin apretar nada.
 * - A pedido (v0.128.0): sin el ajuste `autoCameras`, al entrar a una cuenta no se pide nada a Miguel ni se abre ningún video.
 *   Empieza con F, «Ver cámaras» o el clic en una cámara, y al cambiar de cuenta vuelve a esperar.
 * - Solo se bajan los cuadros que se ven (IntersectionObserver): los que quedan fuera al desplazar la columna se sueltan.
 * - Con la pestaña oculta se corta el video de Miguel (no se baja nada que nadie mira) y vuelve al mostrarla.
 * - F (fuera de un campo, sin diálogo) abre la pared de cámaras (miguel-wall.ts): todas las cámaras del grabador de la cuenta a
 *   pantalla completa con el video de Miguel; F de nuevo o Esc vuelven. Si Miguel no tiene el grabador o no responde, aprieta
 *   «Ver cámaras» de Gavriel como antes. Con la pared abierta los cuadros de Gavriel sueltan el video (no se baja dos veces).
 */
import { ATTR } from '../shared/html-attrs';
import { type Recorder, parseEquipos, recorderFor, recordersOf, videoAccountsOf } from '../shared/miguel';
import { miguel, framePainter, frameSize, streamFrames } from './miguel-client';
import { type VideoCam, absent, allowedCams, videoAccess, ajaxCams, directCams, directRecorders, equipoCams, mergeCams, rtspCams } from '../shared/miguel-video';
import { type Wall, type WallOptions, openWall, wantHd } from './miguel-wall';
import { guard, watchDom } from './runtime';
import { createVisibility } from './visibility';
import { isPopoutButton, markPopout, takePopout } from '../shared/popout-wall';

const FPS = 8;
const MAX_CHANNELS = 16; // tope de cuadros en la grilla (cada uno es un video decodificándose)
const RETRY_MS = 30_000;
/** Sin permiso de video (403): no se insiste hasta dentro de 10 min (con «solo con alerta» la cuenta puede tener una después). */
const DENIED_MS = 10 * 60_000;
const EXTRA = 'gv-mgv-extra';
const IDLE = 'gv-mgv-idle';
const IDLE_FPS = 4;
/** Rótulo de Gavriel de un cuadro: «33501 · Canal 2» (en su propio span; el texto del cuadro lo pega con el de la cuenta). */
const LABEL = /·\s*Canal\s+(\d{1,2})$/;

/** Rótulo del cuadro partido en grabador y canal («1478 · Canal 2» → «1478», 2), o null. */
function labelOf(tile: HTMLElement): { prefix: string; channel: number } | null {
  for (const span of tile.querySelectorAll('span')) {
    const text = span.textContent?.trim() ?? '';
    const m = LABEL.exec(text);
    if (m) return { prefix: text.slice(0, m.index).trim(), channel: Number(m[1]) };
  }
  return null;
}
/** Canal del cuadro según su rótulo, o 0. */
const channelOf = (tile: HTMLElement): number => labelOf(tile)?.channel ?? 0;

interface Deps {
  accountNumber: () => string | null;
  configured: () => Promise<boolean>;
  /** Eventos de la cuenta abierta en pantalla, para avisar los nuevos sobre la pared. */
  events?: WallOptions['events'];
}

export interface MiguelVideoSwap {
  setEnabled: (on: boolean) => void;
  /** Cargar las cámaras al entrar a una cuenta (abre «Ver cámaras» de Gavriel). Sin esto, solo a pedido. */
  setAutoShow: (on: boolean) => void;
  onKey: (event: KeyboardEvent) => boolean;
  /** ¿Está abierta la pared? (sus teclas se atienden antes que cualquier otro atajo) */
  isOpen: () => boolean;
  /** Para los tests. */
  scan: () => void;
}

interface Feed {
  video: HTMLVideoElement;
  stop: () => void;
}

/** Cuadro de cámara de Gavriel: el contenedor del `<video>` con el rótulo «… · Canal N». */
function tileOf(video: HTMLVideoElement): HTMLElement | null {
  const tile = video.parentElement;
  return tile && channelOf(tile) ? tile : null;
}

const isLive = (tile: HTMLElement): boolean => /EN VIVO/i.test(tile.textContent ?? '');

const typing = (t: EventTarget | null): boolean =>
  t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || !!t.closest('[role="textbox"]'));

const CAMS_TTL_MS = 2 * 60_000;

export function createMiguelVideoSwap({ accountNumber, configured, events }: Deps): MiguelVideoSwap {
  let enabled = false;
  let stopWatch: (() => void) | null = null;
  let account: string | null = null;
  /** Grabadores de Miguel de la cuenta abierta y sus cuentas de video: undefined = no se sabe todavía. */
  let recorders: Recorder[] | undefined;
  let loading = false;
  let wall: Wall | null = null;
  let opening = false;
  /** Abrir la columna «Cámaras» de Gavriel solo al entrar a una cuenta (ajuste `autoCameras`); una vez por cuenta. */
  let autoShow = false;
  let shownFor: string | null = null;
  /** El operador pidió ver cámaras en esta cuenta («Ver cámaras» o clic en una). */
  let asked = false;
  const seen = createVisibility(() => scan());
  const feeds = new Map<HTMLElement, Feed>();
  const failedUntil = new Map<string, number>(); // «serial:canal» → hasta cuándo no reintentar Miguel

  const release = (tile: HTMLElement): void => {
    const f = feeds.get(tile);
    if (!f) return;
    feeds.delete(tile);
    f.stop();
  };
  const removeExtras = (): void => {
    for (const x of document.querySelectorAll<HTMLElement>(`.${EXTRA}`)) {
      release(x);
      x.remove();
    }
  };
  const releaseAll = (): void => {
    for (const tile of [...feeds.keys()]) release(tile);
    removeExtras();
  };

  /** Video de Miguel dentro de un botón en reposo de Gavriel. */
  const attachIdle = (button: HTMLElement, channel: number, serial: string): void => {
    const canvas = document.createElement('canvas');
    canvas.className = IDLE;
    canvas.setAttribute(ATTR.hint, '');
    const paint = framePainter(canvas);
    if (!paint) return;
    const stopFrames = streamFrames(
      { kind: 'hpp', serial, channel },
      IDLE_FPS,
      (bmp) => {
        paint(bmp);
        if (!canvas.isConnected) {
          button.append(canvas); // recién con el primer cuadro: si Miguel no entrega nada, queda el botón de Gavriel
          button.setAttribute(ATTR.miguelVideo, '');
        }
      },
      (_message, denied) => {
        failedUntil.set(`${serial}:${channel}`, Date.now() + (denied ? DENIED_MS : RETRY_MS));
        release(button);
      },
      undefined,
      false,
      false, // cuadro chico: la versión liviana (¼ de los píxeles)
    );
    feeds.set(button, {
      video: button as unknown as HTMLVideoElement,
      stop: () => {
        stopFrames();
        canvas.remove();
        button.removeAttribute(ATTR.miguelVideo);
      },
    });
  };

  /** Cuadro propio para un canal que Gavriel no armó: mismo hueco en la grilla y rótulo «… · Canal N» con «EN VIVO». */
  const extraTile = (channel: number, slot: HTMLElement, name: string): HTMLElement => {
    const tile = document.createElement('div');
    tile.className = `${slot.className} ${EXTRA} gv-mgv-cell`;
    const style = slot.getAttribute('style');
    if (style) tile.setAttribute('style', style);
    tile.dataset.ch = String(channel);
    tile.setAttribute(ATTR.hint, '');
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    const caption = document.createElement('div');
    caption.className = 'gv-mgv-cap';
    const label = document.createElement('span');
    label.textContent = `${name || 'Miguel'} · Canal ${channel}`;
    const live = document.createElement('span');
    live.textContent = 'EN VIVO';
    caption.append(label, live);
    const off = document.createElement('div');
    off.className = 'gv-mgv-off';
    off.textContent = 'Sin señal de Miguel';
    tile.append(video, caption, off);
    return tile;
  };

  /** Agrega a la grilla de Gavriel los canales del grabador que le faltan; con un solo cuadro (vista de una cámara) no. */
  const fillGrid = (tiles: readonly (readonly [HTMLVideoElement, HTMLElement])[], rec: Recorder): void => {
    const channels = rec.channels;
    const elements = tiles.map(([, t]) => t);
    let grid = elements[0]?.parentElement ?? null;
    while (grid && elements.filter((t) => grid!.contains(t)).length < 2) grid = grid.parentElement;
    if (!grid) return removeExtras(); // un cuadro suelto es la vista de una cámara: no se toca
    // El hueco de cada cuadro de Gavriel (su hijo directo en la grilla): la clase y el estilo se copian para calzar
    const slot = [...grid.children].find((c): c is HTMLElement => c instanceof HTMLElement && c.contains(elements[0]!)) ?? elements[0]!;
    const have = new Set(elements.map((t) => channelOf(t)));
    for (let ch = 1; ch <= Math.min(channels, MAX_CHANNELS); ch++) {
      if (absent.wait({ kind: 'hpp', serial: rec.serial, channel: ch })) {
        const gone = grid.querySelector<HTMLElement>(`.${EXTRA}[data-serial="${rec.serial}"][data-ch="${ch}"]`);
        if (gone) {
          release(gone);
          gone.remove(); // canal sin cámara: no deja un cuadro negro en la columna
        }
        continue;
      }
      if (have.has(ch) || grid.querySelector(`.${EXTRA}[data-serial="${rec.serial}"][data-ch="${ch}"]`)) continue;
      const extra = extraTile(ch, slot, rec.name);
      extra.dataset.serial = rec.serial;
      grid.append(extra);
    }
  };

  /** Grabadores con video en línea de la cuenta y de sus cuentas de video en Miguel (cada lista con caché de 2 min). */
  const fetchRecorders = async (n: string): Promise<Recorder[]> => {
    const lists = await Promise.all(videoAccountsOf(n).map(async (c) => {
      const r = await miguel('GET', `/api/dispositivos/cuenta/${c}`);
      return r.ok ? parseEquipos(r.data) : [];
    }));
    return recordersOf(lists);
  };

  /**
   * Todas las cámaras de la cuenta para la pared, de todas las marcas que Miguel entrega en vivo: Hik-Partner Pro (los
   * grabadores), Dahua DoLynk y con registro activo (en los equipos de la cuenta), Ajax y cámaras directas (sus listas traen
   * la cuenta) y, si ninguna nube dio cámaras, los grabadores por red local. Cada lista tiene caché en el fondo.
   */
  /** `recsP`: los grabadores, que pueden venir pidiéndose todavía (todo sale en paralelo: en frío ahorra viajes a Miguel). */
  const fetchWallCams = async (n: string, recsP: Promise<readonly Recorder[]>, onFirst: (cams: VideoCam[]) => void): Promise<VideoCam[]> => {
    const failed: string[] = [];
    const get = async (path: string): Promise<unknown> => {
      const r = await miguel('GET', path);
      if (!r.ok) failed.push(`${path.split('/')[2] ?? '?'} ${r.status}`);
      return r.ok ? r.data : null;
    };
    // Permiso de video del operador: sin permiso, nada; «solo con alerta», ni se piden las listas de marcas sin serie
    const accessP = get('/api/me').then(videoAccess);
    const withAccess = (path: string): Promise<unknown> => accessP.then((a) => (a === 'all' ? get(path) : null));
    const hppOf = (recs: readonly Recorder[]): VideoCam[] => recs.flatMap((r) => Array.from({ length: r.channels }, (_, i) => ({ src: { kind: 'hpp' as const, serial: r.serial, channel: i + 1 }, label: recs.length > 1 ? `${r.name || r.serial} · Cámara ${i + 1}` : `Cámara ${i + 1}` })));
    // Los grabadores son lo primero que se sabe (y casi siempre lo único): la pared arranca con ellos sin esperar a las demás marcas
    void Promise.all([accessP, recsP]).then(([a, recs]) => onFirst(mergeCams(allowedCams(hppOf(recs), a), [], MAX_CHANNELS))).catch(() => onFirst([]));
    const [access, recs, lists, ajax, rtsp, direct] = await Promise.all([
      accessP,
      recsP,
      Promise.all(videoAccountsOf(n).map(async (c) => parseEquipos(await get(`/api/dispositivos/cuenta/${c}`)))),
      withAccess('/api/ajax/video/camaras'),
      withAccess('/api/rtsp/camaras'),
      accessP.then((a) => (a === 'none' ? null : get('/api/hikdirecto/equipos'))),
    ]);
    if (access === 'none') return [];
    const hpp = hppOf(recs);
    const cloud = [...hpp, ...equipoCams(lists.flat()), ...ajaxCams(ajax, n), ...rtspCams(rtsp, n)];
    const local = cloud.length ? [] : (await Promise.all(directRecorders(direct, n).slice(0, 4).map(async (d) => directCams(await get(`/api/hikdirecto/${d.id}/info`), d)))).flat();
    const all = mergeCams(allowedCams(cloud, access), allowedCams(local, access), MAX_CHANNELS);
    // Diagnóstico (solo números y estados, nunca datos de la cuenta): cuántas cámaras dio cada marca y qué lista falló
    const by = new Map<string, number>();
    for (const c of [...cloud, ...local]) by.set(c.src.kind, (by.get(c.src.kind) ?? 0) + 1);
    document.documentElement.setAttribute(ATTR.videoSources, `${[...by].map(([k, v]) => `${k}:${v}`).join(' ') || 'sin cámaras'}${failed.length ? ` · fallaron: ${[...new Set(failed)].join(', ')}` : ''}`);
    return all;
  };

  /**
   * Lista de cámaras de la pared, pedida una sola vez por cuenta (con `autoCameras`, ya al abrir la cuenta).
   * Vale 2 min (las cámaras de una cuenta casi no cambian); si falla o viene vacía no se guarda.
   */
  interface Cams { n: string; at: number; first: Promise<VideoCam[]>; p: Promise<VideoCam[]> }
  let cams: Cams | null = null;
  const camsFor = (n: string): Cams => {
    if (cams?.n === n && Date.now() - cams.at < CAMS_TTL_MS) return cams;
    const recsP = account === n && recorders !== undefined ? Promise.resolve(recorders) : fetchRecorders(n);
    if (account === n) void recsP.then((r) => account === n && recorders === undefined && (recorders = r));
    let onFirst: (c: VideoCam[]) => void = () => undefined;
    const first = new Promise<VideoCam[]>((r) => (onFirst = r));
    const p = fetchWallCams(n, recsP, onFirst).catch(() => [] as VideoCam[]);
    const entry: Cams = { n, at: Date.now(), first: first.then((c) => (c.length ? c : p)), p };
    cams = entry;
    void p.then((list) => !list.length && cams === entry && (cams = null));
    return entry;
  };

  const loadRecorders = async (n: string): Promise<void> => {
    loading = true;
    const recs = await fetchRecorders(n).catch(() => []);
    loading = false;
    if (account !== n) return;
    recorders = recs;
    scan();
  };

  const gavrielAll = (): boolean => {
    const all = [...document.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === 'Ver cámaras');
    all?.click();
    return !!all;
  };

  /** `here`: la cuenta tiene que seguir abierta en esta pestaña (en la ventana de cámaras no hay cuenta en pantalla). */
  const openFor = async (n: string, here = true): Promise<void> => {
    if (opening || wall) return;
    opening = true;
    try {
      if (!(await configured())) return void gavrielAll();
      // La pared se abre YA (dentro del gesto de la tecla: así también entra la pantalla completa) y las cámaras llegan después
      const list = camsFor(n);
      const stay = (c: VideoCam[]): VideoCam[] => (here && accountNumber() !== n ? [] : c);
      const key = (c: VideoCam): string => JSON.stringify(c.src);
      releaseAll(); // los cuadros de Gavriel sueltan el video: no se baja dos veces
      wall = openWall({
        cameras: list.first.then(stay),
        more: Promise.all([list.first, list.p]).then(([first, all]) => {
          const have = new Set(first.map(key));
          return stay(all.filter((c) => !have.has(key(c))).slice(0, Math.max(0, MAX_CHANNELS - first.length)));
        }),
        title: `Cuenta ${n}`,
        onClose: () => ((wall = null), scan()),
        onEmpty: () => void gavrielAll(), // sin Miguel para esta cuenta: queda el de Gavriel
        ...(here && events ? { events } : {}), // en la ventana aparte no hay cuenta en pantalla: sin eventos
      });
    } finally {
      opening = false;
    }
  };

  const attach = (tile: HTMLElement, video: HTMLVideoElement, channel: number, serial: string, hd: boolean): void => {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    let stream: MediaStream | null = null;
    let first = true;
    const stopFrames = streamFrames(
      { kind: 'hpp', serial, channel },
      FPS,
      (bmp) => {
        const [w, h] = frameSize(bmp);
        if (canvas.width !== w || canvas.height !== h) {
          canvas.width = w;
          canvas.height = h;
        }
        ctx.drawImage(bmp, 0, 0);
        bmp.close();
        if (first) {
          // recién con el primer cuadro se reemplaza: si Miguel no entrega nada, el video de Gavriel ni se toca
          first = false;
          stream = canvas.captureStream(FPS);
          video.setAttribute(ATTR.miguelVideo, '');
          tile.setAttribute(ATTR.miguelVideo, '');
        }
        // El reproductor de Gavriel puede arrancar después y vaciar el `srcObject` (visto en vivo el 27/12/2026: cuadro negro con
        // Miguel dibujando): se vuelve a poner con el cuadro siguiente
        if (stream && video.srcObject !== stream) {
          video.srcObject = stream;
          void video.play().catch(() => undefined);
        }
      },
      (_message, denied) => {
        failedUntil.set(`${serial}:${channel}`, Date.now() + (denied ? DENIED_MS : RETRY_MS));
        release(tile); // vuelve el video de Gavriel
      },
      undefined,
      false,
      hd,
    );
    feeds.set(tile, {
      video,
      stop: () => {
        stopFrames();
        for (const t of stream?.getTracks() ?? []) t.stop();
        if (video.srcObject === stream && stream) {
          video.srcObject = null; // Gavriel retoma su `src`
          void video.play().catch(() => undefined);
        }
        video.removeAttribute(ATTR.miguelVideo);
        tile.removeAttribute(ATTR.miguelVideo);
      },
    });
  };

  /** «Abrir en otra ventana» en la cuenta: se anota el número para que la ventana nueva abra la pared (Gavriel la abre igual). */
  const notePopout = guard('miguel-popout', (event: MouseEvent): void => {
    const n = accountNumber();
    if (!n || !isPopoutButton(event.target instanceof Element ? event.target : null)) return;
    try {
      markPopout(localStorage, n, Date.now());
    } catch {
      /* sin localStorage */
    }
  });

  /** «Ver cámaras» o el clic en una cámara (también el que hace la propia extensión): recién ahí se empieza a pedir video. */
  const noteAsk = guard('miguel-ask', (event: MouseEvent): void => {
    if (asked) return;
    const button = event.target instanceof Element ? event.target.closest<HTMLElement>('button') : null;
    if (!button || !(button.textContent?.trim() === 'Ver cámaras' || channelOf(button))) return;
    asked = true;
    setTimeout(scan, 0); // después de que Gavriel arme sus cuadros
  });

  const scan = guard('miguel-video', (): void => {
    if (!enabled) return;
    if (document.hidden || wall) return releaseAll();
    const n = accountNumber();
    if (n !== account) {
      releaseAll();
      if (account !== null) asked = false; // otra cuenta: vuelve a esperar (un clic antes de saber el número no se pierde)
      account = n;
      recorders = undefined;
      failedUntil.clear();
      shownFor = null;
      if (n && autoShow) void configured().then((yes) => yes && account === n && void camsFor(n)); // precarga para F
    }
    if (n && autoShow && shownFor !== n && gavrielAll()) shownFor = n; // como si se apretara «Ver cámaras», una vez por cuenta
    // Cuadros que ya no están, que cambiaron de video o que pasaron a grabación: se sueltan
    for (const [tile, f] of feeds) {
      if (tile.tagName === 'BUTTON') {
        if (!tile.isConnected || !channelOf(tile)) release(tile);
      } else if (!tile.isConnected || !f.video.isConnected || f.video.parentElement !== tile || !isLive(tile)) release(tile);
    }
    if (!n || !(asked || autoShow)) return;
    const liveTiles = (): (readonly [HTMLVideoElement, HTMLElement])[] =>
      [...document.querySelectorAll<HTMLVideoElement>('video')]
        .map((v) => [v, tileOf(v)] as const)
        .filter((x): x is readonly [HTMLVideoElement, HTMLElement] => !!x[1] && isLive(x[1]));
    const tiles = liveTiles();
    const idle = [...document.querySelectorAll<HTMLButtonElement>('button')].filter((b) => !!channelOf(b) && !b.querySelector('video') && !b.closest('.gv-wall'));
    if (!tiles.length && !idle.length) return;
    if (recorders === undefined) {
      if (!loading) void configured().then((yes) => (yes ? loadRecorders(n) : void (recorders = [])));
      return;
    }
    if (!recorders.length) return;
    // Cada cuadro de Gavriel, con su grabador de Miguel según el rótulo (los agregados ya traen el suyo)
    const native = tiles.filter(([, t]) => !t.classList.contains(EXTRA));
    const prefixes = [...native.map(([, t]) => labelOf(t)?.prefix ?? ''), ...idle.map((b) => labelOf(b)?.prefix ?? '')];
    const recOf = (tile: HTMLElement): Recorder | null => {
      if (tile.classList.contains(EXTRA)) return recorders!.find((r) => r.serial === tile.dataset.serial) ?? null;
      return recorderFor(labelOf(tile)?.prefix ?? '', recorders!, prefixes);
    };
    // Los canales que Gavriel no armó: solo si todos sus cuadros son de un mismo grabador de Miguel
    const groups = new Set(native.map(([, t]) => recOf(t)?.serial ?? ''));
    const only = groups.size === 1 ? recorders.find((r) => groups.has(r.serial)) : undefined;
    if (only && native.length) fillGrid(native, only);
    else removeExtras();
    let budget = MAX_CHANNELS - feeds.size;
    for (const button of idle) {
      if (!seen.visible(button)) {
        release(button);
        continue;
      }
      if (feeds.has(button) || budget <= 0) continue;
      const rec = recOf(button);
      const channel = channelOf(button);
      if (!rec || !channel || channel > rec.channels || (failedUntil.get(`${rec.serial}:${channel}`) ?? 0) > Date.now() || absent.wait({ kind: 'hpp', serial: rec.serial, channel })) continue;
      attachIdle(button, channel, rec.serial);
      budget--;
    }
    const live = liveTiles().filter(([, tile]) => seen.visible(tile) || (release(tile), false));
    const hd = wantHd(live.length, false);
    for (const [video, tile] of live) {
      if (feeds.has(tile)) continue;
      const rec = recOf(tile);
      const channel = channelOf(tile);
      if (!rec || !channel || channel > rec.channels || (failedUntil.get(`${rec.serial}:${channel}`) ?? 0) > Date.now() || absent.wait({ kind: 'hpp', serial: rec.serial, channel })) continue;
      attach(tile, video, channel, rec.serial, hd);
    }
  });

  return {
    setEnabled(on) {
      enabled = on;
      if (on && !stopWatch) {
        stopWatch = watchDom(scan, { delayMs: 300, fallbackMs: 5000, name: 'miguel-video' });
        document.addEventListener('visibilitychange', scan);
        document.addEventListener('click', notePopout, true);
        document.addEventListener('click', noteAsk, true);
        try {
          // ¿Esta es la ventana de cámaras que abrió «Abrir en otra ventana»? Entonces, la pared de Miguel de esa cuenta
          const n = takePopout(localStorage, Date.now(), location.pathname, location.search);
          if (n) void openFor(n, false);
        } catch {
          /* sin localStorage: queda la ventana de Gavriel */
        }
      } else if (!on && stopWatch) {
        stopWatch();
        document.removeEventListener('visibilitychange', scan);
        document.removeEventListener('click', notePopout, true);
        document.removeEventListener('click', noteAsk, true);
        seen.stop();
        stopWatch = null;
        wall?.close();
        releaseAll();
      }
    },
    setAutoShow(on) {
      autoShow = on;
      if (on) scan();
    },
    isOpen: () => wall !== null,
    onKey(event) {
      if (wall) return wall.onKey(event);
      if (event.code !== 'KeyF' || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.repeat || typing(event.target)) return false;
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return false;
      const n = accountNumber();
      if (!n || !document.querySelector('video, button')) return false;
      event.preventDefault();
      void openFor(n);
      return true;
    },
    scan,
  };
}
