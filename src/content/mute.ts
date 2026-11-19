/**
 * Silenciador. Corre en el mundo de la página (world: MAIN) porque tiene que
 * interceptar `HTMLMediaElement`, que es el de la página y no el del content script.
 *
 * Silencia, en cualquier pantalla de Gavriel, los sonidos de /sounds/<nombre>.mp3 que
 * el usuario eligió en el popup. No toca nada más: llamadas, grabaciones u otro
 * audio quedan intactos.
 *
 * Gavriel reproduce estos sonidos con `new Audio(url).play()`, un elemento que
 * nunca entra al DOM, por eso se intercepta play() y los setters de muted/volume
 * (solo actúan sobre archivos de /sounds/ elegidos por el usuario).
 *
 * También reemplaza: si el usuario cargó un archivo propio para un sonido (Opciones › Sonidos), al reproducirlo se
 * cambia la fuente del mismo elemento por ese archivo (ver shared/sound-files.ts).
 *
 * Comunicación con bridge.ts (mundo aislado), por atributos de <html> y eventos.
 */
import { DEFAULT_SOUNDS, MUTE_ATTR, MUTED_SOUNDS_ATTR, SOUND_SEEN_EVENT } from '../shared/constants';
import { isDebugNoise } from '../shared/console-filter';
import { installGavrielApi } from './gavriel-api';
import { getAuthHeader, installNetTap } from './net-tap';
import { installMicTracker } from './mic';
import { installPushGuard } from './push-guard';
import { installRtcFix } from './rtc-fix';
import { installSipBridge } from './sip-bridge';
import { soundNameFromUrl } from '../shared/sounds';
import { SOUND_REPLACE_EVENT, SOUND_REPLACE_REQUEST, dataUrlToBlob, parseReplacements } from '../shared/sound-files';

declare global {
  interface Window {
    __gavrielMute?: boolean;
  }
  interface HTMLMediaElement {
    __gvTracked?: boolean;
  }
}

type MediaProp = 'muted' | 'volume';
interface Wanted {
  muted: boolean;
  volume: number;
}

