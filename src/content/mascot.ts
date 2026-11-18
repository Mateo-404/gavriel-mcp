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
  nextSpot,
  reactionOf,
  walkMs,
} from '../shared/mascot-mood';

import { POSES, VIEWBOX, renderFrame } from '../shared/clawd-sprite';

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

  // ---------- Escenario: el hueco entre el título y los botones de la barra ----------
  let stage = 0; // ancho útil para caminar (px)
  let pos = 0.5; // dónde está (0 a 1)
  const px = (at: number): number => Math.round(at * Math.max(0, stage - ACTOR));
  const place = (at: number, ms = 0): void => {
    actor.style.transition = ms > 0 ? `transform ${ms}ms linear` : 'none';
    actor.style.transform = `translateX(${px(at)}px)`;
  };
  /** Dónde está de verdad ahora (a mitad de una caminata el transform va por el medio). */
  const currentPos = (): number => {
    try {
      const x = new DOMMatrixReadOnly(getComputedStyle(actor).transform).m41;
      const span = Math.max(1, stage - ACTOR);
      return Number.isFinite(x) ? Math.min(1, Math.max(0, x / span)) : pos;
    } catch {
      return pos;
    }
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

  /** Camina (o corre) hasta `to` y después sigue con `then`. */
  const walkTo = (to: number, run: boolean, then: () => void): void => {
    const from = currentPos();
    const distance = px(to) - px(from);
    if (Math.abs(distance) < 4) {
      pos = to;
      return then();
    }
    actor.classList.toggle('gv-left', distance < 0);
    actor.classList.toggle('gv-run', run);
    place(from); // fija el punto de partida (por si venía caminando)
    if (fast !== run) {
      fast = run;
      if (pose === 'walk') runClock(); // ya caminaba: cambia el paso
    }
    show('walk');
    const ms = walkMs(distance, run);
    void actor.offsetWidth; // aplica la partida antes de animar
    place(to, ms);
    pos = to;
    later(ms, () => {
      actor.classList.remove('gv-run');
      then();
    });
  };

  /** Rutina propia: pasear o ir a otro lugar a hacer algo, y repetir. */
  const routine = (): void => {
    if (reaction) return;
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
    if (!next) {
      show('idle');
      later(1_500, routine); // un respiro y vuelve a lo suyo
      return;
    }
    const hold = (): void => (next === 'music' ? groove(false) : show(next));
    const spot = REACTION_SPOT[next];
    if (spot === undefined) {
      place(currentPos()); // se queda donde está
      hold();
    } else walkTo(spot, RUNS_TO.has(next), hold);
  };

  // Al pasarle el mouse saluda (si está en su rutina); un clic es una caricia
  actor.addEventListener('pointerenter', () => {
    if (reaction || pose === 'walk' || waving) return;
    waving = true;
    const back = pose;
    show('wave');
    setTimeout(() => {
      waving = false;
      if (pose === 'wave') show(back);
    }, 2_200);
  });
  actor.addEventListener('click', () => {
    if (reaction || pose === 'walk') return;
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
        show('idle');
        root.remove();
      }
    },
  };
}
