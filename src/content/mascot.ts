/**
 * La mascota: el bichito pixelado de Claude viviendo en un bosque, en la franja libre del centro de la barra de arriba.
 *
 * Tiene una vida propia que **nunca se corta**: camina, hace cosas (café, leer, programar, pensar, meditar, dormir) y sale
 * de excursión (bici, avioneta, pesca, fogata). Lo que pasa en Gavriel solo le cambia dos cosas, sin interrumpirlo:
 *  - mientras llamás lleva puesta una vincha con micrófono, haga lo que haga (también volando o en bici);
 *  - cuando cerrás una intervención festeja un momento (salta; en bici o volando, chispas) y sigue con lo suyo.
 * Al pasarle el mouse saluda; un clic es una caricia. El dibujo es el Claude de bloques de la terminal de Claude Code,
 * animado cuadro a cuadro (shared/clawd-sprite.ts); se mueve con un transform (sin relayout) y nunca salta de un lugar a
 * otro: cada recorrido sale de donde está de verdad. Sin barra o con la ventana angosta queda en la esquina de abajo a la
 * izquierda. Con la pestaña oculta no hace nada.
 */
import { ATTR } from '../shared/html-attrs';
import {
  type Activity,
  type Pose,
  type Trip,
  CHEER_MS,
  PLACES,
  TRIP_CHANCE,
  WANDER_CHANCE,
  activityDuration,
  isNight,
  nextActivity,
  nextSpot,
  pickTrip,
} from '../shared/mascot-mood';
import { POSES, VIEWBOX, dress, renderFrame, renderScenery } from '../shared/clawd-sprite';

const TOPBAR = '.layout-topbar';
/** Ancho del personaje en px (coincide con el CSS: 24×16 unidades a 4 px). */
const ACTOR = 96;
/** Margen a cada lado del escenario y ancho mínimo para que tenga sentido caminar. */
const GAP = 24;
const MIN_STAGE = 160;

export interface Mascot {
  setEnabled: (on: boolean) => void;
  /** ¿Estás en una llamada? (se llama en cada pasada del observador: solo cambia algo si cambió). */
  sense: (now: { calling: boolean }) => void;
  /** Festeja (intervención cerrada) y sigue con lo suyo. */
  cheer: () => void;
  /** Vuelve a ubicar el escenario si la barra se redibujó o cambió de tamaño. */
  ensureMounted: () => void;
  /** Para pruebas. */
  root: HTMLElement;
  pose: () => Pose;
  /** Lo que se ve ahora (la pose, o el festejo si está festejando a pie). */
  shown: () => Pose;
  wearing: () => { headset: boolean; sparkles: boolean };
}

