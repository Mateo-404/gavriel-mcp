import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { paintKeyValues } from '../../src/content/key-highlight';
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
    for (const one of selectors.flatMap((s) => s.split(','))) expect(one.trim(), one).toMatch(/^html\[data-gv-keys\]( |::highlight)/);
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

  test('solo el valor de Clave y Contraclave se resalta (sin tocar el DOM); apagado, se limpia', () => {
    const g = globalThis as Record<string, unknown>;
    const saved = { css: Object.getOwnPropertyDescriptor(g, 'CSS'), hl: Object.getOwnPropertyDescriptor(g, 'Highlight') };
    const put = (key: string, value: unknown): void => void Object.defineProperty(g, key, { value, configurable: true, writable: true });
    const set = new Map<string, Range[]>();
    put('CSS', { highlights: { set: (n: string, h: { ranges: Range[] }) => set.set(n, h.ranges), delete: (n: string) => set.delete(n) } });
    put('Highlight', class { ranges: Range[]; constructor(...r: Range[]) { this.ranges = r; } });
    try {
      document.body.innerHTML =
        '<div class="account-analysis-contacts-grid"><div><span>Clave: <!-- -->pino</span></div><div><span>Contraclave: <!-- -->-</span></div></div>';
      const before = document.body.innerHTML;
      expect(paintKeyValues()).toBe(0); // sin el atributo: no resalta nada
      document.documentElement.setAttribute('data-gv-keys', '');
      expect(paintKeyValues()).toBe(2);
      expect(set.get('gv-key-value')!.map((r) => r.toString())).toEqual(['pino', '-']); // solo el valor, no la etiqueta
      expect(document.body.innerHTML).toBe(before); // no cambió el DOM de Gavriel
      // sin cambios no se vuelve a registrar nada (cada registro repinta); si React cambia el nodo, sí
      let registrations = 0;
      const registry = (g.CSS as { highlights: { set: (n: string, h: unknown) => void } }).highlights;
      const original = registry.set;
      registry.set = (n, h) => (registrations++, original(n, h));
      expect(paintKeyValues()).toBe(2);
      expect(paintKeyValues()).toBe(2);
      expect(registrations).toBe(0);
      document.querySelector('.account-analysis-contacts-grid span')!.lastChild!.textContent = 'roble'; // mismo nodo, otro texto (el ojito)
      expect(paintKeyValues()).toBe(2);
      expect(registrations).toBe(1); // el rango de un texto reemplazado se colapsa en el navegador: se registra de nuevo
      expect(set.get('gv-key-value')!.map((r) => r.toString())).toEqual(['roble', '-']);
      registrations = 0;
      document.querySelector('.account-analysis-contacts-grid span')!.replaceChildren('Clave: ', 'nuevo'); // nodos nuevos
      expect(paintKeyValues()).toBe(2);
      expect(registrations).toBe(1);
      document.documentElement.removeAttribute('data-gv-keys');
      expect(paintKeyValues()).toBe(0);
      expect(set.has('gv-key-value')).toBe(false);
    } finally {
      document.documentElement.removeAttribute('data-gv-keys');
      document.body.innerHTML = '';
      for (const [key, descriptor] of [['CSS', saved.css], ['Highlight', saved.hl]] as const) {
        if (descriptor) Object.defineProperty(g, key, descriptor);
        else delete g[key];
      }
    }
  });

  test('la etiqueta de Clave y Contraclave va en gris y el valor en blanco por ::highlight', () => {
    expect(block).toContain('html[data-gv-keys]::highlight(gv-key-value) { color: #fff; }');
    expect(block).toMatch(/contacts-grid > div > span \{[^}]*color: var\(--muted-foreground/);
  });

  test('el ajuste viene prendido y se puede apagar', () => {
    expect(SWITCH_DEFAULTS.accountHighlight).toBe(true);
    expect(sanitizeSettings({}).accountHighlight).toBe(true);
    expect(sanitizeSettings({ accountHighlight: false }).accountHighlight).toBe(false);
  });

  test('la página de Opciones tiene el interruptor y el puente lo aplica', () => {
    expect(readFileSync('static/options/options.html', 'utf8')).toContain('id="opt-keys"');
    expect(readFileSync('src/content/bridge.ts', 'utf8')).toContain('[ATTR.keys, settings.accountHighlight]');
  });
});
