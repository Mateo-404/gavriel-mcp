import { afterEach, describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { setComfortFont } from '../../src/content/fonts';
import { sanitizeSettings } from '../../src/shared/storage';

const css = readFileSync('static/content/shortcuts.css', 'utf8');
const block = css.slice(css.indexOf('Estilo «Comodidad»'));

afterEach(() => document.getElementById('gv-plex')?.remove());

describe('estilo Comodidad', () => {
  test('la fuente se inyecta desde la extensión al prender el ajuste y se retira al apagarlo', () => {
    setComfortFont(true);
    const style = document.getElementById('gv-plex')!;
    expect(style.textContent).toContain("font-family: 'IBM Plex Sans'");
    expect(style.textContent).toMatch(/url\("chrome-extension:\/\/[^/]+\/fonts\/plex-sans-latin\.woff2"\)/);
    expect(style.textContent).not.toContain('googleapis'); // nada de Google
    setComfortFont(true);
    expect(document.querySelectorAll('#gv-plex')).toHaveLength(1); // no se duplica
    setComfortFont(false);
    expect(document.getElementById('gv-plex')).toBeNull();
  });

  test('los archivos de la fuente y su licencia están en el paquete', () => {
    for (const file of ['plex-sans-latin.woff2', 'plex-sans-latin-ext.woff2', 'plex-fonts.css', 'IBM-Plex-LICENSE.txt']) {
      expect(existsSync(`static/fonts/${file}`)).toBe(true);
    }
    expect(readFileSync('static/fonts/plex-sans-latin.woff2').subarray(0, 4).toString()).toBe('wOF2');
  });

  test('todas las reglas del estilo actúan solo con data-gv-comfort (apagado, no cambia nada)', () => {
    const rules = block.slice(block.indexOf('*/') + 2).replace(/\/\*[\s\S]*?\*\//g, ''); // sin comentarios
    const selectors = [...rules.matchAll(/(^|\})\s*([^{}]+)\{/g)].map((m) => m[2]!.trim());
    expect(selectors.length).toBeGreaterThan(4);
    for (const group of selectors) {
      for (const one of group.split(',')) expect(one.trim(), one).toMatch(/^html(\.dark)?\[data-gv-comfort\]/);
    }
  });

  test('blanco suave: #e6e6e6 sobre las tarjetas sigue pasando AAA (≥ 7:1) y baja de los 15:1 de antes', () => {
    const lin = (v: number): number => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    const lum = (hex: string): number => {
      const n = parseInt(hex.slice(1), 16);
      return 0.2126 * lin(n >> 16) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
    };
    const ratio = (a: string, b: string): number => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
    expect(block).toContain('--foreground: #e6e6e6');
    expect(ratio('#e6e6e6', '#1f1f1f')).toBeGreaterThan(7);
    expect(ratio('#e6e6e6', '#1f1f1f')).toBeLessThan(ratio('#f7f7f7', '#1f1f1f'));
    expect(ratio('#f7f7f7', '#1f1f1f')).toBeGreaterThan(15);
  });

  test('por defecto está prendido con tamaño grande, y un valor raro vuelve al valor por defecto', () => {
    expect(sanitizeSettings({}).comfortUi).toBe(true);
    expect(sanitizeSettings({}).comfortSize).toBe('l');
    expect(sanitizeSettings({ comfortSize: 'xl' }).comfortSize).toBe('xl');
    expect(sanitizeSettings({ comfortSize: 'm' }).comfortSize).toBe('m');
    expect(sanitizeSettings({ comfortSize: 'enorme' }).comfortSize).toBe('l');
    expect(sanitizeSettings({ comfortUi: false }).comfortUi).toBe(false);
  });
});
