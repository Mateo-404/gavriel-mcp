import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

const css = readFileSync('static/content/shortcuts.css', 'utf8');

/**
 * El indicador «Tiempo real» de la barra del panel se oculta cuando está verde y se ve cuando está rojo. El comportamiento real depende
 * de `:has()` y se comprobó en vivo en la página de Gavriel (verde → display none, rojo → flex); acá se cuida que las reglas sigan.
 */
describe('indicador «Tiempo real»: solo visible cuando algo anda mal', () => {
  const rule = (selector: string): string => css.slice(css.indexOf(selector), css.indexOf('}', css.indexOf(selector)) + 1);

  test('se oculta con el verde de Gavriel (rgb y hexadecimal), con el ícono de wifi y el de descarga', () => {
    for (const icon of ['pi-wifi', 'pi-download']) {
      for (const color of ['63, 157, 87', '#3f9d57']) {
        expect(css).toContain(`span.text-sm:has(> i.${icon}[style*="${color}"])`);
      }
    }
    expect(rule('span.text-sm:has(> i.pi-wifi[style*="63, 157, 87"])')).toContain('display: none !important');
  });

  test('el rojo no se nombra en ninguna regla: queda a la vista', () => {
    expect(css).not.toMatch(/229, 72, 77|#e5484d[^;]*display/i);
  });
});

describe('campana de Avisos: oculta, y con avisos un contador sobre el círculo del usuario', () => {
  test('sin avisos (aria-label exacto «Avisos») se oculta; con avisos («Avisos: N sin leer») se esconde la campana y queda la burbuja', () => {
    expect(css).toContain('button[aria-label="Avisos"]:has(> svg.lucide-bell) { display: none !important; }');
    expect(css).toContain('button[aria-label^="Avisos:"]:has(> svg.lucide-bell) > svg { display: none !important; }');
    expect(css).toMatch(/button\[aria-label\^="Avisos:"\]:has\(> svg\.lucide-bell\) > span \{\s*position: static !important;/);
  });
});

describe('ventana del cierre rápido', () => {
  test('el <select> que guarda el valor queda siempre oculto (con display: block se veía una segunda lista)', () => {
    expect(css).toMatch(/\.gv-closesel-picker \{ display: none !important; \}/);
  });
});
