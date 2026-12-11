/**
 * Buscador de ajustes de la página de Opciones: se escribe una o varias palabras y quedan solo los ajustes, atajos y secciones
 * que las nombran (sin importar mayúsculas ni tildes). Entiende sinónimos («letra», «fuente» y «font» encuentran la
 * tipografía) y busca también en la ayuda de cada ajuste y en las opciones de sus selectores.
 * `/` o `Ctrl+K` enfocan el buscador; `Esc` lo vacía.
 */

/** Minúsculas, sin tildes y con espacios simples. */
export function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Palabras que significan lo mismo para quien busca (clave y valores ya normalizados). */
export const SYNONYMS: Readonly<Record<string, readonly string[]>> = {
  letra: ['tipografia', 'fuente', 'tamano'],
  fuente: ['tipografia', 'letra', 'font'],
  font: ['tipografia', 'fuente'],
  tipo: ['tipografia'],
  texto: ['tipografia', 'tamano', 'letra'],
  tamano: ['tamano', 'letra', 'grande'],
  blanco: ['comodidad', 'contraste', 'color'],
  color: ['comodidad', 'contraste', 'blanco'],
  vista: ['comodidad', 'cansancio', 'ojos'],
  ojos: ['comodidad', 'cansancio', 'vista'],
  cansancio: ['comodidad', 'ojos'],
  volumen: ['sonido', 'audio'],
  audio: ['sonido', 'volumen'],
  silenciar: ['sonido', 'silencio', 'mute'],
  mute: ['silenciar', 'silencio', 'sonido'],
  notificacion: ['aviso', 'avisos'],
  notificaciones: ['aviso', 'avisos'],
  alerta: ['aviso', 'avisos'],
  llamar: ['llamada', 'ronda'],
  telefono: ['llamada', 'llamar'],
  contacto: ['contactos', 'llamada'],
  tecla: ['atajo', 'atajos', 'teclado'],
  teclas: ['atajo', 'atajos', 'teclado'],
  atajos: ['atajo', 'teclado', 'tecla'],
  musica: ['spotify', 'youtube', 'reproductor'],
  spotify: ['musica', 'reproductor'],
  automatico: ['ronda', 'automatica'],
  animaciones: ['movimiento', 'animacion'],
  movimiento: ['animacion', 'animaciones'],
  rapido: ['ahorro', 'liviano', 'rendimiento'],
  lento: ['ahorro', 'rendimiento', 'cache'],
  mascota: ['claude', 'bichito'],
  claude: ['mascota'],
  buscar: ['busqueda', 'indice', 'cuentas'],
  cuentas: ['indice', 'busqueda'],
};

/** Palabras clave de cada ajuste (por el id de su control), para que se encuentren aunque el texto no las diga. */
export const KEYWORDS: Readonly<Record<string, string>> = {
  'opt-comfort': 'comodidad letra fuente tipografia tamano blanco suave contraste ojos vista cansancio horas turno',
  'opt-leader': 'espacio tecla lider leader menu atajos vim neovim which key letra numero copiar nombre llamar filtro',
  'opt-whatsapp': 'whatsapp mensaje cliente plantilla copiar pegar coma bur nsr pow low bbz sirena apagado supervision pilas',
  'opt-ivnotes': 'resolucion intervencion eventos otros operadores categoria cerro quien historial',
  'opt-closewheel': 'rueda cierre plantillas resolucion categoria punto cerrar intervencion rapido numero whatsapp corroborar',
  'opt-closesel': 'cierre rapido cerrar cuentas seleccionadas masivo procesar eventos pendientes categoria 90 resolucion ctrl enter intervencion',
  'opt-keys': 'resaltar direccion clave contraclave cuenta ficha destacar color verificar seguridad',
  'opt-comfort-font': 'tipografia fuente letra font atkinson inter plex segoe ibm hyperlegible',
  'opt-comfort-size': 'tamano letra texto grande extra normal zoom',
  'opt-toasts': 'avisos carteles listo exito toast sonner mensajes',
  'opt-autoround': 'ronda automatica automatico cortar seguir sola llamadas',
  'opt-autoround-mode': 'modo manual automatico prueba ronda',
  'opt-autoround-seconds': 'duracion tiempo segundos espera ronda llamada cortar',
  'opt-mascot': 'claude bichito mascota animacion',
  'opt-round': 'ronda llamadas contactos tildes colores',
  'opt-notify': 'notificaciones avisos navegador windows eventos',
  'opt-noanim': 'animaciones movimiento transiciones rendimiento',
  'opt-lite': 'modo ahorro rendimiento liviano cpu',
  'opt-alarmnew': 'alarma sonido repetir nuevo evento sonar solo',
  'opt-media': 'musica spotify youtube reproductor barra',
  'opt-index': 'indice cuentas busqueda llamada entrante contactos',
  'index-clear': 'borrar eliminar indice datos clientes privacidad telefonos limpiar',
};

