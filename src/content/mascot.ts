/**
 * La mascota: el bichito pixelado de Claude viviendo en la franja libre del centro de la barra de arriba de Gavriel.
 *
 * El escenario ocupa el hueco entre el título (izquierda) y los botones (derecha). Ahí camina, se detiene a hacer cosas
 * por su cuenta y reacciona a lo que pasa (ver shared/mascot-mood.ts). Al pasarle el mouse saluda; un clic es una
 * caricia. El dibujo es el Claude de bloques de la terminal de Claude Code, animado cuadro a cuadro (shared/clawd-sprite.ts);
 * acá se elige la pose, se avanza el cuadro y se lo mueve con un transform (sin relayout). Sin barra o con la ventana angosta queda quieto en
 * la esquina de abajo a la izquierda. Con la pestaña oculta no hace nada.
 */
import {
  type Activity,
  type Pose,
  type Reaction,
  type Sense,
  REACTION_SPOT,
  RUNS_TO,
  WANDER_CHANCE,
  activityDuration,
  nextActivity,
  type Trip,
  PLACES,
  TRIP_CHANCE,
  isNight,
  nextSpot,
  pickTrip,
  reactionOf,
} from '../shared/mascot-mood';
import { POSES, VIEWBOX, renderFrame, renderScenery } from '../shared/clawd-sprite';

const TOPBAR = '.layout-topbar';
/** Ancho del personaje en px (coincide con el CSS: 24×16 unidades a 4 px). */
const ACTOR = 96;
/** Margen a cada lado del escenario y ancho mínimo para que tenga sentido caminar. */
const GAP = 24;
const MIN_STAGE = 160;

export interface MascotSense {
  ringing: boolean;
  calling: boolean;
  music: boolean;
}

export interface Mascot {
  setEnabled: (on: boolean) => void;
  /** Lo que está pasando ahora (se llama en cada pasada del observador: solo reacciona si cambió). */
  sense: (now: MascotSense) => void;
  /** Festeja (intervención cerrada). */
  cheer: () => void;
  /** Entró un evento nuevo. */
  alert: () => void;
  /** Vuelve a ubicar el escenario si la barra se redibujó o cambió de tamaño. */
  ensureMounted: () => void;
  /** Para pruebas. */
  root: HTMLElement;
  pose: () => Pose;
}

