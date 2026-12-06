/**
 * Fuente de los sonidos de Gavriel al crearse (mundo de la página; lo instala mute.ts).
 *
 * `new Audio('/sounds/x.mp3')` empieza a bajar el archivo al crearse, antes de play(). Si es un sonido silenciado o
 * reemplazado, el original está bloqueado en la red (shared/sound-rules.ts) y el audio fallaría: Gavriel deja dos errores
 * en la consola en cada repetición de la alarma. Acá nace directamente con la fuente que corresponde (silencio o el archivo
 * del usuario): sin pedido ni error. Un Proxy deja intactos `instanceof Audio` y el resto del audio de la página.
 */
import { soundNameFromUrl } from '../shared/sounds';
import { silentWav } from '../shared/silent-wav';

declare global {
  interface HTMLMediaElement {
    __gvSound?: string;
    __gvReplaced?: boolean;
  }
}

export interface AudioSourceDeps {
  /** ¿Se silencia este sonido (y no tiene reemplazo)? */
  silenced: (name: string) => boolean;
  /** blob: URL del archivo del usuario para ese sonido, si lo cargó. */
  replacement: (name: string) => string | undefined;
  win?: Window & typeof globalThis;
}

export interface AudioSource {
  /** URL del WAV de silencio (se crea una sola vez). */
  silent: () => string;
}

export function installAudioSource(deps: AudioSourceDeps): AudioSource {
  const win = deps.win ?? window;
  let silentUrl: string | null = null;
  const silent = (): string => (silentUrl ??= URL.createObjectURL(new Blob([silentWav()], { type: 'audio/wav' })));
  const NativeAudio = win.Audio;
  win.Audio = new Proxy(NativeAudio, {
    construct(target, args: unknown[], newTarget) {
      const name = typeof args[0] === 'string' ? soundNameFromUrl(args[0]) : null;
      const swap = name === null ? undefined : deps.replacement(name);
      if (name === null || (!swap && !deps.silenced(name))) return Reflect.construct(target, args, newTarget) as HTMLAudioElement;
      const el = Reflect.construct(target, [], newTarget) as HTMLAudioElement;
      el.__gvSound = name;
      el.__gvReplaced = !!swap;
      el.src = swap ?? silent();
      return el;
    },
  });
  return { silent };
}

/**
 * `play()` de un sonido silenciado sin pasar por el reproductor de Chrome: se resuelve y avisa `play` y `ended` en la
 * vuelta siguiente, como un sonido que sonó y terminó. (Con el reproductor de verdad, en una pestaña de fondo Chrome lo
 * pausaba «para ahorrar energía» y Gavriel dejaba un AbortError en la consola.)
 */
export function finishSilently(el: HTMLMediaElement): Promise<void> {
  setTimeout(() => {
    el.dispatchEvent(new Event('play'));
    el.dispatchEvent(new Event('ended'));
  }, 0);
  return Promise.resolve();
}
