/**
 * «Vigía»: un búho en pixel art, original, que acompaña en una esquina de Gavriel. Reacciona a lo que pasa (llamada
 * entrante o en curso, música, evento nuevo, intervención cerrada), hace gestos tranquilos de vez en cuando y se duerme
 * si no tocás nada. Todo el movimiento es CSS (ver shortcuts.css, bloque «Vigía»); acá solo se decide el ánimo.
 * Se puede arrastrar (la posición se guarda) y se apaga desde Opciones.
 */
import { type Mood, type Quirk, PET_QUIPS, QUIPS, SLEEP_AFTER_MS, WAKE_QUIP, moodOf, nextQuirkDelay, pickQuirk } from '../shared/mascot-mood';

const SVG_NS = 'http://www.w3.org/2000/svg';
const POS_KEY = 'mascotPos';
const SIZE = 80;

/** Cuerpo (14×14): o contorno, b plumas, l panza. */
const BODY = [
  '.oo........oo.',
  '.obo......obo.',
  '.obboooooobbo.',
  'oobbbbbbbbbboo',
  'obbbbbbbbbbbbo',
  'obbbbbbbbbbbbo',
  'obbbbbbbbbbbbo',
  'obbbllllllbbbo',
  'obbllllllllbbo',
  'obbllllllllbbo',
  '.obbllllllbbo.',
  '..obbbbbbbbo..',
  '...oooooooo...',
];
const COLORS: Record<string, string> = { o: '#10231a', b: '#7fd6a0', l: '#d6f5e0' };

/** Convierte un mapa de caracteres en rectángulos (une los tramos horizontales iguales). */
function pixels(rows: readonly string[], colors: Record<string, string>, y0 = 0): string {
  let out = '';
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length; ) {
      const ch = row[x]!;
      let end = x + 1;
      while (end < row.length && row[end] === ch) end++;
      const fill = colors[ch];
      if (fill) out += `<rect x="${x}" y="${y + y0}" width="${end - x}" height="1" fill="${fill}"/>`;
      x = end;
    }
  });
  return out;
}
const rect = (x: number, y: number, w: number, h: number, fill: string): string => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}"/>`;
const OUT = '#10231a';

/** Dibujo: constantes de este archivo (no hay datos externos). */
const ART = `
<g class="m-body">
  ${pixels(BODY, COLORS)}
  <g class="m-wing m-wing-l">${rect(1, 7, 2, 4, '#5cbf86')}</g>
  <g class="m-wing m-wing-r">${rect(11, 7, 2, 4, '#5cbf86')}</g>
  <g class="m-eyes m-eyes-open">${rect(2, 4, 4, 3, '#fff')}${rect(8, 4, 4, 3, '#fff')}<g class="m-pupils">${rect(3, 5, 2, 2, OUT)}${rect(9, 5, 2, 2, OUT)}</g></g>
  <g class="m-eyes m-eyes-blink">${rect(2, 6, 4, 1, OUT)}${rect(8, 6, 4, 1, OUT)}</g>
  <g class="m-eyes m-eyes-happy">${rect(2, 6, 1, 1, OUT)}${rect(3, 5, 2, 1, OUT)}${rect(5, 6, 1, 1, OUT)}${rect(8, 6, 1, 1, OUT)}${rect(9, 5, 2, 1, OUT)}${rect(11, 6, 1, 1, OUT)}</g>
  <g class="m-eyes m-eyes-wide">${rect(2, 3, 4, 4, '#fff')}${rect(8, 3, 4, 4, '#fff')}${rect(3, 4, 2, 2, OUT)}${rect(9, 4, 2, 2, OUT)}</g>
  ${rect(6, 6, 2, 2, '#f5b83d')}
  <g class="m-phones">${rect(3, 1, 8, 1, '#e8eef0')}${rect(2, 2, 1, 2, '#e8eef0')}${rect(11, 2, 1, 2, '#e8eef0')}${rect(0, 4, 2, 3, '#ef5350')}${rect(12, 4, 2, 3, '#ef5350')}</g>
  <g class="m-mic">${rect(1, 7, 1, 2, '#e8eef0')}${rect(1, 8, 3, 1, '#e8eef0')}${rect(3, 8, 1, 1, '#ef5350')}</g>
</g>
<g class="m-feet">${rect(3, 13, 2, 1, '#f5b83d')}${rect(9, 13, 2, 1, '#f5b83d')}</g>
<g class="m-deco m-zzz">${rect(11, -1, 3, 1, '#9db8a8')}${rect(12, 0, 1, 1, '#9db8a8')}${rect(11, 1, 3, 1, '#9db8a8')}<g class="m-z2">${rect(14, -4, 3, 1, '#9db8a8')}${rect(15, -3, 1, 1, '#9db8a8')}${rect(14, -2, 3, 1, '#9db8a8')}</g></g>
<g class="m-deco m-bang">${rect(6, -5, 2, 3, '#ff5a4d')}${rect(6, -1, 2, 1, '#ff5a4d')}</g>
<g class="m-deco m-note m-note1">${rect(15, 3, 1, 4, '#fff')}${rect(14, 6, 2, 2, '#fff')}${rect(16, 3, 2, 1, '#fff')}</g>
<g class="m-deco m-note m-note2">${rect(-3, 5, 1, 4, '#fff')}${rect(-4, 8, 2, 2, '#fff')}${rect(-2, 5, 2, 1, '#fff')}</g>
<g class="m-deco m-spark"><g class="m-s1">${rect(-2, 1, 1, 3, '#ffd34d')}${rect(-3, 2, 3, 1, '#ffd34d')}</g><g class="m-s2">${rect(15, -1, 1, 3, '#ffd34d')}${rect(14, 0, 3, 1, '#ffd34d')}</g></g>
<g class="m-deco m-wave">${rect(-3, 3, 1, 5, '#ff5a4d')}${rect(-5, 4, 1, 3, '#ff5a4d')}${rect(15, 3, 1, 5, '#ff5a4d')}${rect(17, 4, 1, 3, '#ff5a4d')}</g>
`;

