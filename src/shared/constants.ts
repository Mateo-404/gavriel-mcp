import { ATTR } from './html-attrs';

/**
 * Interruptores de la extensión (todos activados por defecto). Un ajuste nuevo = una línea acá + su <label> en options.html
 * + su id en SWITCH_IDS (options.ts, el compilador avisa si falta). El tipo, la lectura segura (storage.ts), «Restablecer»
 * y la actualización en vivo de Opciones salen de esta tabla.
 */
export const SWITCH_DEFAULTS = {
  /** Interruptor general del silenciador. */
  muteEnabled: true,
  /** Interruptor general de los atajos de teclado. */
  shortcutsEnabled: true,
  /** Al abrir una cuenta, entrar directo a la pestaña Contactos. */
  openContactsTab: true,
  /** Al abrir una cuenta, mostrar la clave y la contraclave (toca el ojito). */
  revealSecrets: true,
  /** Durante una llamada, mostrar una tarjeta flotante con a quién se llama. */
  showCallCard: true,
  /** Oculta el aviso naranja "Alerta sonora · N pendientes" del panel de monitoreo. */
  hideSoundBanner: true,
  /** Oculta los avisos de éxito, carga e información de Gavriel («Se procesaron 1 cuenta(s)…»); quedan los de advertencia y error. */
  hideToasts: true,
  /** Quita el fondo de color de las tarjetas de eventos (queda la franja de color a la izquierda). */
  plainEvents: true,
  /** Oculta el botón de la vista Grilla del panel (quedan Kanban y Mapa). */
  hideGridView: true,
  /** Modo ahorro: sin desenfoque ni animaciones continuas y con dibujado perezoso de las tarjetas. */
  liteMode: true,
  /** Guarda en el navegador los archivos con hash de Gavriel (el servidor pide no guardarlos nunca). */
  cacheAssets: true,
  /** Usa las tipografías Geist de la extensión y bloquea el CSS de Google Fonts (cero pedidos externos). */
  localFonts: true,
  /** Bloquea las notificaciones push de Gavriel (Firebase): ni se suscribe ni se piden al servidor. */
  blockPush: true,
  /** Responde desde memoria el segundo pedido idéntico de la cuenta (abrir una cuenta es ~1 s más rápido). */
  dedupeAccount: true,
  /** Apaga todas las animaciones y transiciones CSS de Gavriel (quedan los indicadores de carga). */
  disableAnimations: true,
  /** Avisos del navegador por tipo de evento nuevo (hace falta una pestaña de Gavriel abierta). */
  notifyEnabled: true,
  /** Reproductor de Spotify Web / YouTube Music en la barra de arriba de Gavriel. */
  mediaPlayer: true,
  /** Ronda de llamadas a contactos con Alt+Enter (tildes, colores y contador de ronda). */
  callRound: true,
  /** Índice de cuentas y contactos: búsqueda a fondo y cuenta de la llamada entrante (ver account-index.ts). */
  accountIndex: true,
  /** «Vigía», la mascota que acompaña en una esquina y reacciona a llamadas, música y eventos (ver mascot.ts). */
  mascot: true,
  /** Avance automático de la ronda: corta y sigue solo si la llamada no prosperó (ver auto-round.ts). Su modo se elige aparte. */
  autoRound: true,
  /** Estilo «Comodidad»: IBM Plex Sans, blanco suave, letra de las tarjetas más grande y números de ancho fijo (ver shortcuts.css). */
  comfortUi: true,
  /** Resalta en la cuenta la dirección, la Clave y la Contraclave (ver shortcuts.css, html[data-gv-keys]). */
  accountHighlight: true,
  /**
   * Cierre rápido de las cuentas seleccionadas en el panel (Ctrl+clic en las tarjetas, después Ctrl+Enter): cierra todos sus eventos
   * pendientes con la categoría 90 y la resolución «.», sin entrar a cada cuenta (ver close-selected.ts). Prendido por defecto (decisión
   * del usuario, 28/11/2026); siempre pide confirmación en una ventana antes de escribir en la API de Gavriel.
   */
  closeSelected: true,
  /**
   * Rueda de cierre con plantillas: «.» dentro de una cuenta abre diez plantillas y 1 a 9 o 0 cierra la intervención al instante con
   * su categoría y resolución, y vuelve al panel (ver close-wheel.ts). Autorizado por el usuario el 6/12/2026, sin ventana de
   * confirmación; usa las mismas operaciones validadas del cierre rápido.
   */
  closeWheel: true,
  /**
   * Al entrar a una cuenta, abre la columna «Cámaras» de Gavriel como si se apretara «Ver cámaras» (una vez por cuenta). Solo lectura.
   * Apagado por defecto (pedido del usuario, 27/12/2026): sin F, «Ver cámaras» o el clic en una cámara no se pide nada de video.
   */
  autoCameras: false,
  /** Cartelito con el motivo de observación al dejar el mouse sobre un evento de «En observación» (ver observation-tip.ts). Solo lectura. */
  observationTip: true,
  /** Resolución, categoría y quién cerró cada intervención, debajo de los eventos de la cuenta (ver intervention-notes.ts). Solo lectura. */
  interventionNotes: true,
  /** «,» en la cuenta: mensajes de WhatsApp para el cliente, completos y listos para copiar (ver whatsapp-picker.ts). Solo copia. */
  whatsappPicker: true,
  /** G + letra: ir a otra pantalla, con menú si dudás (ver shared/leader.ts). */
  leaderKey: true,
  /**
   * Las alarmas del panel suenan solo cuando llega un evento nuevo (40 s después), no con cada refresco de Gavriel. Apagado por
   * defecto: si algo falla podría tapar una alarma (ver shared/alarm-gate.ts; sin datos, suena siempre).
   */
  alarmOnlyNew: false,
  /** Llamadas más rápidas (~0,7 s menos al llamar y al atender, ver shared/fast-ice.ts). Probado con una llamada real al número del usuario el 19/12/2026 (sonó y atendió). */
  fastIce: true,
  /** Meet y Discord (issue #37, permiso opcional): al empezar una ronda de llamadas los silencia y al terminar los deja como estaban. */
  voiceRoundDeafen: true,
} as const;

