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
import { alarmGate } from '../shared/alarm-gate';
import { isRecord } from '../shared/schema';
import { fault } from '../shared/fault';
import { ATTR } from '../shared/html-attrs';
import { DEFAULT_SOUNDS, MUTE_ATTR, MUTED_SOUNDS_ATTR, SOUND_SEEN_EVENT, SOUND_VOLUMES_ATTR } from '../shared/constants';
import { isDebugNoise } from '../shared/console-filter';
import { installGavrielApi } from './gavriel-api';
import { installGavrielActions } from './gavriel-actions';
import { installRoundDial } from './round-dial';
import { installAccountSummary } from './account-summary';
import { getAuthHeader, installNetTap } from './net-tap';
import { installMicTracker } from './mic';
import { installPushGuard } from './push-guard';
import { installRtcFix } from './rtc-fix';
import { installVoiceMeter } from './voice-meter';
import { installSipBridge } from './sip-bridge';
import { soundNameFromUrl } from '../shared/sounds';
import { finishSilently, installAudioSource } from './audio-source';
import { SOUND_REPLACE_EVENT, SOUND_REPLACE_REQUEST, dataUrlToBlob, parseReplacements } from '../shared/sound-files';

declare global {
  interface Window {
    __gavrielMute?: boolean;
  }
  interface HTMLMediaElement {
    __gvTracked?: boolean;
    /** Nombre del sonido de Gavriel, fijado al reproducirlo. */
    __gvSound?: string;
    /** Suena el archivo de reemplazo del usuario. */
    __gvReplaced?: boolean;
  }
}

type MediaProp = 'muted' | 'volume';
interface Wanted {
  muted: boolean;
  volume: number;
}