export function createMascot(rand: () => number = Math.random): Mascot {
  const root = document.createElement('div');
  root.className = 'gv-mascot';
  root.setAttribute(ATTR.hint, ''); // lo dibuja la extensión: los observadores lo ignoran
  const actor = document.createElement('div');
  actor.className = 'gv-claude';
  actor.setAttribute('role', 'img');
  actor.setAttribute('aria-label', 'Claude');
  root.append(actor);

  let enabled = false;
  let calling = false;
  let cheering = false;
  let vehicle: 'bike' | 'plane' | null = null;

  // ---------- Dibujo: un SVG que se redibuja cuadro a cuadro (pixel art, ver shared/clawd-sprite.ts) ----------
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', VIEWBOX);
  svg.setAttribute('shape-rendering', 'crispEdges');
  svg.setAttribute('aria-hidden', 'true');
  actor.append(svg);
  let pose: Pose = 'idle';
  let tick = 0;
  let fast = false;
  let lastSvg = '';
  let clock: ReturnType<typeof setInterval> | undefined;
  /** A pie el festejo es saltar; en bici o volando no se puede bajar: lleva chispas encima. */
  const shown = (): Pose => (cheering && !vehicle ? 'happy' : pose);
  const draw = (): void => {
    const now = shown();
    actor.dataset.pose = now;
    const frame = dress(POSES[now].frame(tick), { headset: calling, sparkles: cheering && !!vehicle }, tick);
    const html = renderFrame(frame); // constantes del propio módulo, no datos de la página
    if (html !== lastSvg) {
      svg.innerHTML = html;
      lastSvg = html;
    }
  };
  const runClock = (): void => {
    clearInterval(clock);
    clock = undefined;
    if (!enabled || document.hidden) return; // con la pestaña oculta no hay temporizador: no despierta nada (vuelve en onVisible)
    const fps = POSES[shown()].fps * (fast && pose === 'walk' ? 1.75 : 1);
    clock = setInterval(() => {
      tick++;
      draw();
    }, Math.round(1000 / fps));
  };
  /** Al ocultar la pestaña se detiene el reloj de cuadros; al volver se retoma. */
  const onVisible = (): void => {
    if (!enabled) return;
    if (document.hidden) {
      clearInterval(clock);
      clock = undefined;
    } else {
      draw();
      runClock();
      // El paso que quedó guardado mientras la pestaña estaba oculta sigue ahora (antes se despertaba cada 5 s a mirar)
      const step = parked;
      parked = null;
      if (step) later(500, step);
    }
  };
  /** El redimensionado se agrupa en un solo cálculo por cuadro de pantalla (layout lee tamaños y fuerza el diseño). */
  let layoutQueued = false;
  const queueLayout = (): void => {
    if (layoutQueued) return;
    layoutQueued = true;
    requestAnimationFrame(() => {
      layoutQueued = false;
      if (enabled) layout();
    });
  };
  const show = (next: Pose): void => {
    const changed = next !== pose;
    pose = next;
    if (changed) tick = 0;
    draw();
    if (changed || clock === undefined) runClock();
  };

  // ---------- Escenario: el hueco entre el título y los botones de la barra, con el bosque de fondo ----------
  const scene = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  scene.setAttribute('class', 'gv-scene');
  scene.setAttribute('shape-rendering', 'crispEdges');
  scene.setAttribute('aria-hidden', 'true');
  root.prepend(scene);
  let stage = 0; // ancho útil (px)
  let pos = 0.5; // dónde está (0 a 1; fuera de ese rango, afuera de la franja)
  let alt = 0; // altura (px, negativo = arriba): solo al volar
  let bikeAt: number | null = PLACES.bike;
  let planeAt: number | null = PLACES.plane;
  let night = isNight(new Date().getHours());
  const px = (at: number): number => Math.round(at * Math.max(0, stage - ACTOR));
  const setXY = (x: number, y: number, ms = 0): void => {
    actor.style.transition = ms > 0 ? `transform ${ms}ms linear` : 'none';
    actor.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
  };
  const place = (at: number): void => setXY(px(at), alt);
  /** Dónde está de verdad ahora (a mitad de un recorrido el transform va por el medio). */
  const currentXY = (): { x: number; y: number } => {
    try {
      const m = new DOMMatrixReadOnly(getComputedStyle(actor).transform);
      if (Number.isFinite(m.m41) && Number.isFinite(m.m42)) return { x: m.m41, y: m.m42 };
    } catch {
      /* sin DOMMatrix (pruebas) */
    }
    return { x: px(pos), y: alt };
  };
  const currentPos = (): number => (stage > 0 ? currentXY().x / Math.max(1, stage - ACTOR) : pos);
  /** Redibuja el fondo (cambió el ancho, se subió o bajó de un vehículo, o se hizo de noche). */
  const paintScene = (): void => {
    if (stage <= 0) {
      scene.innerHTML = '';
      return;
    }
    const height = root.clientHeight || 70;
    scene.setAttribute('viewBox', `0 0 ${stage} ${height}`);
    scene.setAttribute('width', String(stage));
    scene.setAttribute('height', String(height));
    // Constantes y números propios (no datos de la página)
    scene.innerHTML = renderScenery({ width: stage, height, at: px, bikeAt, planeAt, pondAt: PLACES.pond, fireAt: PLACES.fire, night });
  };
  /** Barra y cantidad de piezas de la última medición: si no cambiaron y la mascota sigue puesta, no hace falta volver a medir. */
  let measured: { bar: Element | null; count: number } | null = null;
  const layout = (): void => {
    const bar = document.querySelector<HTMLElement>(TOPBAR);
    measured = { bar, count: bar?.firstElementChild?.childElementCount ?? -1 };
    const row = bar?.firstElementChild;
    const first = row?.firstElementChild;
    const last = row?.lastElementChild;
    let left = 0;
    let width = 0;
    if (bar && first && last && first !== last) {
      const b = bar.getBoundingClientRect();
      left = first.getBoundingClientRect().right - b.left + GAP;
      width = last.getBoundingClientRect().left - b.left - GAP - left;
    }
    const top = !!bar && width >= MIN_STAGE && window.innerWidth > 1100;
    const parent = top ? bar! : document.body;
    if (root.parentElement !== parent) parent.append(root);
    root.classList.toggle('gv-mascot-top', top);
    const nextStage = top ? Math.round(width) : 0;
    if (top) {
      root.style.left = `${Math.round(left)}px`;
      root.style.width = `${nextStage}px`;
    } else {
      root.style.removeProperty('left');
      root.style.removeProperty('width');
    }
    if (nextStage !== stage) {
      stage = nextStage;
      place(pos); // cambió el ancho: se reubica sin animar
      paintScene();
    }
  };

  // ---------- Motor: una sola cadena de pasos con un solo temporizador ----------
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** Paso pendiente con la pestaña oculta (sin temporizador: lo retoma onVisible). */
  let parked: (() => void) | null = null;
  let cheerTimer: ReturnType<typeof setTimeout> | undefined;
  let activity: Activity = 'idle';
  let waving = false;

  const later = (ms: number, step: () => void): void => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (!enabled) return;
      if (document.hidden) return void (parked = step); // con la pestaña oculta queda guardado, sin temporizador
      step();
    }, ms);
  };
  const pause = (min: number, max: number): number => min + Math.round(rand() * (max - min));

  /**
   * Se traslada desde donde está de verdad (nunca salta) hasta `to` y la altura `y`, con la pose y la velocidad (px/s)
   * dadas, y después sigue con `then`. Mira hacia donde va.
   */
  const travel = (to: number, how: { pose: Pose; speed: number; y?: number }, then: () => void): void => {
    const from = currentXY();
    const toX = px(to);
    const toY = how.y ?? 0;
    const distance = Math.hypot(toX - from.x, toY - from.y);
    pos = to;
    alt = toY;
    if (distance < 4) return then();
    if (Math.abs(toX - from.x) >= 4) actor.classList.toggle('gv-left', toX < from.x);
    setXY(from.x, from.y); // fija el punto de partida
    fast = how.pose === 'walk' && how.speed > 100;
    show(how.pose);
    const ms = Math.max(300, Math.round((distance / how.speed) * 1000));
    void actor.offsetWidth; // aplica la partida antes de animar
    setXY(toX, toY, ms);
    later(ms, then);
  };
  const walkTo = (to: number, then: () => void): void => travel(to, { pose: 'walk', speed: 34 }, then);

  // ---------- Vehículos: se sube donde está estacionado y lo deja donde se baja ----------
  const mount = (v: 'bike' | 'plane'): void => {
    vehicle = v;
    if (v === 'bike') bikeAt = null;
    else planeAt = null;
    paintScene();
  };
  const dismount = (): void => {
    if (vehicle === 'bike') bikeAt = pos;
    else if (vehicle === 'plane') planeAt = pos;
    vehicle = null;
    alt = 0;
    paintScene();
    show('idle');
  };
  const offLeft = (): number => -(ACTOR + 40) / Math.max(1, stage - ACTOR);
  const offRight = (): number => 1 + (ACTOR + 40) / Math.max(1, stage - ACTOR);

  /** Paseo en bici: va a buscarla, sale por un costado, da la vuelta (entra por el otro) y la deja en otro lado. */
  const rideBike = (): void =>
    walkTo(bikeAt ?? PLACES.bike, () => {
      mount('bike');
      const toRight = rand() < 0.5;
      travel(toRight ? offRight() : offLeft(), { pose: 'bike', speed: 75 }, () =>
        later(pause(6_000, 16_000), () => {
          pos = toRight ? offLeft() : offRight(); // dio la vuelta: entra por el otro lado (fuera de cuadro)
          place(pos);
          travel(0.1 + rand() * 0.8, { pose: 'bike', speed: 75 }, () => {
            dismount();
            later(1_500, routine);
          });
        }),
      );
    });

  /** Vuelo: carretea, despega saliendo de la franja, pasa volando por arriba y aterriza en otro lugar. */
  const flyPlane = (): void =>
    walkTo(planeAt ?? PLACES.plane, () => {
      mount('plane');
      const toLeft = pos > 0.5; // despega hacia el lado con más pista
      const runway = Math.min(0.95, Math.max(0.05, pos + (toLeft ? -0.25 : 0.25)));
      travel(runway, { pose: 'plane', speed: 60 }, () =>
        travel(toLeft ? offLeft() : offRight(), { pose: 'plane', speed: 150, y: -22 }, () =>
          later(pause(5_000, 12_000), () => {
            const fromLeft = rand() < 0.5; // pasada por arriba, de un costado al otro
            pos = fromLeft ? offLeft() : offRight();
            alt = -24;
            place(pos);
            travel(fromLeft ? offRight() : offLeft(), { pose: 'plane', speed: 120, y: -24 }, () =>
              later(pause(4_000, 10_000), () =>
                // Aterriza entrando por donde terminó la pasada
                travel(0.15 + rand() * 0.7, { pose: 'plane', speed: 110, y: 0 }, () => {
                  dismount();
                  later(1_500, routine);
                }),
              ),
            );
          }),
        ),
      );
    });

  /** Pesca en el estanque o se sienta junto a la fogata un rato. */
  const sitAt = (spot: number, what: 'fish' | 'campfire'): void =>
    walkTo(spot, () => {
      actor.classList.remove('gv-left'); // mira al agua / al fuego (a la derecha)
      show(what);
      later(pause(25_000, 60_000), routine);
    });

  let lastTrip: Trip | null = null;
  /** Su rutina: pasear, hacer algo en un lugar o salir de excursión, y repetir. Nada la interrumpe. */
  const routine = (): void => {
    const hour = new Date().getHours();
    if (isNight(hour) !== night) {
      night = isNight(hour);
      paintScene();
    }
    // Excursiones solo con lugar de sobra para que se lean
    if (stage >= 600 && rand() < TRIP_CHANCE) {
      const trip = pickTrip(lastTrip, rand(), hour);
      lastTrip = trip;
      if (trip === 'bike') return rideBike();
      if (trip === 'plane') return flyPlane();
      return sitAt(trip === 'fish' ? PLACES.pond : PLACES.fire, trip);
    }
    if (rand() < WANDER_CHANCE) {
      walkTo(nextSpot(currentPos(), rand()), () => {
        show('idle');
        later(pause(4_000, 9_000), routine);
      });
      return;
    }
    activity = nextActivity(activity, rand(), hour);
    const doIt = (): void => {
      show(activity);
      later(activityDuration(activity, rand()), routine);
    };
    // Los gestos cortos se hacen ahí mismo; para lo demás primero va a otro lugar
    if (activity === 'yawn' || activity === 'peek') doIt();
    else walkTo(nextSpot(currentPos(), rand()), doIt);
  };

  // Al pasarle el mouse saluda y un clic es una caricia (a pie y quieto); después sigue con lo que hacía
  const gesture = (g: 'wave' | 'pet', ms: number): void => {
    if (vehicle || pose === 'walk' || waving) return;
    waving = true;
    const back = pose;
    show(g);
    setTimeout(() => {
      waving = false;
      if (pose === g) show(back);
    }, ms);
  };
  actor.addEventListener('pointerenter', () => gesture('wave', 2_200));
  actor.addEventListener('click', () => gesture('pet', 2_500));

  return {
    root,
    pose: () => pose,
    shown,
    wearing: () => ({ headset: calling, sparkles: cheering && !!vehicle }),
    cheer() {
      if (!enabled) return;
      cheering = true;
      clearTimeout(cheerTimer);
      cheerTimer = setTimeout(() => {
        cheering = false;
        draw();
        runClock();
      }, CHEER_MS);
      draw();
      runClock();
    },
    ensureMounted() {
      // En el próximo cuadro, no dentro de la pasada: layout() mide y escribe, y en medio de las lecturas forzaba el diseño
      if (!enabled || !document.body) return;
      // Cada pasada del observador pedía medir (3 getBoundingClientRect y diseño forzado) aunque nada hubiera cambiado. El
      // redimensionado de la ventana ya llama a layout por su lado
      const bar = document.querySelector(TOPBAR);
      if (root.isConnected && measured && measured.bar === bar && measured.count === (bar?.firstElementChild?.childElementCount ?? -1)) return;
      queueLayout();
    },
    sense(now) {
      if (!enabled || now.calling === calling) return;
      calling = now.calling; // se pone o se saca la vincha; lo que estaba haciendo sigue igual
      draw();
    },
    setEnabled(on) {
      if (on === enabled) return;
      enabled = on;
      if (on) {
        const start = (): void => {
          if (!enabled) return;
          layout();
          pos = 0.15 + rand() * 0.7;
          place(pos);
          show('idle');
          later(2_500, routine);
        };
        if (document.body) start();
        else document.addEventListener('DOMContentLoaded', start, { once: true });
        window.addEventListener('resize', queueLayout);
        document.addEventListener('visibilitychange', onVisible);
      } else {
        for (const t of [timer, cheerTimer]) clearTimeout(t);
        parked = null;
        measured = null;
        clearInterval(clock);
        clock = undefined;
        window.removeEventListener('resize', queueLayout);
        document.removeEventListener('visibilitychange', onVisible);
        calling = cheering = waving = false;
        activity = 'idle';
        vehicle = null;
        bikeAt = PLACES.bike;
        planeAt = PLACES.plane;
        alt = 0;
        stage = 0;
        show('idle');
        clearInterval(clock);
        clock = undefined;
        root.remove();
      }
    },
  };
}
