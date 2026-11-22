/**
 * Clave y Contraclave: la etiqueta («Clave: ») en gris y solo el valor en blanco.
 *
 * Gavriel dibuja cada una como <span>«Clave: »«valor»</span> (dos nodos de texto en el mismo span), así que con CSS solo no se
 * pueden pintar distinto. En vez de envolver el valor en otro elemento (React puede volver a dibujar ese texto y romperse al
 * quitarlo), se usa la API de resaltado de CSS: un `Range` sobre el nodo del valor, sin tocar el DOM de Gavriel. El color lo pone
 * shortcuts.css con `::highlight(gv-key-value)`, y solo con html[data-gv-keys].
 */
import { watchDom } from './runtime';

const NAME = 'gv-key-value';
const VALUE = '.account-analysis-contacts-grid > div > span';

interface HighlightRegistry {
  set(name: string, value: unknown): void;
  delete(name: string): void;
}
type HighlightCtor = new (...ranges: Range[]) => unknown;

/** Pinta (o limpia) el valor de la Clave y de la Contraclave; devuelve cuántos valores quedaron resaltados. */
export function paintKeyValues(doc: Document = document): number {
  const registry = (globalThis as { CSS?: { highlights?: HighlightRegistry } }).CSS?.highlights;
  const Highlight = (globalThis as { Highlight?: HighlightCtor }).Highlight;
  if (!registry || !Highlight) return 0;
  if (!doc.documentElement.hasAttribute('data-gv-keys')) {
    registry.delete(NAME);
    return 0;
  }
  const ranges: Range[] = [];
  for (const span of doc.querySelectorAll(VALUE)) {
    const texts = [...span.childNodes].filter((n) => n.nodeType === 3 && (n.textContent ?? '').trim());
    const value = texts.length > 1 ? texts[texts.length - 1] : undefined; // el último; el primero es la etiqueta
    if (!value) continue;
    const range = doc.createRange();
    range.selectNodeContents(value);
    ranges.push(range);
  }
  if (ranges.length) registry.set(NAME, new Highlight(...ranges));
  else registry.delete(NAME);
  return ranges.length;
}

export function installKeyHighlight(): void {
  const start = (): void => void watchDom(() => void paintKeyValues(), { delayMs: 100, fallbackMs: 1500 });
  if (document.body) start();
  else document.addEventListener('DOMContentLoaded', start);
}