export function createMascot(rand: () => number = Math.random): Mascot {
  const root = document.createElement('div');
  root.className = 'gv-mascot';
  root.setAttribute('data-gv-hint', ''); // lo dibuja la extensión: los observadores lo ignoran
  const actor = document.createElement('div');
  actor.className = 'gv-claude';
  actor.setAttribute('role', 'img');
  actor.setAttribute('aria-label', 'Claude');
  root.append(actor);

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
  const draw = (): void => {
    const html = renderFrame(POSES[pose].frame(tick)); // constantes del propio módulo, no datos de la página
    if (html !== lastSvg) {
      svg.innerHTML = html;
      lastSvg = html;
    }
  };
  const runClock = (): void => {
    clearInterval(clock);
    clock = undefined;
    if (!enabled) return;
    const fps = POSES[pose].fps * (fast && pose === 'walk' ? 1.75 : 1);
    clock = setInterval(() => {
      if (document.hidden) return;
      tick++;
      draw();
    }, Math.round(1000 / fps));
  };
  const show = (next: Pose): void => {
    const changed = next !== pose;
    pose = next;
    actor.dataset.pose = next;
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
  let vehicle: 'bike' | 'plane' | null = null;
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
  const currentPos = (): number => {
    const span = Math.max(1, stage - ACTOR);
    return stage > 0 ? currentXY().x / span : pos;
  };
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
  const layout = (): void => {
    const bar = document.querySelector<HTMLElement>(TOPBAR);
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
  let enabled = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let sense: Sense = { ringing: false, calling: false, music: false, cheering: false, alerting: false };
  let reaction: Reaction | null = null;
  let activity: Activity = 'idle';
  let cheerTimer: ReturnType<typeof setTimeout> | undefined;
  let alertTimer: ReturnType<typeof setTimeout> | undefined;
  let waving = false;

  const later = (ms: number, step: () => void): void => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (!enabled) return;
      if (document.hidden) return later(5000, step); // con la pestaña oculta espera, sin gastar nada
      step();
    }, ms);
  };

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
    const run = how.pose === 'walk' && how.speed > 100;
    actor.classList.toggle('gv-run', run);
    setXY(from.x, from.y); // fija el punto de partida (por si venía en movimiento)
    if (fast !== run) {
      fast = run;
      if (pose === 'walk') runClock(); // ya caminaba: cambia el paso
    }
    show(how.pose);
    const ms = Math.max(300, Math.round((distance / how.speed) * 1000));
    void actor.offsetWidth; // aplica la partida antes de animar
    setXY(toX, toY, ms);
    later(ms, () => {
      actor.classList.remove('gv-run');
      then();
    });
  };
  /** Camina (o corre) hasta `to`. */
  const walkTo = (to: number, run: boolean, then: () => void): void =>
    travel(to, { pose: 'walk', speed: run ? 160 : 34 }, then);

  // ---------- Vehículos: se suben donde están estacionados y quedan donde se bajan ----------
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
  /** Vuelve a tierra y se baja ahí mismo (si estaba fuera de la franja, entra por donde salió). */
  const bringDown = (near: number, then: () => void): void => {
    const v = vehicle;
    if (!v) return then();
    const target = Math.min(0.9, Math.max(0.1, near));
    travel(target, { pose: v, speed: v === 'plane' ? 200 : 140, y: 0 }, () => {
      dismount();
      then();
    });
  };
  const pause = (min: number, max: number): number => min + Math.round(rand() * (max - min));
  const offLeft = -(ACTOR + 40) / Math.max(1, stage - ACTOR);
  const offRight = (): number => 1 + (ACTOR + 40) / Math.max(1, stage - ACTOR);

  /** Paseo en bici: va a buscarla, sale por un costado, da la vuelta (entra por el otro) y la deja en otro lado. */
  const rideBike = (): void => {
    walkTo(bikeAt ?? PLACES.bike, false, () => {
      mount('bike');
      const toRight = rand() < 0.5;
      travel(toRight ? offRight() : offLeft, { pose: 'bike', speed: 75 }, () =>
        later(pause(6_000, 16_000), () => {
          pos = toRight ? offLeft : offRight(); // dio la vuelta al mundo: entra por el otro lado
          place(pos);
          travel(0.1 + rand() * 0.8, { pose: 'bike', speed: 75 }, () => {
            dismount();
            later(1_500, routine);
          });
        }),
      );
    });
  };

  /** Vuelo: carretea, despega saliendo de la franja, pasa volando por arriba y aterriza en otro lugar. */
  const flyPlane = (): void => {
    walkTo(planeAt ?? PLACES.plane, false, () => {
      mount('plane');
      const toLeft = pos > 0.5; // despega hacia el lado con más pista
      const runway = Math.min(0.95, Math.max(0.05, pos + (toLeft ? -0.25 : 0.25)));
      travel(runway, { pose: 'plane', speed: 60 }, () =>
        travel(toLeft ? offLeft : offRight(), { pose: 'plane', speed: 150, y: -22 }, () =>
          later(pause(5_000, 12_000), () => {
            // Pasada por arriba, de un costado al otro
            const fromLeft = rand() < 0.5;
            pos = fromLeft ? offLeft : offRight();
            alt = -24;
            place(pos);
            travel(fromLeft ? offRight() : offLeft, { pose: 'plane', speed: 120, y: -24 }, () =>
              later(pause(4_000, 10_000), () => {
                // Aterriza entrando por donde terminó la pasada
                const land = fromLeft ? 0.25 + rand() * 0.6 : 0.15 + rand() * 0.6;
                travel(land, { pose: 'plane', speed: 110, y: 0 }, () => {
                  dismount();
                  later(1_500, routine);
                });
              }),
            );
          }),
        ),
      );
    });
  };

  /** Pesca en el estanque o se sienta junto a la fogata un rato. */
  const sitAt = (spot: number, what: 'fish' | 'campfire'): void => {
    walkTo(spot, false, () => {
      actor.classList.remove('gv-left'); // mira al agua / al fuego (a la derecha)
      show(what);
      later(pause(25_000, 60_000), routine);
    });
  };

  let lastTrip: Trip | null = null;
  /** Rutina propia: pasear, hacer algo en un lugar o salir de excursión, y repetir. */
  const routine = (): void => {
    if (reaction) return;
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
      walkTo(nextSpot(currentPos(), rand()), false, () => {
        show('idle');
        later(4_000 + Math.round(rand() * 5_000), routine);
      });
      return;
    }
    activity = nextActivity(activity, rand(), new Date().getHours());
    const doIt = (): void => {
      show(activity);
      later(activityDuration(activity, rand()), routine);
    };
    // Los gestos cortos se hacen ahí mismo; para lo demás primero se va a otro lugar
    if (activity === 'yawn' || activity === 'peek') doIt();
    else walkTo(nextSpot(currentPos(), rand()), false, doIt);
  };

  /** Mientras suena música alterna entre escuchar y bailar. */
  const groove = (dance: boolean): void => {
    show(dance ? 'dance' : 'music');
    later(8_000 + Math.round(rand() * 6_000), () => groove(!dance));
  };

  /** Recalcula qué hacer cuando cambia lo que pasa en Gavriel. */
  const replan = (): void => {
    const next = reactionOf(sense);
    if (next === reaction) return;
    reaction = next;
    clearTimeout(timer);
    const go = (): void => {
      if (!next) {
        show('idle');
        later(1_500, routine); // un respiro y vuelve a lo suyo
        return;
      }
      const hold = (): void => (next === 'music' ? groove(false) : show(next));
      const spot = REACTION_SPOT[next];
      if (spot === undefined) {
        const here = currentXY();
        setXY(here.x, here.y); // se queda donde está
        hold();
      } else walkTo(spot, RUNS_TO.has(next), hold);
    };
    // En bici o volando primero vuelve a tierra y se baja (nada de aparecer de golpe en otro lado)
    if (vehicle) bringDown(next ? (REACTION_SPOT[next] ?? currentPos()) : currentPos(), go);
    else go();
  };

  // Al pasarle el mouse saluda (si está en su rutina); un clic es una caricia
  actor.addEventListener('pointerenter', () => {
    if (reaction || vehicle || pose === 'walk' || waving) return;
    waving = true;
    const back = pose;
    show('wave');
    setTimeout(() => {
      waving = false;
      if (pose === 'wave') show(back);
    }, 2_200);
  });
  actor.addEventListener('click', () => {
    if (reaction || vehicle || pose === 'walk') return;
    const back = pose;
    show('pet');
    setTimeout(() => {
      if (pose === 'pet') show(back);
    }, 2_500);
  });

  const pulse = (key: 'cheering' | 'alerting', ms: number): void => {
    if (!enabled) return;
    sense = { ...sense, [key]: true };
    const t = setTimeout(() => {
      sense = { ...sense, [key]: false };
      replan();
    }, ms);
    if (key === 'cheering') {
      clearTimeout(cheerTimer);
      cheerTimer = t;
    } else {
      clearTimeout(alertTimer);
      alertTimer = t;
    }
    replan();
  };

  return {
    root,
    pose: () => pose,
    cheer: () => pulse('cheering', 4_000),
    alert: () => pulse('alerting', 6_000),
    ensureMounted() {
      if (enabled && document.body) layout();
    },
    sense(now) {
      if (!enabled) return;
      if (now.ringing === sense.ringing && now.calling === sense.calling && now.music === sense.music) return;
      sense = { ...sense, ...now };
      replan();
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
        window.addEventListener('resize', layout);
      } else {
        for (const t of [timer, cheerTimer, alertTimer]) clearTimeout(t);
        clearInterval(clock);
        clock = undefined;
        window.removeEventListener('resize', layout);
        sense = { ringing: false, calling: false, music: false, cheering: false, alerting: false };
        reaction = null;
        activity = 'idle';
        vehicle = null;
        bikeAt = PLACES.bike;
        planeAt = PLACES.plane;
        alt = 0;
        stage = 0;
        show('idle');
        root.remove();
      }
    },
  };
}
