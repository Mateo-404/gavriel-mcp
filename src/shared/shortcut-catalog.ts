/**
 * Catálogo de atajos: la lista que se muestra en la página de ajustes (y la que resume el README).
 * Los atajos en sí se implementan en content/shortcuts.ts; si cambia uno, se cambia acá también.
 */

export type ShortcutScope = 'panel' | 'cuenta' | 'llamadas';

export interface Shortcut {
  scope: ShortcutScope;
  /** Teclas, tal como se muestran. */
  keys: readonly string[];
  /** true: se aprietan juntas (Alt + Shift); false: son alternativas (↑ ↓ ← →). */
  chord: boolean;
  description: string;
}

export const SCOPE_TITLES: Readonly<Record<ShortcutScope, { title: string; where: string }>> = {
  panel: { title: 'Panel de monitoreo', where: 'En la lista de eventos (vista Kanban)' },
  cuenta: { title: 'Dentro de una cuenta', where: 'Con una cuenta abierta' },
  llamadas: { title: 'Llamadas', where: 'En cualquier pantalla de Gavriel' },
};

export const SHORTCUTS: readonly Shortcut[] = [
  {
    scope: 'llamadas',
    keys: ['P'],
    chord: false,
    description: 'Abre o cierra el teléfono (softphone). Escribiendo en un campo es una letra. Tab llega a todo lo cliqueable y Enter o Espacio lo activan.',
  },
  {
    scope: 'panel',
    keys: ['A', 'S', 'D'],
    chord: false,
    description: 'Filtran por Prioridad alta (A), media (S) o baja (D), en el orden de sus tarjetas de arriba, como un clic en ellas. Escribiendo en un campo son letras.',
  },
  {
    scope: 'cuenta',
    keys: ['.'],
    chord: false,
    description: 'Rueda de cierre con plantillas: 1 a 9 y 0 (o la letra de su atajo de Text Blaze) cierran la intervención al instante con su categoría y resolución («NOMBRE → texto») y vuelve al panel. Esc o «.» la cierra sin hacer nada.',
  },
  {
    scope: 'cuenta',
    keys: [','],
    chord: false,
    description: 'Mensajes de WhatsApp para el cliente, completos con el nombre de la cuenta, la dirección y las zonas de los eventos: arriba los que corresponden a los eventos de la cuenta. 1 a 0, Enter o un clic lo copia para pegar en WhatsApp. Esc o «,» cierra.',
  },
  {
    scope: 'panel',
    keys: ['↑', '↓', '←', '→', 'J', 'K', 'H', 'L'],
    chord: false,
    description: 'Recorren los eventos. La primera flecha marca el primer evento de la columna de la izquierda. También funcionan con Shift. Sin mover la mano de la fila base: J abajo, K arriba, H y L cambian de columna (como en Vim; escribiendo en un campo son letras).',
  },
  {
    scope: 'panel',
    keys: ['1…9'],
    chord: false,
    description: 'Una sola tecla, fuera de un campo: abre el evento N (el número se ve en la esquina de cada tarjeta). Escribiendo en el buscador son números.',
  },
  {
    scope: 'cuenta',
    keys: ['1…9'],
    chord: false,
    description: 'Una sola tecla, fuera de un campo: llama al contacto N (el número se ve al lado de cada contacto). Con el marcador abierto, los números van al marcador. Escribiendo son números.',
  },
  {
    scope: 'cuenta',
    keys: ['C · N · W · X · T'],
    chord: false,
    description: 'Teclas solas, fuera de un campo: C copia «Estimado/a cliente», N copia el nombre del último llamado, W abre WhatsApp (también «,»), X la rueda de cierre (también «.»), T pasa a la pestaña siguiente (Shift+T, la anterior). Escribiendo son letras.',
  },
  { scope: 'panel', keys: ['Enter'], chord: false, description: 'Abre el evento marcado.' },
  {
    scope: 'panel',
    keys: ['Esc'],
    chord: false,
    description: 'Quita la marca de la tarjeta; si no hay ninguna y hay un filtro activo, aprieta «Limpiar filtros».',
  },
  {
    scope: 'panel',
    keys: ['Alt', 'Shift', '1…9'],
    chord: true,
    description: 'Activa o desactiva el filtro N por tipo de evento (los botones de colores bajo el buscador), de izquierda a derecha. Alternativa sin Shift, desde el 2: Alt+W, R, T, Y, U, I, O, P (Alt+Q es cortar).',
  },
  {
    scope: 'panel',
    keys: ['Ctrl', 'Enter'],
    chord: true,
    description:
      'Con cuentas seleccionadas (Ctrl+clic en las tarjetas; requiere el ajuste «Cierre rápido de las cuentas seleccionadas» y el índice de cuentas): abre una ventana con la lista, la categoría 90 y la resolución «.» (editable); otro Ctrl+Enter cierra todos los eventos pendientes de esas cuentas sin entrar a cada una (máximo 20, corta en el primer error) y Esc cancela. Si no hay selección y hay un filtro activo, aprieta «Procesar masivo»; ya en el diálogo de cierre masivo, Ctrl+Enter sin motivo escrito pone «.» y cierra los eventos.',
  },
  {
    scope: 'panel',
    keys: ['Alt', '1…9'],
    chord: true,
    description: 'Abre el evento N, contando columna por columna.',
  },
  {
    scope: 'llamadas',
    keys: ['Ctrl', 'Espacio'],
    chord: true,
    description: 'Pausa o reanuda la canción de Spotify o YouTube Music, desde cualquier pantalla y aunque estés escribiendo.',
  },
  {
    scope: 'cuenta',
    keys: ['Alt', '1…9'],
    chord: true,
    description: 'Llama al contacto N de la lista, desde cualquier pestaña de la cuenta. Nunca llama a Jurisdicción ni al 911.',
  },
  {
    scope: 'llamadas',
    keys: ['Alt', 'M'],
    chord: true,
    description: 'Durante una llamada, silencia o reactiva tu micrófono (también M sola, fuera de un campo, o el botón del micrófono junto al teléfono flotante).',
  },
  {
    scope: 'cuenta',
    keys: ['Alt', 'Enter'],
    chord: true,
    description: 'Ronda de llamadas (también Enter solo, en la cuenta, sin llamada en curso y sin estar en un botón o campo): llama al siguiente contacto tildado (si hay una llamada en curso, la corta y llama al siguiente). Dos rondas como máximo; Alt+N reintenta a mano sin mover la ronda. En «Automático» (botón sobre los contactos) sigue sola con la misma cuenta de 5 s cuando cortás vos, cuando no conecta, no hay timbrado o se cumple la duración elegida; si hablaste vos, no toca nada.',
  },
  {
    scope: 'cuenta',
    keys: ['Mantener Alt'],
    chord: false,
    description: 'Muestra los atajos y abre el menú de contactos. Al soltar, se cierra.',
  },
  {
    scope: 'cuenta',
    keys: ['Esc'],
    chord: false,
    description: 'Vuelve al panel («Volver a panel»). No actúa mientras escribís, con un menú o diálogo abierto ni en pantalla completa. Durante la cuenta regresiva de la ronda («Llamo al siguiente en 5 s…») la cancela en vez de volver.',
  },
  {
    scope: 'cuenta',
    keys: ['Alt', 'C'],
    chord: true,
    description: 'Copia «Estimado/a cliente: *cuenta*» y «Alarma de: *dirección*» (dos líneas) para pegarlo en el mensaje.',
  },
  {
    scope: 'cuenta',
    keys: ['Alt', 'Shift'],
    chord: true,
    description: 'Copia el nombre de la última persona a la que llamaste, al instante. Al pegarlo en la resolución queda «Nombre →».',
  },
  {
    scope: 'llamadas',
    keys: ['Esc'],
    chord: false,
    description: 'Con un diálogo abierto, aprieta su botón de salida («Cancelar» o «Cerrar»), también mientras escribís.',
  },
  {
    scope: 'llamadas',
    keys: ['Ctrl', 'Enter'],
    chord: true,
    description:
      'Con un diálogo abierto (Cerrar intervención, Dejar en observación, Procesar masivo…) aprieta su botón principal, incluso escribiendo en un campo; si falta completar algo, avisa. Sin diálogo y sin llamada: atiende una entrante o llama desde el marcador. En una cuenta intervenida abre «Cerrar intervención» con el cursor en Resolución, también durante una llamada. Nunca corta una llamada (para eso, Alt+Q).',
  },
  {
    scope: 'llamadas',
    keys: ['G', 'P · C · E · M · T · V · S · D · O · I'],
    chord: false,
    description: 'Ir a otra pantalla sin el mouse ni recargar (no corta llamadas ni la ronda): P panel, C cuentas, E monitor de eventos, M mapa, T tickets, V video, S servicios técnicos, D dashboard, I inicio, O monitoreo. Funciona en todas las pantallas.',
  },
  {
    scope: 'llamadas',
    keys: ['/'],
    chord: false,
    description: 'Fuera de un campo: lleva el cursor al buscador de la pantalla (panel, cuentas…) y selecciona lo escrito. Esc sale del campo.',
  },
  {
    scope: 'llamadas',
    keys: ['?'],
    chord: false,
    description: 'Fuera de un campo: abre esta lista de atajos en otra pestaña (la de Gavriel queda como está).',
  },
  {
    scope: 'llamadas',
    keys: ['Alt', 'Q'],
    chord: true,
    description: 'Corta la llamada en curso al instante, desde cualquier pantalla y aunque estés escribiendo. Es la única tecla que corta (Alt+Enter corta y llama al siguiente de la ronda).',
  },
];

/** Los atajos de un ámbito, en el orden del catálogo. */
export function shortcutsFor(scope: ShortcutScope): Shortcut[] {
  return SHORTCUTS.filter((shortcut) => shortcut.scope === scope);
}
