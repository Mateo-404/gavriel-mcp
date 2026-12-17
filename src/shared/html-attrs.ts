/**
 * Todos los atributos `data-gv-*` / `data-gavriel-*` que usa la extensión, en un solo lugar.
 *
 * Son el contrato entre el mundo aislado (bridge.ts, shortcuts.ts), el mundo de la página (mute.ts, net-tap.ts…) y el CSS
 * (shortcuts.css). Un nombre mal escrito no lo ve el compilador: falla sin avisar. Por eso se usan estas constantes y
 * test/html-attrs.test.ts comprueba que el código, el CSS y el HTML no usen ningún nombre que no esté acá.
 */
export const ATTR = {
  // ---- Ajustes que pone bridge.ts en <html> (los leen el CSS y el mundo de la página) ----
  dedupe: 'data-gv-dedupe',
  noAnim: 'data-gv-noanim',
  noPush: 'data-gv-nopush',
  noBanner: 'data-gv-nobanner',
  noToast: 'data-gv-notoast',
  keys: 'data-gv-keys',
  closeSel: 'data-gv-closesel',
  /** G apretada, esperando la letra de la pantalla. */
  leader: 'data-gv-leader',
  comfort: 'data-gv-comfort',
  comfortSize: 'data-gv-comfort-size',
  comfortFont: 'data-gv-comfort-font',
  plain: 'data-gv-plain',
  noGrid: 'data-gv-nogrid',
  lite: 'data-gv-lite',
  roundDial: 'data-gv-rounddial',
  // ---- Silenciador (mundo aislado -> mute.ts) ----
  mute: 'data-gavriel-mute',
  mutedSounds: 'data-gavriel-muted-sounds',
  soundVolumes: 'data-gavriel-sound-volumes',
  // ---- Dibujado de la extensión ----
  alt: 'data-gv-alt',
  altOnly: 'data-gv-altonly',
  /** Texto del indicador mientras dura la tecla líder (Espacio …): solo el número. */
  lead: 'data-gv-lead',
  hint: 'data-gv-hint',
  /** Cuadro de cámara de Gavriel que muestra el video de Miguel (miguel-video-swap.ts). */
  miguelVideo: 'data-gv-miguel-video',
  /** <html> con la Mensajería abierta: es un módulo aparte (título propio, solo su ítem marcado en el menú). */
  miguelChatOpen: 'data-gv-mgc-open',
  /** Elemento cliqueable de Gavriel que la extensión hizo enfocable con Tab (content/keyboard-access.ts). */
  kb: 'data-gv-kb',
  text: 'data-gv-text',
  focus: 'data-gv-focus',
  round: 'data-gv-round',
  hideStrip: 'data-gv-hide-strip',
  /** Pantalla de celular (≤640 px): el CSS acomoda el panel para usar con el pulgar. */
  mobile: 'data-gv-mobile',
  /** Columna del panel que se ve en el celular (las demás quedan ocultas): una sola a la vez, como pestañas. */
  mobileOn: 'data-gv-mon',
  /** Tarjeta del panel arrastrándose hacia la izquierda: «close» mientras se arrastra, «ready» pasado el umbral (al soltar, cierra). */
  swipe: 'data-gv-swipe',
  /** Cuenta en el celular: buscador de eventos a la vista (la lupa del encabezado lo muestra u oculta). */
  mobileSearch: 'data-gv-msearch',
  /** Panel en el celular con la pestaña «Todas»: las columnas apiladas, con su título. */
  mobileAll: 'data-gv-mall',
  /** Cuenta en el celular con un lugar propio a la vista (Contactos o Cuenta): la página de Gavriel se oculta detrás. */
  mobileContacts: 'data-gv-mcontacts',
  /** El menú «Llamar a…» de Gavriel se ve solo si el usuario tocó «Otros contactos» (la ronda lo abre sin mostrarlo). */
  mobilePick: 'data-gv-mpick',
  mobileShort: 'data-gv-mshort',
  mobileZero: 'data-gv-mzero',
  /** Respuesta del botón «atrás» del teléfono: '1' si la extensión cerró algo (menú, hoja, selección…), '0' si no había nada. */
  backUsed: 'data-gv-back',
  /** Celular con un teclado físico detectado: se muestran los indicadores de teclas. */
  hardKeys: 'data-gv-hardkeys',
  hideRail: 'data-gv-hide-rail',
  // ---- Diagnóstico (solo números y estados, nunca datos de clientes) ----
  autoRound: 'data-gv-autoround',
  index: 'data-gv-index',
  media: 'data-gv-media',
  net: 'data-gv-net',
  perf: 'data-gv-perf',
  perfOn: 'data-gv-perfon',
  warm: 'data-gv-warm',
  cacheStats: 'data-gv-cache',
  videoStats: 'data-gv-video',
  videoSources: 'data-gv-video-src',
  errors: 'data-gv-errors',
  /** El socket de tiempo real de Gavriel funcionó y dejó de responder (net-tap.ts). */
  socketDown: 'data-gv-socket-down',
  /** «Sonar solo con eventos nuevos» prendido (bridge.ts → mute.ts). */
  alarmNew: 'data-gv-alarm-new',
} as const;

export type AttrName = (typeof ATTR)[keyof typeof ATTR];
export const ALL_ATTRS: ReadonlySet<string> = new Set(Object.values(ATTR));
