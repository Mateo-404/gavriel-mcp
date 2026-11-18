/**
 * La mascota: el bichito pixelado de Claude, en el centro de la barra de arriba de Gavriel. Tiene vida propia (como el
 * lofi de Claude): cada tanto cambia de actividad (café, leer, programar, pensar, meditar, dormir) sin depender de
 * vos, y reacciona a lo que pasa (llamada, evento nuevo, intervención cerrada, música). Las animaciones vienen dentro
 * de los SVG (CSS puro, de clawd-pet, MIT: ver static/mascot/NOTICE.md); acá solo se elige cuál mostrar.
 * Sin barra (o con la ventana angosta) queda abajo a la izquierda. Se apaga desde Opciones.
 */
import { type Activity, type Mood, activityDuration, moodOf, nextActivity } from '../shared/mascot-mood';

/** Un SVG por ánimo (carpeta static/mascot, expuesta a Gavriel en el manifest). */
const FILES: Readonly<Record<Mood, string>> = {
  idle: 'mascot/clawd-idle-living.svg',
  coffee: 'mascot/clawd-coffee.svg',
  reading: 'mascot/clawd-reading.svg',
  coding: 'mascot/clawd-coding.svg',
  thinking: 'mascot/clawd-working-thinking.svg',
  meditating: 'mascot/clawd-meditating.svg',
  sleep: 'mascot/clawd-sleeping.svg',
  happy: 'mascot/clawd-happy.svg',
  music: 'mascot/clawd-music.svg',
  call: 'mascot/clawd-working-oncall.svg',
  ring: 'mascot/clawd-notification.svg',
  alert: 'mascot/clawd-surprised.svg',
};
/** El centro de la barra de arriba (en cuentas y pantallas también existe). */
const TOPBAR = '.layout-topbar';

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
  /** Vuelve a ubicarla si la barra se redibujó. */
  ensureMounted: () => void;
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

export function createMascot(rand: () => number = Math.random): Mascot {
  const root = document.createElement('div');
  root.className = 'gv-mascot';
  root.setAttribute('data-gv-hint', ''); // lo dibuja la extensión: los observadores lo ignoran
  root.setAttribute('role', 'img');
  root.setAttribute('aria-label', 'Mascota');
  root.dataset.mood = 'idle';

  /** Una imagen por ánimo, creada la primera vez que hace falta; solo la actual se muestra (las ocultas no corren). */
  const images = new Map<Mood, HTMLImageElement>();
  const show = (mood: Mood): void => {
    let img = images.get(mood);
    if (!img) {
      img = document.createElement('img');
      img.src = urlOf(FILES[mood]);
      img.alt = '';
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
  let activity: Activity = 'idle';
  let mood: Mood = 'idle';
  let routine: ReturnType<typeof setTimeout> | undefined;
  let cheerTimer: ReturnType<typeof setTimeout> | undefined;
  let alertTimer: ReturnType<typeof setTimeout> | undefined;

  const apply = (): void => {
    const next = moodOf({ ...heard, cheering, alerting }, activity);
    if (next === mood) return;
    mood = next;
    root.dataset.mood = next;
    show(next);
  };

  /** La rutina sigue sola: cambia de actividad cada 45 s a 2 min (con la pestaña oculta no hace nada). */
  const scheduleRoutine = (): void => {
    clearTimeout(routine);
    routine = setTimeout(() => {
      if (enabled && !document.hidden) {
        activity = nextActivity(activity, rand());
        apply();
      }
      if (enabled) scheduleRoutine();
    }, activityDuration(rand()));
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
  root.addEventListener('click', cheer); // un toque es una caricia

  const mount = (): void => {
    const bar = document.querySelector<HTMLElement>(TOPBAR);
    const parent = bar ?? document.body;
    root.classList.toggle('gv-mascot-top', !!bar);
    if (root.parentElement !== parent) parent.append(root);
  };

  return {
    root,
    mood: () => mood,
    cheer,
    ensureMounted() {
      if (enabled && document.body) mount();
    },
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
        if (document.body) mount();
        else document.addEventListener('DOMContentLoaded', () => enabled && mount(), { once: true });
        scheduleRoutine();
      } else {
        clearTimeout(routine);
        for (const t of [cheerTimer, alertTimer]) clearTimeout(t);
        cheering = alerting = false;
        heard = { ringing: false, calling: false, music: false };
        activity = 'idle';
        mood = 'idle';
        root.dataset.mood = 'idle';
        show('idle');
        root.remove();
      }
    },
  };
}
