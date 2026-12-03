/**
 * Ocultar la franja de números + buscador del panel y el menú lateral, con dos botoncitos abajo a la izquierda que solo se ven al pasar
 * el mouse. Lo oculto lo hace el CSS (atributos en <html>); acá solo se guarda la elección y se dibujan los botones.
 * El menú lateral oculto deja una tirita de 6 px: al pasar el mouse por ahí se despliega solo.
 */
import { guard } from './runtime';

const KEY = 'gv-panel-hide';
const ATTRS = { strip: 'data-gv-hide-strip', rail: 'data-gv-hide-rail' } as const;
type Part = keyof typeof ATTRS;

const ICONS: Record<Part, string> = {
  // panel-top y panel-left (trazo, como los íconos de Gavriel)
  strip: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="18" height="18" x="3" y="3" rx="2"/><path d="M3 9h18"/></svg>',
  rail: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="18" height="18" x="3" y="3" rx="2"/><path d="M9 3v18"/></svg>',
};
const TITLES: Record<Part, string> = { strip: 'Ocultar la franja de números y buscador', rail: 'Ocultar el menú lateral' };

function load(): Record<Part, boolean> {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Record<Part, boolean>>;
    return { strip: raw.strip === true, rail: raw.rail === true };
  } catch {
    return { strip: false, rail: false };
  }
}

function save(state: Record<Part, boolean>): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    /* sin almacenamiento: vale solo para esta pestaña */
  }
}

export function installPanelHide(doc: Document = document): void {
  const state = load();
  const root = doc.documentElement;
  const apply = (): void => {
    for (const part of Object.keys(ATTRS) as Part[]) root.toggleAttribute(ATTRS[part], state[part]);
  };
  apply();

  let box: HTMLElement | null = null;
  const build = (): HTMLElement => {
    const el = doc.createElement('div');
    el.className = 'gv-panelbtns';
    for (const part of Object.keys(ATTRS) as Part[]) {
      const b = doc.createElement('button');
      b.type = 'button';
      b.dataset.act = part;
      b.title = TITLES[part];
      b.setAttribute('aria-label', TITLES[part]);
      b.innerHTML = ICONS[part];
      el.append(b);
    }
    el.addEventListener('click', (event) => {
      const part = (event.target as Element | null)?.closest<HTMLElement>('button[data-act]')?.dataset.act as Part | undefined;
      if (!part || !(part in ATTRS)) return;
      state[part] = !state[part];
      save(state);
      apply();
      refresh();
    });
    return el;
  };

  // Los botones cuelgan del <body> (fuera de lo que redibuja React), así que se crean una sola vez y no hace falta vigilar el DOM.
  // El botón de la franja solo se ve donde hay franja (panel de monitoreo): eso lo decide el CSS con :has().
  const refresh = (): void => {
    if (!box) {
      box = build();
      doc.body.append(box);
    }
    for (const b of box.querySelectorAll<HTMLElement>('button[data-act]')) b.setAttribute('aria-pressed', String(state[b.dataset.act as Part]));
  };

  const start = guard('ocultar panel', refresh);
  if (doc.body) start();
  else doc.addEventListener('DOMContentLoaded', start, { once: true });
}
