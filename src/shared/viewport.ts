/**
 * Gavriel bloquea el zoom de la página (`user-scalable=no, maximum-scale=1` en su etiqueta viewport): incumple WCAG 1.4.4 y en
 * tablets o pantallas táctiles no se puede ampliar. Se sacan solo esas dos partes; el resto queda como lo puso Gavriel.
 */
export function allowZoom(content: string): string {
  return content
    .split(',')
    .map((p) => p.trim())
    .filter((p) => p && !/^(user-scalable|maximum-scale|minimum-scale)\s*=/i.test(p))
    .join(', ');
}

/** Aplica `allowZoom` a la etiqueta viewport del documento (si está y hace falta). */
export function unlockZoom(doc: Document): void {
  const meta = doc.querySelector<HTMLMetaElement>('meta[name="viewport"]');
  if (!meta) return;
  const next = allowZoom(meta.content);
  if (next !== meta.content) meta.content = next;
}
