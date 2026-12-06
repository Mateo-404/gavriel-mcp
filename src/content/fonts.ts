/**
 * Tipografías de Gavriel (Geist y Geist Mono) servidas desde la extensión.
 *
 * Gavriel las pide a Google Fonts con un <link> que bloquea el primer dibujado. La regla de red
 * `rules/fonts.json` redirige ese CSS a uno vacío de la extensión (responde al instante, sin Google) y acá se cargan las
 * mismas caras con la API FontFace: los bytes los lee el mundo aislado y la página nunca pide una URL `chrome-extension://`.
 * Antes eran @font-face con esas URL y el service worker de Gavriel las interceptaba e intentaba guardarlas en su caché
 * (`Cache.put` no admite ese esquema: un error en la consola por archivo y por carga). Se apaga desde Ajustes junto con la regla.
 */
import { FONT_MESSAGE, base64ToBuffer } from '../shared/font-bytes';
import fontFaces from '../../static/fonts/gavriel-fonts.css' with { type: 'text' };
import atkinsonFaces from '../../static/fonts/atkinson-fonts.css' with { type: 'text' };
import interFaces from '../../static/fonts/inter-fonts.css' with { type: 'text' };
import plexFaces from '../../static/fonts/plex-fonts.css' with { type: 'text' };

const STYLE_ID = 'gv-fonts';
const COMFORT_FONT_ID = 'gv-comfort-font';
export type ComfortFont = 'atkinson' | 'inter' | 'plex' | 'segoe';
/** Segoe UI es la de Windows: no lleva archivos (ni hoja @font-face), solo se elige en el CSS. */
const COMFORT_FACES: Partial<Record<ComfortFont, string>> = { atkinson: atkinsonFaces, inter: interFaces, plex: plexFaces };

/** El <link> del CSS de Geist que Gavriel pone en su <head> (bloquea el primer dibujado). */
export const GOOGLE_FONTS_CSS = /^https:\/\/fonts\.googleapis\.com\/css2\?family=Geist/;

let observer: MutationObserver | undefined;

export interface FaceSpec {
  family: string;
  file: string;
  descriptors: FontFaceDescriptors;
}

/** Las caras de una hoja @font-face (familia, archivo y descriptores), para crearlas con FontFace. */
export function parseFaces(css: string): FaceSpec[] {
  const faces: FaceSpec[] = [];
  for (const block of css.matchAll(/@font-face\s*\{([^}]*)\}/g)) {
    const body = block[1]!;
    const prop = (name: string): string | undefined => new RegExp(`(?:^|;)\\s*${name}\\s*:\\s*([^;]+)`).exec(body)?.[1]?.trim();
    const family = prop('font-family')?.replace(/^['"]|['"]$/g, '');
    const file = /url\(\s*['"]?([\w.-]+\.woff2)/.exec(body)?.[1];
    if (!family || !file) continue;
    const descriptors: FontFaceDescriptors = {};
    const weight = prop('font-weight');
    const style = prop('font-style');
    const range = prop('unicode-range');
    const display = prop('font-display');
    if (weight) descriptors.weight = weight;
    if (style) descriptors.style = style;
    if (range) descriptors.unicodeRange = range;
    if (display) descriptors.display = display as FontDisplay;
    faces.push({ family, file, descriptors });
  }
  return faces;
}

/**
 * Bytes de cada archivo, pedidos UNA vez al fondo de la extensión por mensaje (ver shared/font-bytes.ts): un fetch desde acá
 * también pasaba por el service worker de Gavriel y dejaba un error de Cache.put por archivo.
 */
const bytes = new Map<string, Promise<ArrayBuffer | null>>();
const readFont = (file: string): Promise<ArrayBuffer | null> => {
  let p = bytes.get(file);
  if (!p) {
    p = (chrome.runtime.sendMessage({ type: FONT_MESSAGE, file }) as Promise<unknown>)
      .then((reply) => (typeof reply === 'string' && reply.length > 0 ? base64ToBuffer(reply) : null))
      .catch(() => null); // sin fondo (contexto invalidado): quedan las letras del sistema
    bytes.set(file, p);
  }
  return p;
};

/** Grupos de caras cargadas en document.fonts, por hoja (se quitan al apagar el ajuste). */
const loaded = new Map<string, FontFace[]>();

async function addFaces(id: string, css: string): Promise<void> {
  if (loaded.has(id)) return;
  const list: FontFace[] = [];
  loaded.set(id, list);
  for (const spec of parseFaces(css)) {
    const data = await readFont(spec.file);
    if (!data || loaded.get(id) !== list) return; // sin archivo, o el ajuste se apagó mientras tanto
    const face = new FontFace(spec.family, data, spec.descriptors);
    list.push(face);
    document.fonts.add(face);
  }
}

function removeFaces(id: string): void {
  for (const face of loaded.get(id) ?? []) document.fonts.delete(face);
  loaded.delete(id);
}

function dropGoogleLinks(root: ParentNode): void {
  for (const link of root.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')) {
    if (GOOGLE_FONTS_CSS.test(link.href)) link.remove(); // sin él, el dibujado no espera a Google
  }
}

/**
 * Respaldo del bloqueo de red: si otra extensión o el navegador deja pasar el pedido (la regla de
 * `rules/fonts.json` no siempre gana), se quita el <link> apenas aparece en el documento. Así el
 * primer dibujado no espera a Google y las letras salen de la copia local inyectada.
 */
function watchGoogleLinks(on: boolean): void {
  observer?.disconnect();
  observer = undefined;
  if (!on) return;
  dropGoogleLinks(document);
  observer = new MutationObserver((records) => {
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (node instanceof HTMLLinkElement) {
          if (GOOGLE_FONTS_CSS.test(node.href)) node.remove();
        } else if (node instanceof Element) dropGoogleLinks(node);
      }
    }
  });
  observer.observe(document.documentElement, { childList: true, subtree: true });
  // El <head> de Gavriel es estático: pasado el análisis del documento ya no hay nada que vigilar
  document.addEventListener(
    'DOMContentLoaded',
    () => {
      if (!observer) return; // se apagó el ajuste entre tanto
      dropGoogleLinks(document);
      observer.disconnect();
      observer = undefined;
    },
    { once: true },
  );
}

export function setLocalFonts(enabled: boolean): void {
  watchGoogleLinks(enabled);
  if (!enabled) return removeFaces(STYLE_ID);
  void addFaces(STYLE_ID, fontFaces);
}

/**
 * Tipografía del estilo «Comodidad» (ver shortcuts.css, html[data-gv-comfort]): Atkinson Hyperlegible Next, Inter, IBM Plex Sans o Segoe UI (la de Windows). Se inyecta solo la que
 * está elegida y solo con el ajuste prendido, desde los archivos de la extensión (nada de Google). Las letras se piden recién
 * cuando la página las usa.
 */
let comfortLoaded: ComfortFont | null = null;
export function setComfortFont(enabled: boolean, font: ComfortFont = 'atkinson'): void {
  if (enabled && comfortLoaded === font) return;
  removeFaces(COMFORT_FONT_ID);
  comfortLoaded = null;
  const faces = enabled ? COMFORT_FACES[font] : undefined;
  if (!faces) return; // apagado, o Segoe UI (la trae el sistema)
  comfortLoaded = font;
  void addFaces(COMFORT_FONT_ID, faces);
}