function main(): void {
  // <html> se lee en vivo: en el WebView de Android este script corre antes de que exista (documentElement null) y el
  // softphone se caía al escribir en la consola («error al cargar perfiles»)
  const html = (): HTMLElement | null => document.documentElement;
  const root = {
    hasAttribute: (name: string): boolean => html()?.hasAttribute(name) ?? false,
    getAttribute: (name: string): string | null => html()?.getAttribute(name) ?? null,
  };

  // Lectura pasiva de las respuestas que la página ya recibe (llamadas y cuenta): ver net-tap.ts
  installNetTap();
  // Colgar / atender / rechazar llamando a las funciones del softphone (ver sip-bridge.ts)
  installSipBridge();
  // Recuerda el micrófono de la llamada para poder silenciarlo (ver mic.ts)
  installMicTracker();
  installPushGuard(root);
  // Audio de las llamadas entrantes con la central: limpia la oferta SDP (ver rtc-fix.ts)
  installRtcFix();
  // Mide el audio de la llamada de la ronda para el avance automático (solo etiquetas y tiempos; ver voice-meter.ts)
  installVoiceMeter();
  // Lecturas propias para el índice de cuentas, con la sesión de la página (ver gavriel-api.ts)
  installGavrielApi(getAuthHeader);
  // Cierre rápido de cuentas seleccionadas: cuatro operaciones fijas, y solo con el ajuste prendido (ver gavriel-actions.ts)
  installGavrielActions(getAuthHeader);
  // Llamada de la ronda desde cualquier pantalla: registro + softphone, como el botón del contacto (ver round-dial.ts)
  installRoundDial({ getAuth: getAuthHeader });
  // Resumen de la cuenta para la página «Cuenta» del celular: solo lee el caché de la página (ver account-summary.ts)
  installAccountSummary();

  // Modo ahorro: se descartan los mensajes de depuración con emoji de Gavriel (ver console-filter.ts)
  for (const method of ['log', 'info', 'debug'] as const) {
    const original = console[method].bind(console);
    console[method] = (...args: unknown[]): void => {
      if (root.hasAttribute(ATTR.lite) && isDebugNoise(args)) return;
      original(...args);
    };
  }

  const enabled = (): boolean => root.getAttribute(MUTE_ATTR) !== '0';
  /** Sonidos silenciados: se leen del atributo solo cuando cambia (antes, un JSON.parse en cada play/volumen). */
  let muted = new Set<string>(DEFAULT_SOUNDS);
  const readMuted = (): void => {
    try {
      const value: unknown = JSON.parse(root.getAttribute(MUTED_SOUNDS_ATTR) ?? 'null');
      muted = Array.isArray(value) ? new Set(value.map((s) => String(s).toLowerCase())) : new Set(DEFAULT_SOUNDS);
    } catch {
      muted = new Set(DEFAULT_SOUNDS); // atributo inválido: valores por defecto
    }
  };
  readMuted();
  const mutedSounds = (): Set<string> => muted;

  /** Volumen de cada sonido (0 a 1); el que no figura va al 100 %. */
  let volumes = new Map<string, number>();
  const readVolumes = (): void => {
    volumes = new Map();
    try {
      const value: unknown = JSON.parse(root.getAttribute(SOUND_VOLUMES_ATTR) ?? '{}');
      if (isRecord(value)) {
        for (const [name, v] of Object.entries(value)) {
          if (typeof v === 'number' && Number.isFinite(v)) volumes.set(name.toLowerCase(), Math.min(1, Math.max(0, v / 100)));
        }
      }
    } catch {
      /* atributo ausente o inválido: todo al 100 % */
    }
  };
  readVolumes();

  /** Nombre del sonido; queda fijado al reproducirlo (con reemplazo la fuente pasa a ser un blob: y ya no lo dice). */
  const soundName = (el: HTMLMediaElement): string | null => el.__gvSound ?? soundNameFromUrl(el.currentSrc || el.src || '');
  const shouldMute = (el: HTMLMediaElement): boolean => {
    if (!enabled() || el.__gvReplaced) return false; // con reemplazo suena el archivo del usuario
    const name = soundName(el);
    return name !== null && mutedSounds().has(name);
  };
  const gain = (el: HTMLMediaElement): number => {
    const name = soundName(el);
    return name === null ? 1 : (volumes.get(name) ?? 1);
  };

  const proto = HTMLMediaElement.prototype;
  const descriptor = {
    muted: Object.getOwnPropertyDescriptor(proto, 'muted')!,
    volume: Object.getOwnPropertyDescriptor(proto, 'volume')!,
  } satisfies Record<MediaProp, PropertyDescriptor>;
  const rawSet = (el: HTMLMediaElement, prop: MediaProp, value: boolean | number): void => {
    descriptor[prop].set!.call(el, value);
  };

  /**
   * Lo que la página pidió (silencio y volumen) para cada sonido: lo real es eso por el volumen elegido para ese sonido,
   * o silencio si está silenciado. Se guarda para poder recalcular cuando cambian los ajustes.
   */
  const wanted = new WeakMap<HTMLMediaElement, Wanted>();
  /** Elementos ya vistos, para reevaluarlos cuando cambia la configuración. */
  const seen = new Set<WeakRef<HTMLMediaElement>>();
  const reported = new Set<string>();

  const apply = (el: HTMLMediaElement): void => {
    try {
      const asked = wanted.get(el) ?? { muted: el.muted, volume: el.volume };
      wanted.set(el, asked);
      if (shouldMute(el)) {
        rawSet(el, 'muted', true);
        rawSet(el, 'volume', 0);
        return;
      }
      rawSet(el, 'muted', asked.muted);
      rawSet(el, 'volume', Math.min(1, Math.max(0, asked.volume * gain(el))));
    } catch (error) {
      fault('mute', error); // un elemento en mal estado no debe romper la página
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

  // Lo que Gavriel le pida a un sonido (subir el volumen, sacar el silencio) se anota y se aplica con nuestros ajustes:
  // no puede volver a subir uno silenciado ni pasar por encima del volumen elegido. El resto del audio no se toca.
  for (const prop of ['muted', 'volume'] as const) {
    Object.defineProperty(proto, prop, {
      ...descriptor[prop],
      set(this: HTMLMediaElement, value: boolean | number) {
        if (soundName(this) === null) {
          descriptor[prop].set!.call(this, value);
          return;
        }
        const asked = wanted.get(this) ?? { muted: this.muted, volume: this.volume };
        if (prop === 'muted') asked.muted = Boolean(value);
        else asked.volume = Number(value);
        wanted.set(this, asked);
        apply(this);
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

  /**
   * Fuente de silencio para los sonidos silenciados (ver shared/silent-wav.ts): sin pedido a la red ni error de carga, así
   * Gavriel no llena la consola con «Error cargando el archivo de sonido» en cada repetición de la alarma.
   */
  const silenced = (name: string): boolean => enabled() && !replacements.has(name) && muted.has(name);
  const { silent } = installAudioSource({ silenced, replacement: (name) => replacements.get(name) });

  // new Audio(url).play() y <audio> dinámicos: solo sonidos de /sounds/
  const originalPlay = proto.play;
  proto.play = function (this: HTMLMediaElement) {
    const name = soundName(this);
    if (name) {
      report(name);
      // Con reemplazo suena el archivo del usuario (aunque el original esté silenciado): se cambia la fuente antes de
      // reproducir; el elemento es el mismo, así que Gavriel lo sigue manejando igual (repetir, pausar, volumen)
      this.__gvSound = name;
      const swap = replacements.get(name);
      this.__gvReplaced = !!swap;
      if (swap && this.src !== swap) this.src = swap;
      else if (!swap && silenced(name) && this.src !== silent()) this.src = silent(); // <audio> o fuente puesta después
      track(this);
      apply(this);
      // Silenciado: ni siquiera pasa por el reproductor de Chrome (en una pestaña de fondo lo pausaba «para ahorrar
      // energía» y Gavriel dejaba «Error reproduciendo sonido: AbortError» en la consola). Se contesta como un sonido
      // que sonó y terminó: la promesa se resuelve y llegan `play` y `ended`, que es lo que Gavriel espera.
      if (!swap && silenced(name)) return finishSilently(this);
      // «Alarma solo con eventos nuevos» (opcional): en el panel, fuera de la ventana de un evento nuevo, no suena (ver alarm-gate.ts).
      // Solo ahí: la vista previa de sonidos de la configuración y cualquier otra pantalla suenan siempre
      if (root.hasAttribute(ATTR.alarmNew) && location.pathname === '/monitoring-panel' && !alarmGate.allow(Date.now())) return finishSilently(this);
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

  // Cambios desde el popup (interruptor general, lista de sonidos o volúmenes)
  const watch = (): void => {
    const el = html();
    if (!el) {
      addEventListener('DOMContentLoaded', watch, { once: true });
      return;
    }
    readMuted();
    readVolumes();
    new MutationObserver(() => {
      readMuted();
      readVolumes();
      recheckAll();
    }).observe(el, {
      attributes: true,
      attributeFilter: [MUTE_ATTR, MUTED_SOUNDS_ATTR, SOUND_VOLUMES_ATTR],
    });
  };
  watch();
}

if (!window.__gavrielMute) {
  window.__gavrielMute = true;
  main();
}
