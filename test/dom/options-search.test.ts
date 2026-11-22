import { afterEach, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { applyFilter, matches, normalize } from '../../src/options/search';

const page = (): void => {
  document.body.innerHTML = `
    <nav class="toc"><a href="#panel">Panel</a><a href="#sonidos">Sonidos</a><a href="#atajos">Atajos</a></nav>
    <main class="content">
      <section id="panel" class="block"><h2>Panel de monitoreo</h2>
        <label class="row"><span class="row-text"><strong>Estilo Comodidad</strong><small>Blanco suave y letra más grande</small></span><input id="opt-comfort" type="checkbox"></label>
        <div class="row row-static"><span class="row-text"><strong>Tipografía</strong></span><select id="opt-comfort-font"><option>Atkinson Hyperlegible Next</option><option>Segoe UI (la de Windows)</option></select></div>
        <label class="row"><span class="row-text"><strong>Ocultar el aviso de alerta sonora</strong></span><input id="opt-banner" type="checkbox"></label>
      </section>
      <section id="sonidos" class="block"><h2>Sonidos</h2><p class="lead">Silenciá o reemplazá los sonidos de Gavriel.</p>
        <div class="row row-static"><span class="row-text"><strong>Alarma</strong><small>Original de Gavriel</small></span></div></section>
      <section id="atajos" class="block"><h2>Atajos de teclado</h2>
        <div class="scope"><ul><li>Alt + Enter siguiente contacto de la ronda</li><li>Ctrl + Enter cierra el diálogo</li></ul></div>
        <div class="scope"><ul><li>Esc vuelve al panel</li></ul></div></section>
    </main>`;
};
const visible = (sel: string): boolean => !(document.querySelector(sel) as HTMLElement).hidden;
afterEach(() => (document.body.innerHTML = ''));

describe('buscador de ajustes', () => {
  test('ignora mayúsculas y tildes', () => {
    expect(normalize('  TIPOGRAFÍA   Sonido ')).toBe('tipografia sonido');
    expect(matches('Tipografía', 'TIPOGRAFIA')).toBe(true);
    expect(matches('Estilo Comodidad', 'comodidad estilo')).toBe(true); // varias palabras, en cualquier orden
    expect(matches('Estilo Comodidad', 'comodidad sonido')).toBe(false); // todas son obligatorias
  });

  test('entiende sinónimos: «letra», «fuente» y «font» encuentran la tipografía', () => {
    for (const word of ['letra', 'fuente', 'font']) expect(matches('Tipografía', word)).toBe(true);
    expect(matches('Silenciar sonidos', 'volumen')).toBe(true);
  });

  test('«tipografía» deja la fila de la tipografía (y la de Comodidad por su ayuda) y oculta el resto y las secciones sin nada', () => {
    page();
    const shown = applyFilter(document, 'tipografía');
    expect(shown).toBeGreaterThanOrEqual(1);
    expect(visible('#opt-comfort-font')).toBe(true);
    expect((document.querySelector('#opt-banner')!.closest('.row') as HTMLElement).hidden).toBe(true);
    expect(visible('#sonidos')).toBe(false);
    expect(visible('#atajos')).toBe(false);
    expect((document.querySelector('a[href="#sonidos"]') as HTMLElement).hidden).toBe(true);
    expect((document.querySelector('a[href="#panel"]') as HTMLElement).hidden).toBe(false);
  });

  test('busca también en las opciones de un selector («segoe») y en la ayuda («blanco suave»)', () => {
    page();
    applyFilter(document, 'segoe');
    expect((document.querySelector('#opt-comfort-font')!.closest('.row') as HTMLElement).hidden).toBe(false);
    applyFilter(document, 'blanco suave');
    expect((document.querySelector('#opt-comfort')!.closest('.row') as HTMLElement).hidden).toBe(false);
  });

  test('si el título de la sección coincide se muestra entera; los atajos se filtran por grupo', () => {
    page();
    applyFilter(document, 'sonidos');
    expect(visible('#sonidos')).toBe(true);
    expect((document.querySelector('#sonidos .row') as HTMLElement).hidden).toBe(false);
    applyFilter(document, 'ronda');
    const groups = [...document.querySelectorAll<HTMLElement>('#atajos .scope')];
    expect(groups[0]!.hidden).toBe(false);
    expect(groups[1]!.hidden).toBe(true); // «Esc vuelve al panel» no nombra la ronda
  });

  test('sin resultados oculta todo; al vaciar la búsqueda vuelve todo como estaba', () => {
    page();
    applyFilter(document, 'xyzabc');
    expect([...document.querySelectorAll<HTMLElement>('.block')].every((b) => b.hidden)).toBe(true);
    applyFilter(document, '');
    expect([...document.querySelectorAll<HTMLElement>('.block, .row, li, .scope, .toc a')].every((e) => !e.hidden)).toBe(true);
  });

  test('en la página real hay buscador y la tipografía se encuentra con varias palabras', () => {
    const html = readFileSync('static/options/options.html', 'utf8');
    expect(html).toContain('id="q"');
    expect(html).toContain('id="opt-comfort-font"');
    expect(html).toContain('<option value="segoe">');
    for (const q of ['tipografia', 'letra', 'fuente', 'font']) expect(matches('Tipografía Atkinson Hyperlegible Next', q)).toBe(true);
  });
});
