/**
 * La mascota: un bichito de Claude en pixel art que acompaña en una esquina de Gavriel. Reacciona a lo que pasa (llamada
 * entrante o en curso, música, evento nuevo, intervención cerrada) y se duerme si no tocás nada. Las animaciones vienen
 * dentro de los SVG (CSS puro, de clawd-pet, MIT: ver static/mascot/NOTICE.md); acá solo se elige cuál mostrar.
 * Se puede arrastrar (la posición se guarda) y se apaga desde Opciones.
 */
import { type Mood, SLEEP_AFTER_MS, moodOf } from '../shared/mascot-mood';

/** Un SVG por ánimo (carpeta static/mascot, expuesta a Gavriel en el manifest). */
const FILES: Readonly<Record<Mood, string>> = {
  idle: 'mascot/clawd-idle-living.svg',
  sleep: 'mascot/clawd-sleeping.svg',
  happy: 'mascot/clawd-happy.svg',
  music: 'mascot/clawd-music.svg',
  call: 'mascot/clawd-working-oncall.svg',
  ring: 'mascot/clawd-notification.svg',
  alert: 'mascot/clawd-surprised.svg',
};
const POS_KEY = 'mascotPos';
const SIZE = 96;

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

const urlOf = (path: string): string => {
  try {
    return chrome.runtime.getURL(path);
  } catch {
    return path; // sin extensión (pruebas)
  }
};

export function createMascot(): Mascot {
  const root = document.createElement('div');
  root.className = 'gv-mascot';
  root.setAttribute('data-gv-hint', ''); // lo dibuja la extensión: los observadores lo ignoran
  root.setAttribute('role', 'img');
  root.setAttribute('aria-label', 'Mascota');
  root.dataset.mood = 'idle';

  /** Una imagen por ánimo, creada la primera vez que hace falta; solo la del ánimo actual se muestra (las ocultas no corren). */
  const images = new Map<Mood, HTMLImageElement>();
  const show = (mood: Mood): void => {
    let img = images.get(mood);
    if (!img) {
      img = document.createElement('img');
      img.src = urlOf(FILES[mood]);
      img.alt = '';
      img.width = img.height = SIZE;
      img.draggable = false;
      images.set(mood, img);
      root.append(img);
    }
    for (const [m, other] of images) other.hidden = m !== mood;
  };
  show('idle');

  let enabled = false;
  let heard: MascotSense = { ringing: false, calling: false, music: false };
  let cheering = false;
  let alerting = false;
  let sleepy = false;
  let lastActive = Date.now();
  let mood: Mood = 'idle';
  let ticker: ReturnType<typeof setInterval> | undefined;
  let cheerTimer: ReturnType<typeof setTimeout> | undefined;
  let alertTimer: ReturnType<typeof setTimeout> | undefined;

  const apply = (): void => {
    const next = moodOf({ ...heard, cheering, alerting, sleepy });
    if (next === mood) return;
    mood = next;
    root.dataset.mood = next;
    show(next);
  };

  const touch = (): void => {
    lastActive = Date.now();
    if (sleepy) {
      sleepy = false;
      apply();
    }
  };

  const tick = (): void => {
    if (document.hidden || sleepy) return;
    if (Date.now() - lastActive > SLEEP_AFTER_MS) {
      sleepy = true;
      apply();
    }
  };

  const cheer = (): void => {
    cheering = true;
    clearTimeout(cheerTimer);
    cheerTimer = setTimeout(() => {
      cheering = false;
      apply();
    }, 3500);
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
  root.addEventListener('pointerdown', (event) => {
    const box = root.getBoundingClientRect();
    drag = { dx: event.clientX - box.left, dy: event.clientY - box.top, sx: event.clientX, sy: event.clientY, moved: false };
    root.setPointerCapture?.(event.pointerId);
  });
  root.addEventListener('pointermove', (event) => {
    if (!drag) return;
    if (!drag.moved && Math.hypot(event.clientX - drag.sx, event.clientY - drag.sy) < 5) return;
    drag.moved = true;
    place(event.clientX - drag.dx, event.clientY - drag.dy);
  });
  root.addEventListener('pointerup', () => {
    const d = drag;
    drag = null;
    if (!d) return;
    if (!d.moved) return cheer(); // un toque es una caricia
    try {
      void chrome.storage.local.set({ [POS_KEY]: { x: root.offsetLeft, y: root.offsetTop } });
    } catch {
      /* contexto invalidado */
    }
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
      } else {
        clearInterval(ticker);
        for (const type of activity) document.removeEventListener(type, touch, true);
        for (const t of [cheerTimer, alertTimer]) clearTimeout(t);
        cheering = alerting = sleepy = false;
        heard = { ringing: false, calling: false, music: false };
        mood = 'idle';
        root.dataset.mood = 'idle';
        show('idle');
        root.remove();
      }
    },
  };
}