function main(): void {
  const root = document.documentElement;

  // Lectura pasiva de las respuestas que la página ya recibe (llamadas y cuenta): ver net-tap.ts
  installNetTap();
  // Colgar / atender / rechazar llamando a las funciones del softphone (ver sip-bridge.ts)
  installSipBridge();
  // Recuerda el micrófono de la llamada para poder silenciarlo (ver mic.ts)
  installMicTracker();
  installPushGuard(root);
  // Audio de las llamadas entrantes con la central: limpia la oferta SDP (ver rtc-fix.ts)
  installRtcFix();
  // Lecturas propias para el índice de cuentas, con la sesión de la página (ver gavriel-api.ts)
  installGavrielApi(getAuthHeader);

  // Modo ahorro: se descartan los mensajes de depuración con emoji de Gavriel (ver console-filter.ts)
  for (const method of ['log', 'info', 'debug'] as const) {
    const original = console[method].bind(console);
    console[method] = (...args: unknown[]): void => {
      if (root.hasAttribute('data-gv-lite') && isDebugNoise(args)) return;
      original(...args);
    };
  }

  const enabled = (): boolean => root.getAttribute(MUTE_ATTR) !== '0';
  const mutedSounds = (): Set<string> => {
    try {
      const value: unknown = JSON.parse(root.getAttribute(MUTED_SOUNDS_ATTR) ?? 'null');
      if (Array.isArray(value)) return new Set(value.map((s) => String(s).toLowerCase()));
    } catch {
      // atributo ausente o inválido: valores por defecto
    }
    return new Set(DEFAULT_SOUNDS);
  };

  const soundName = (el: HTMLMediaElement): string | null => soundNameFromUrl(el.currentSrc || el.src || '');
  const shouldMute = (el: HTMLMediaElement): boolean => {
    if (!enabled()) return false;
    const name = soundName(el);
    return name !== null && mutedSounds().has(name);
  };

  const proto = HTMLMediaElement.prototype;
  const descriptor = {
    muted: Object.getOwnPropertyDescriptor(proto, 'muted')!,
    volume: Object.getOwnPropertyDescriptor(proto, 'volume')!,
  } satisfies Record<MediaProp, PropertyDescriptor>;
  const rawSet = (el: HTMLMediaElement, prop: MediaProp, value: boolean | number): void => {
    descriptor[prop].set!.call(el, value);
  };

  /** Lo que la página pidió para cada elemento que silenciamos (se restaura al dejar de silenciar). */
  const wanted = new WeakMap<HTMLMediaElement, Wanted>();
  /** Elementos ya vistos, para reevaluarlos cuando cambia la configuración. */
  const seen = new Set<WeakRef<HTMLMediaElement>>();
  const reported = new Set<string>();

  const apply = (el: HTMLMediaElement): void => {
    try {
      if (shouldMute(el)) {
        if (!wanted.has(el)) wanted.set(el, { muted: el.muted, volume: el.volume });
        rawSet(el, 'muted', true);
        rawSet(el, 'volume', 0);
        return;
      }
      const original = wanted.get(el);
      if (original) {
        wanted.delete(el);
        rawSet(el, 'muted', original.muted);
        rawSet(el, 'volume', original.volume);
      }
    } catch {
      // un elemento en mal estado no debe romper la página
    }
  };

  const track = (el: HTMLMediaElement): void => {
    if (el.__gvTracked) return;
    el.__gvTracked = true;
    if (seen.size > 100) {
      // la alarma crea un Audio nuevo en cada repetición: se podan los ya liberados
      for (const ref of seen) if (!ref.deref()) seen.delete(ref);
    }
    seen.add(new WeakRef(el));
    el.addEventListener('loadstart', () => apply(el));
  };

  const report = (name: string): void => {
    if (reported.has(name)) return;
    reported.add(name);
    document.dispatchEvent(new CustomEvent<string>(SOUND_SEEN_EVENT, { detail: name }));
  };

  // Que la página no pueda volver a subir el volumen de un sonido silenciado
  for (const prop of ['muted', 'volume'] as const) {
    Object.defineProperty(proto, prop, {
      ...descriptor[prop],
      set(this: HTMLMediaElement, value: boolean | number) {
        let next = value;
        if (shouldMute(this)) {
          const current = wanted.get(this) ?? { muted: this.muted, volume: this.volume };
          if (prop === 'muted') current.muted = Boolean(value);
          else current.volume = Number(value);
          wanted.set(this, current);
          next = prop === 'muted' ? true : 0;
        }
        descriptor[prop].set!.call(this, next);
      },
    });
  }

  // Sonidos de reemplazo que cargó el usuario (ver shared/sound-files.ts): nombre → blob: URL de su archivo
  const replacements = new Map<string, string>();
  document.addEventListener(SOUND_REPLACE_EVENT, (event) => {
    const next = parseReplacements((event as CustomEvent<unknown>).detail);
    for (const url of replacements.values()) URL.revokeObjectURL(url);
    replacements.clear();
    for (const [name, data] of next) {
      try {
        replacements.set(name, URL.createObjectURL(dataUrlToBlob(data)));
      } catch {
        /* archivo ilegible: queda el original */
      }
    }
  });
  document.dispatchEvent(new CustomEvent(SOUND_REPLACE_REQUEST)); // por si el puente arrancó antes

  // new Audio(url).play() y <audio> dinámicos: solo sonidos de /sounds/
  const originalPlay = proto.play;
  proto.play = function (this: HTMLMediaElement) {
    const name = soundName(this);
    if (name) {
      report(name);
      // Con reemplazo suena el archivo del usuario (aunque el original esté silenciado): se cambia la fuente antes de
      // reproducir; el elemento es el mismo, así que Gavriel lo sigue manejando igual (repetir, pausar, volumen)
      const swap = replacements.get(name);
      if (swap) this.src = swap;
      track(this);
      apply(this);
    }
    return originalPlay.call(this);
  };

  const recheckAll = (): void => {
    for (const ref of seen) {
      const el = ref.deref();
      if (el) apply(el);
      else seen.delete(ref);
    }
    document.querySelectorAll<HTMLMediaElement>('audio, video').forEach((el) => {
      if (soundName(el) || wanted.has(el)) {
        track(el);
        apply(el);
      }
    });
  };

  // Cambios desde el popup (interruptor general o lista de sonidos)
  new MutationObserver(recheckAll).observe(root, {
    attributes: true,
    attributeFilter: [MUTE_ATTR, MUTED_SOUNDS_ATTR],
  });
}

if (!window.__gavrielMute) {
  window.__gavrielMute = true;
  main();
}