export interface MascotSense {
  ringing: boolean;
  calling: boolean;
  music: boolean;
}

export interface Mascot {
  setEnabled: (on: boolean) => void;
  /** Lo que está pasando ahora (se llama en cada pasada del observador: solo reacciona si cambió). */
  sense: (now: MascotSense) => void;
  /** Celebra (intervención cerrada, caricia). */
  cheer: () => void;
  /** Entró un evento nuevo. */
  alert: () => void;
  /** Para pruebas. */
  root: HTMLElement;
  mood: () => Mood;
}

export function createMascot(rand: () => number = Math.random): Mascot {
  const root = document.createElement('div');
  root.className = 'gv-mascot';
  root.setAttribute('data-gv-hint', ''); // lo dibuja la extensión: los observadores lo ignoran
  root.setAttribute('role', 'img');
  root.setAttribute('aria-label', 'Vigía, la mascota');
  root.dataset.mood = 'idle';

  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '-6 -6 26 21');
  svg.setAttribute('width', String(SIZE));
  svg.setAttribute('height', String(Math.round((SIZE * 21) / 26)));
  svg.setAttribute('shape-rendering', 'crispEdges');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = ART;
  const bubble = document.createElement('div');
  bubble.className = 'gv-mascot-bubble';
  root.append(bubble, svg);

  let enabled = false;
  let heard: MascotSense = { ringing: false, calling: false, music: false };
  let cheering = false;
  let alerting = false;
  let sleepy = false;
  let lastActive = Date.now();
  let nextQuirkAt = Date.now() + nextQuirkDelay(rand());
  let mood: Mood = 'idle';
  let ticker: ReturnType<typeof setInterval> | undefined;
  let cheerTimer: ReturnType<typeof setTimeout> | undefined;
  let alertTimer: ReturnType<typeof setTimeout> | undefined;
  let sayTimer: ReturnType<typeof setTimeout> | undefined;
  let quirkTimer: ReturnType<typeof setTimeout> | undefined;

  const say = (text: string, ms = 2600): void => {
    if (!text) return;
    bubble.textContent = text;
    bubble.classList.add('gv-say');
    clearTimeout(sayTimer);
    sayTimer = setTimeout(() => bubble.classList.remove('gv-say'), ms);
  };

  const apply = (): void => {
    const next = moodOf({ ...heard, cheering, alerting, sleepy });
    if (next === mood) return;
    mood = next;
    root.dataset.mood = next;
    delete root.dataset.act;
    const quips = QUIPS[next];
    if (quips.length > 0 && next !== 'sleep') say(quips[Math.floor(rand() * quips.length)]!);
  };

  const touch = (): void => {
    lastActive = Date.now();
    if (sleepy) {
      sleepy = false;
      apply();
      say(WAKE_QUIP);
    }
  };

  const quirk = (): void => {
    if (mood !== 'idle') return;
    const act: Quirk = pickQuirk(rand());
    root.dataset.act = act;
    clearTimeout(quirkTimer);
    quirkTimer = setTimeout(() => delete root.dataset.act, 1500);
  };

  const tick = (): void => {
    if (document.hidden) return;
    const now = Date.now();
    if (!sleepy && now - lastActive > SLEEP_AFTER_MS) {
      sleepy = true;
      apply();
    }
    if (now >= nextQuirkAt) {
      nextQuirkAt = now + nextQuirkDelay(rand());
      quirk();
    }
  };

  const cheer = (): void => {
    cheering = true;
    clearTimeout(cheerTimer);
    cheerTimer = setTimeout(() => {
      cheering = false;
      apply();
    }, 3000);
    apply();
  };

  // ---------- Posición: abajo a la izquierda; se puede arrastrar y se recuerda ----------
  const clamp = (x: number, y: number): { x: number; y: number } => ({
    x: Math.min(Math.max(0, x), Math.max(0, window.innerWidth - root.offsetWidth)),
    y: Math.min(Math.max(0, y), Math.max(0, window.innerHeight - root.offsetHeight)),
  });
  const place = (x: number, y: number): void => {
    const p = clamp(x, y);
    root.style.left = `${p.x}px`;
    root.style.top = `${p.y}px`;
    root.style.bottom = 'auto';
  };
  let drag: { dx: number; dy: number; sx: number; sy: number; moved: boolean } | null = null;
  svg.addEventListener('pointerdown', (event) => {
    const rectNow = root.getBoundingClientRect();
    drag = { dx: event.clientX - rectNow.left, dy: event.clientY - rectNow.top, sx: event.clientX, sy: event.clientY, moved: false };
    svg.setPointerCapture?.(event.pointerId);
  });
  svg.addEventListener('pointermove', (event) => {
    if (!drag) return;
    if (!drag.moved && Math.hypot(event.clientX - drag.sx, event.clientY - drag.sy) < 5) return;
    drag.moved = true;
    place(event.clientX - drag.dx, event.clientY - drag.dy);
  });
  svg.addEventListener('pointerup', () => {
    const d = drag;
    drag = null;
    if (!d) return;
    if (d.moved) {
      try {
        void chrome.storage.local.set({ [POS_KEY]: { x: root.offsetLeft, y: root.offsetTop } });
      } catch {
        /* contexto invalidado */
      }
      return;
    }
    cheer(); // un toque es una caricia
    say(PET_QUIPS[Math.floor(rand() * PET_QUIPS.length)]!);
  });
  window.addEventListener('resize', () => {
    if (root.style.top) place(root.offsetLeft, root.offsetTop);
  });
  const loadPosition = (): void => {
    try {
      void chrome.storage.local.get(POS_KEY).then((saved: Record<string, unknown>) => {
        const p = saved?.[POS_KEY] as { x?: unknown; y?: unknown } | undefined;
        if (p && typeof p.x === 'number' && typeof p.y === 'number') place(p.x, p.y);
      });
    } catch {
      /* sin almacenamiento: queda en la esquina */
    }
  };

  const activity = ['pointermove', 'pointerdown', 'keydown', 'wheel'] as const;

  return {
    root,
    mood: () => mood,
    cheer,
    alert() {
      if (!enabled) return;
      alerting = true;
      clearTimeout(alertTimer);
      alertTimer = setTimeout(() => {
        alerting = false;
        apply();
      }, 5000);
      apply();
    },
    sense(now) {
      if (!enabled) return;
      if (now.ringing === heard.ringing && now.calling === heard.calling && now.music === heard.music) return;
      heard = { ...now };
      apply();
    },
    setEnabled(on) {
      if (on === enabled) return;
      enabled = on;
      if (on) {
        lastActive = Date.now();
        sleepy = false;
        if (document.body) document.body.append(root);
        else document.addEventListener('DOMContentLoaded', () => enabled && document.body.append(root), { once: true });
        loadPosition();
        for (const type of activity) document.addEventListener(type, touch, { capture: true, passive: true });
        ticker = setInterval(tick, 5000);
        say('¡Hola! Soy Vigía');
      } else {
        clearInterval(ticker);
        for (const type of activity) document.removeEventListener(type, touch, true);
        for (const t of [cheerTimer, alertTimer, sayTimer, quirkTimer]) clearTimeout(t);
        cheering = alerting = sleepy = false;
        heard = { ringing: false, calling: false, music: false };
        mood = 'idle';
        root.dataset.mood = 'idle';
        root.remove();
      }
    },
  };
}
