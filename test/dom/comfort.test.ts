import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { setComfortFont } from '../../src/content/fonts';
import { sanitizeSettings } from '../../src/shared/storage';
import { until } from '../until';

const css = readFileSync('static/content/shortcuts.css', 'utf8');
const block = css.slice(css.indexOf('Estilo «Comodidad»'));

beforeEach(() => (document.fonts as unknown as Set<FontFace>).clear()); // el test de humo deja caras de otra copia del bundle
afterEach(() => setComfortFont(false));
const families = (): string[] => [...(document.fonts as unknown as Set<FontFace>)].map((f) => f.family);

describe('estilo Comodidad', () => {
  test('la tipografía se carga desde la extensión (Atkinson por defecto), se cambia sin duplicarse y se retira al apagar', async () => {
    const count = (name: string): number => families().filter((f) => f === name).length;
    setComfortFont(true);
    expect(await until(() => count('Atkinson Hyperlegible Next') > 0)).toBe(true);
    const atkinson = count('Atkinson Hyperlegible Next');
    setComfortFont(true, 'atkinson');
    await new Promise((r) => setTimeout(r, 20));
    expect(count('Atkinson Hyperlegible Next')).toBe(atkinson); // no se duplica
    setComfortFont(true, 'inter');
    expect(await until(() => count('Inter') > 0)).toBe(true);
    expect(count('Atkinson Hyperlegible Next')).toBe(0);
    setComfortFont(true, 'plex'); // cambiar de tipografía reemplaza las caras
    expect(await until(() => count('IBM Plex Sans') > 0)).toBe(true);
    expect(count('Inter')).toBe(0);
    setComfortFont(true, 'segoe'); // la de Windows no lleva archivos: se retiran las anteriores y no se agrega nada
    expect(count('IBM Plex Sans')).toBe(0);
    setComfortFont(false);
    expect(families().some((f) => /Atkinson|Inter|Plex/.test(f))).toBe(false);
  });

  test('los archivos de las tres tipografías y sus licencias están en el paquete', () => {
    const css = ['atkinson-fonts.css', 'inter-fonts.css', 'plex-fonts.css'];
    const licenses = ['Atkinson-LICENSE.txt', 'Inter-LICENSE.txt', 'IBM-Plex-LICENSE.txt'];
    const woffs = ['atkinson-latin.woff2', 'inter-latin.woff2', 'plex-sans-latin.woff2'];
    for (const file of [...css, ...licenses, ...woffs]) {
      expect(existsSync(`static/fonts/${file}`)).toBe(true);
    }
    // solo el alfabeto latino (cubre el español): lo extendido no viaja en el paquete y ninguna hoja lo pide
    for (const sheet of css) {
      const text = readFileSync(`static/fonts/${sheet}`, 'utf8');
      expect(text).not.toContain('latin-ext');
      for (const url of text.matchAll(/url\(([^)]+\.woff2)\)/g)) expect(existsSync(`static/fonts/${url[1]}`), url[1]).toBe(true);
    }
    // el español entero cabe en el rango del archivo latino: tildes, ñ, ü, signos y el euro
    const range = readFileSync('static/fonts/atkinson-fonts.css', 'utf8').match(/unicode-range: ([^;]+);/)![1]!;
    expect(range).toContain('U+0000-00FF'); // incluye á é í ó ú ü ñ ¿ ¡ « »
    expect(range).toContain('U+20AC'); // €
    for (const woff of woffs) {
      expect(readFileSync(`static/fonts/${woff}`).subarray(0, 4).toString()).toBe('wOF2');
    }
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

test('la tipografía elegida: Atkinson por defecto, Inter o IBM Plex a elección, y un valor raro vuelve a Atkinson', () => {
  expect(sanitizeSettings({}).comfortFont).toBe('atkinson');
  expect(sanitizeSettings({ comfortFont: 'plex' }).comfortFont).toBe('plex');
  expect(sanitizeSettings({ comfortFont: 'inter' }).comfortFont).toBe('inter');
  expect(sanitizeSettings({ comfortFont: 'segoe' }).comfortFont).toBe('segoe');
  expect(sanitizeSettings({ comfortFont: 'comic' }).comfortFont).toBe('atkinson');
  expect(block).toContain('[data-gv-comfort-font="segoe"]');
  expect(block).toContain("--font-sans: 'Atkinson Hyperlegible Next'");
  expect(block).toContain('[data-gv-comfort-font="inter"]');
  expect(block).toContain('[data-gv-comfort-font="plex"]');
});