export type SwitchKey = keyof typeof SWITCH_DEFAULTS;
export const SWITCH_KEYS = Object.keys(SWITCH_DEFAULTS) as SwitchKey[];

/** Configuración guardada en chrome.storage.local (la comparten popup y content scripts). */
export type Settings = { [K in SwitchKey]: boolean } & {
  /** Tipos que avisan: BUR, POW, PAN, MED, INC. */
  notifyTypes: string[];
  /** Ronda de llamadas: «off» manual (la de siempre), «live» automático (corta y sigue sola), «test» solo anota qué habría hecho. */
  autoRoundMode: 'off' | 'test' | 'live';
  /** Segundos que la ronda espera sonando antes de cortar sola (35, 45, 50, 60, 90 o 120). */
  autoRoundSeconds: number;
  /** Tamaño del texto de los eventos en el estilo Comodidad: normal, grande o extra grande. */
  comfortSize: 'm' | 'l' | 'xl';
  /** Tipografía del estilo Comodidad: Atkinson Hyperlegible Next (por defecto), Inter, IBM Plex Sans o Segoe UI (la de Windows). */
  comfortFont: 'atkinson' | 'inter' | 'plex' | 'segoe';
  /** Nombres (sin extensión) de los sonidos de /sounds/ que se silencian. */
  mutedSounds: string[];
  /** Sonidos que Gavriel ya reprodujo (lista que muestra el popup). */
  knownSounds: string[];
  /** Volumen de cada sonido, de 0 a 100 (%; el que no está, al 100). También vale para los reemplazos. */
  soundVolumes: Record<string, number>;
};

/**
 * Sonidos que Gavriel reproduce en el panel (verificado en su código):
 *  - siren / alarm: sonido configurado por tipo de evento
 *  - beep: aviso cuando entran eventos nuevos
 */
export const DEFAULT_SOUNDS: readonly string[] = ['alarm', 'siren', 'beep'];

export const DEFAULT_SETTINGS: Settings = {
  ...SWITCH_DEFAULTS,
  notifyTypes: ['BUR', 'POW', 'PAN', 'MED', 'INC'],
  autoRoundMode: 'off',
  autoRoundSeconds: 50,
  comfortSize: 'l',
  comfortFont: 'atkinson',
  mutedSounds: [...DEFAULT_SOUNDS],
  knownSounds: [...DEFAULT_SOUNDS],
  soundVolumes: {},
};

/** Atributos de <html> con los que bridge.ts le pasa la configuración a mute.ts. */
export const MUTE_ATTR = ATTR.mute;
export const MUTED_SOUNDS_ATTR = ATTR.mutedSounds;
export const SOUND_VOLUMES_ATTR = ATTR.soundVolumes;

/** Evento con el que mute.ts avisa que Gavriel reprodujo un sonido (detail = nombre). */
export const SOUND_SEEN_EVENT = 'gavriel:sound-seen';

/** Eventos con los que net-tap.ts (mundo de la página) le pasa al mundo aislado los datos de Gavriel. */
export const TAP_EVENT = 'gavriel:tap';
export const TAP_REPLAY_EVENT = 'gavriel:tap-replay';

/** Pedido (aislado -> página) y respuesta (página -> aislado) para colgar/atender/rechazar (sip-bridge.ts). */
export const GAPI_REQUEST_EVENT = 'gavriel:api-request';
export const GAPI_RESULT_EVENT = 'gavriel:api-result';
/** Puente de las cuatro acciones permitidas del cierre rápido de cuentas seleccionadas (ver shared/intervention-actions.ts). */
export const GACT_REQUEST_EVENT = 'gavriel:action-request';
export const GACT_RESULT_EVENT = 'gavriel:action-result';
export const SIP_REQUEST_EVENT = 'gavriel:sip-request';
export const SIP_RESULT_EVENT = 'gavriel:sip-result';
/** Llamada de la ronda desde cualquier pantalla (ver shared/round-dial.ts). */
export const RDIAL_REQUEST_EVENT = 'gavriel:rdial-request';
export const RDIAL_RESULT_EVENT = 'gavriel:rdial-result';

/** Nombres de sonido aceptados al guardarlos (evita guardar basura de la página). */
export const SOUND_NAME_PATTERN = /^[\w.-]{1,40}$/;

export const FRIENDLY_SOUND_NAMES: Readonly<Record<string, string>> = {
  alarm: 'Alarma',
  siren: 'Sirena',
  beep: 'Beep de eventos nuevos',
};
