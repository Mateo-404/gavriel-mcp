import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { SWITCH_DEFAULTS } from '../../src/shared/constants';
import { sanitizeSettings } from '../../src/shared/storage';

const css = readFileSync('static/content/shortcuts.css', 'utf8');
const start = css.indexOf('Resaltar dirección, Clave y Contraclave');
const block = css.slice(start, css.indexOf('Estilo «Comodidad»'));

describe('resaltar dirección, Clave y Contraclave', () => {
  test('todas las reglas actúan solo con html[data-gv-keys] (apagado, no cambia nada)', () => {
    const rules = block.slice(block.indexOf('*/') + 2).replace(/\/\*[\s\S]*?\*\//g, '');
    const selectors = [...rules.matchAll(/(^|\})\s*([^{}]+)\{/g)].map((m) => m[2]!.trim());
    expect(selectors.length).toBeGreaterThan(5);
    for (const one of selectors.flatMap((s) => s.split(','))) expect(one.trim(), one).toMatch(/^html\[data-gv-keys\] /);
  });

  test('apunta a la estructura verificada de Gavriel', () => {
    expect(block).toContain('.account-analysis-text-wrap');
    expect(block).toContain('.account-analysis-contacts-grid');
  });

  test('Clave y Contraclave se pintan igual (sin regla aparte por posición) y el texto no pasa de 1 rem', () => {
    expect(block).not.toMatch(/contacts-grid[^{]*nth-child/);
    expect(block).not.toContain('dashed');
    const sizes = [...block.matchAll(/font-size:\s*([\d.]+)rem/g)].map((m) => Number(m[1]));
    expect(sizes.length).toBeGreaterThan(1);
    for (const size of sizes) expect(size).toBeLessThanOrEqual(1);
  });

  test('las notas (fijas y temporales) se pintan en blanco puro por su estructura, no por el ícono', () => {
    expect(block).toContain('span.whitespace-pre-wrap');
    expect(block).toContain('color: #fff');
    expect(block).not.toContain('lucide-clock'); // la fija no lleva reloj: no depender del ícono
  });

  test('de la tarjeta de localización solo se pinta el nombre de la instaladora (primera columna, segundo span)', () => {
    expect(block).toContain('> div:first-child > div:first-child > span:nth-child(2)');
    expect(block).not.toContain('Monitoreo {'); // nada más: ni etiquetas ni monitoreo ni jurisdicción
  });

  test('títulos y etiquetas de las tarjetas van en el gris tenue de Gavriel', () => {
    const rule = block.slice(block.indexOf('Títulos y etiquetas'));
    expect(rule).toContain('> div:first-child span:not(.text-xs)'); // «Localización y contacto» y «Seguridad»
    expect(rule).toContain('> div:first-child > div > span:first-child'); // Instaladora y Monitoreo
    expect(rule).toContain('svg + span'); // Jurisdicción:
    expect(rule).toMatch(/color: var\(--muted-foreground, #9a9a9a\)/);
  });

  test('el ajuste viene prendido y se puede apagar', () => {
    expect(SWITCH_DEFAULTS.accountHighlight).toBe(true);
    expect(sanitizeSettings({}).accountHighlight).toBe(true);
    expect(sanitizeSettings({ accountHighlight: false }).accountHighlight).toBe(false);
  });

  test('la página de Opciones tiene el interruptor y el puente lo aplica', () => {
    expect(readFileSync('static/options/options.html', 'utf8')).toContain('id="opt-keys"');
    expect(readFileSync('src/content/bridge.ts', 'utf8')).toContain("'data-gv-keys'");
  });
});