/** ¿La consulta (varias palabras, todas obligatorias) aparece en el texto? Cada palabra vale también por sus sinónimos. */
export function matches(haystack: string, query: string): boolean {
  const text = normalize(haystack);
  const terms = normalize(query).split(' ').filter(Boolean);
  return terms.every((term) => [term, ...(SYNONYMS[term] ?? [])].some((alt) => text.includes(alt)));
}

const ITEM = '.row, .scope li';

function haystackOf(item: Element): string {
  const parts = [item.textContent ?? ''];
  for (const control of item.querySelectorAll<HTMLElement>('[id]')) parts.push(KEYWORDS[control.id] ?? '');
  for (const option of item.querySelectorAll('option')) parts.push(option.textContent ?? '');
  for (const labelled of item.querySelectorAll('[aria-label]')) parts.push(labelled.getAttribute('aria-label') ?? '');
  return parts.join(' ');
}

/** Filtra la página según `query`; devuelve cuántos ajustes quedaron a la vista (vacía = todo visible). */
export function applyFilter(doc: Document, query: string): number {
  const blocks = [...doc.querySelectorAll<HTMLElement>('.content .block')];
  const toc = [...doc.querySelectorAll<HTMLAnchorElement>('.toc a')];
  const search = normalize(query);
  let shown = 0;
  for (const block of blocks) {
    const items = [...block.querySelectorAll<HTMLElement>(ITEM)];
    if (!search) {
      block.hidden = false;
      for (const item of items) item.hidden = false;
      for (const group of block.querySelectorAll<HTMLElement>('.scope')) group.hidden = false;
      shown += items.length;
      continue;
    }
    const title = block.querySelector('h2')?.textContent ?? '';
    const lead = [...block.querySelectorAll(':scope > .lead')].map((p) => p.textContent ?? '').join(' ');
    // Si el título de la sección coincide se muestra entera; si no, solo los ajustes que coinciden
    const wholeBlock = matches(title, search);
    let any = wholeBlock;
    for (const item of items) {
      const hit = wholeBlock || matches(haystackOf(item), search);
      item.hidden = !hit;
      if (hit) {
        any = true;
        shown++;
      }
    }
    if (!any && matches(lead, search)) any = true; // la explicación de la sección nombra la palabra
    for (const group of block.querySelectorAll<HTMLElement>('.scope')) {
      group.hidden = ![...group.querySelectorAll<HTMLElement>('li')].some((li) => !li.hidden);
    }
    block.hidden = !any;
    if (any && !wholeBlock && items.every((i) => i.hidden)) for (const item of items) item.hidden = false; // por la explicación: se ve la sección completa
  }
  for (const link of toc) {
    const target = doc.querySelector<HTMLElement>(link.getAttribute('href') ?? '');
    link.hidden = !!target && target.hidden;
  }
  return shown;
}

export function installSearch(doc: Document = document): void {
  const input = doc.getElementById('q') as HTMLInputElement | null;
  const count = doc.getElementById('q-count');
  if (!input) return;
  const run = (): void => {
    const q = input.value;
    const shown = applyFilter(doc, q);
    if (!count) return;
    if (!normalize(q)) count.textContent = '';
    else if (shown === 0 && ![...doc.querySelectorAll('.content .block')].some((b) => !(b as HTMLElement).hidden)) {
      count.textContent = `No hay ajustes con «${q.trim()}». Probá con otra palabra: tipografía, sonido, ronda, atajos…`;
    } else count.textContent = `${shown} ${shown === 1 ? 'ajuste encontrado' : 'ajustes encontrados'}`;
  };
  input.addEventListener('input', run);
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      input.value = '';
      run();
    }
  });
  doc.addEventListener('keydown', (event) => {
    const typing = event.target instanceof HTMLElement && /^(input|textarea|select)$/i.test(event.target.tagName);
    if ((event.key === '/' && !typing && !event.ctrlKey) || (event.key.toLowerCase() === 'k' && event.ctrlKey)) {
      event.preventDefault();
      input.focus();
      input.select();
    }
  });
  // Los atajos y otras filas se dibujan después de cargar: si ya hay una búsqueda, se vuelve a aplicar
  new MutationObserver(() => {
    if (normalize(input.value)) run();
  }).observe(doc.querySelector('.content') ?? doc.body, { childList: true, subtree: true });
}
