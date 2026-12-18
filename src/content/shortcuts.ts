/**
 * Atajos de teclado (mundo aislado del content script). Orquesta: lee la pantalla (page.ts), dibuja los indicadores
 * (badges.ts), reparte las teclas y sostiene las acciones de llamada y cierre. La lista de atajos que se muestra al usuario
 * está en shared/shortcut-catalog.ts.
 *
 *   Mantener Alt  muestra los atajos Alt+N (solo mientras se mantiene) y, en una cuenta, abre el menú de contactos; al soltar
 *                  Alt todo se oculta. Un toque rápido de Alt no hace nada.
 *   ↑ ↓ ← →       recorren los eventos del panel; Enter abre el marcado.
 *   Shift + clic   en el panel selecciona el rango de tarjetas; Ctrl + Shift + clic lo suma sin perder lo seleccionado (panel-select.ts).
 *   Alt + 1…9      en el panel abre el evento N; en una cuenta llama al contacto N (nunca a Jurisdicción ni al 911).
 *   Alt + Shift    en una cuenta: copia el nombre de la última persona a la que se llamó (last-contact.ts).
 *   Alt + Enter    siguiente contacto de la ronda de llamadas (en la cuenta o desde cualquier pantalla; call-round.ts).
 *   Alt + M        durante una llamada: silencia o reactiva el micrófono (call-mute.ts).
 *   Ctrl + Espacio pausa o reanuda la canción (music-feature.ts), siempre.
 *   Ctrl + Enter   acción principal según contexto, en este orden: confirmar el diálogo abierto, cortar la llamada, atender
 *                  la entrante, marcar el número del marcador, procesar masivo, abrir «Cerrar intervención».
 *                  Sin ninguna no intercepta nada (ni escribiendo en un campo).
 *
 * Seguridad: ignora teclas repetidas, AltGr (Ctrl+Alt en Windows), combinaciones con Shift/Meta, bloquea llamadas dobles
 * durante 1,5 s, y no llama mientras hay un menú o diálogo modal abierto ni si ya hay una llamada en curso.
 */
import { asRecord } from '../shared/schema';
import { installMiguelKeyMenu } from './miguel-key-menu';
import { ATTR } from '../shared/html-attrs';
import { type KeyCommand, classifyKey, keyOf } from '../shared/key-map';
import { CUSTOM_KEYS_KEY, type CustomKeys, bindingOfMouse, customActionFor, needsOutsideField, resolveKey, sanitizeCustomKeys, ACTIONS } from '../shared/custom-keys';
import { readSettings, writeSettings } from '../shared/storage';
import { accountIdFromLocation } from '../shared/routes';
import { createBadges, type BadgeSpec } from './badges';
import { createEventsNav, FOCUS_ATTR } from './events-nav';
import { createCallCard } from './call-card';
import { createCallMute } from './call-mute';
import { createVoiceControl } from './voice-control';
import { activate, createKeyboardAccess } from './keyboard-access';
import { createMiguelAccount } from './miguel-account';
import { createMiguelLock } from './miguel-lock';
import { createMiguelVideoSwap } from './miguel-video-swap';
import { createMiguelChat } from './miguel-chat';
import { MIGUEL_KEY, isMiguelKey } from '../shared/miguel';
import { PRESS_TARGETS } from '../shared/press-targets';
import { createCallRound } from './call-round';
import { createRoundReturn } from './round-return';
import { LOCK_MS, createCallActions } from './call-actions';
import { sleep, waitFor } from './async';
import { typeDigit } from './dial-input';
import { createClientCopy } from './client-copy';
import { createAlertSender } from './alerts';
import { createDataStore } from './data-store';
import { createMascot } from './mascot';
import { createDialogConfirm, runAfterEnd, watchInterventionEnd } from './dialog-confirm';
import { createIndexFeature } from './index-feature';
import { createActionCaller, createCloseSelected, observeAccount } from './close-selected';
import { createCloseWheel } from './close-wheel';
import { spaNavigate } from './round-return';
import { type PrimaryAction, planPrimary } from './ctrl-enter';
import { installKeyHighlight } from './key-highlight';
import { createRoundNext } from './round-next';
import { createRoundDialClient } from './round-dial-client';
import { installPanelSelect } from './panel-select';
import { ROUND_DIAL_ATTR, isForbiddenContact } from '../shared/round-dial';
import { createToast } from './toast';
import { createLastContact, installArrowPaste } from './last-contact';
import { createMusic } from './music-feature';
import {
  FAB_OPEN,
  MENU_TOGGLE,
  createPage,
  dialogOpen,
  findPagePrimary,
  findSearchBox,
  isEditable,
  modalOpen,
  ownText,
  ownsArrowKeys,
  visible,
} from './page';
import { createPanelActions } from './panel-actions';
import { createObservationTip } from './observation-tip';
import { createInterventionNotes } from './intervention-notes';
import { onlyActiveAccounts } from '../shared/event-alerts';
import { copyText, createWhatsappPicker } from './whatsapp-picker';
import { createLeader } from './leader';
import { USAGE_KEY, type Usage, mergeUsage } from '../shared/shortcut-usage';

/** Hasta cuándo se recuerda «N» al usar Alt+Shift (dos semanas desde v0.87.0). */
const ALT_SHIFT_HINT_UNTIL = Date.parse('2026-12-25T23:59:59-03:00');
import { createApiRequester } from './account-index';
import { installPanelHide } from './panel-hide';
import { MOBILE_QUERY, cardNumber, installMobilePanel } from './mobile-panel';
import { createAccountSummaryClient, installMobileAccount } from './mobile-account';
import { guard, watchDom } from './runtime';
import { fault } from '../shared/fault';
import { bindSettings, settingsNow, watchSettings } from './settings-sync';
import { createSipClient } from './sip';
import { type AutoMode, createAutoRound } from './auto-round';
import { ROUND_LOG_KEY, ROUND_LOG_MAX, sanitizeLog } from '../shared/auto-round';

declare global {
  interface Window {
    __gvShortcuts?: boolean;
  }
}

type Action = PrimaryAction;

/** Letra de cada filtro (ver FILTER_LETTER_CODES): la etiqueta que se muestra. */
const FILTER_KEYS = ['', 'W', 'R', 'T', 'Y', 'U', 'I', 'O', 'P'];
/** Atributo de <html> mientras se mantiene Alt: el CSS muestra solo entonces los indicadores Alt+N. */
const ALT_ATTR = ATTR.alt;
/** Pausa entre cortar una llamada y marcar al siguiente de la ronda. */
const ROUND_PAUSE_MS = 5000;
/** Cuánto hay que mantener Alt (sin otra tecla) para que se abra el menú de contactos. */
const PEEK_DELAY_MS = 350;
const MAX_SHORTCUT_DIGIT = 9;

function main(): void {
  // Ajustes que se leen en el momento (la foto la mantiene settings-sync.ts)
  const keysOn = (): boolean => settingsNow().shortcutsEnabled;
  const leaderOn = (): boolean => settingsNow().leaderKey;
  // Uso de cada atajo (solo números, en esta PC; ver shared/shortcut-usage.ts): se junta en memoria y se guarda cada 60 s
  let usageDelta: Usage = {};
  let usageTimer = 0;
  const flushUsage = (): void => {
    window.clearTimeout(usageTimer);
    usageTimer = 0;
    const delta = usageDelta;
    usageDelta = {};
    if (Object.keys(delta).length === 0) return;
    chrome.storage.local
      .get(USAGE_KEY)
      .then((saved) => chrome.storage.local.set({ [USAGE_KEY]: mergeUsage(saved[USAGE_KEY], delta) }))
      .catch(() => {
        /* contexto invalidado */
      });
  };
  const countUse = (name: string): void => {
    usageDelta[name] = (usageDelta[name] ?? 0) + 1;
    if (!usageTimer) usageTimer = window.setTimeout(flushUsage, 60_000);
  };
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) flushUsage();
  });
  window.addEventListener('pagehide', flushUsage);
  // Atajos propios del usuario (issue #36, Ajustes › Atajos): chrome.storage.sync, siguen al usuario de Chrome
  let customKeys: CustomKeys = {};
  const loadCustomKeys = (value: unknown): void => {
    customKeys = sanitizeCustomKeys(value);
  };
  (chrome.storage.sync?.get(CUSTOM_KEYS_KEY) ?? Promise.resolve({} as Record<string, unknown>))
    .then((saved) => loadCustomKeys(saved[CUSTOM_KEYS_KEY]))
    .catch((error: unknown) => fault('atajos-propios', error));
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'sync' && changes[CUSTOM_KEYS_KEY]) loadCustomKeys(changes[CUSTOM_KEYS_KEY].newValue);
  });
  let altShiftHinted = false;
  const roundOn = (): boolean => settingsNow().callRound;
  const autoOn = (): boolean => settingsNow().autoRound;
  const autoMode = (): AutoMode => settingsNow().autoRoundMode;
  const autoSeconds = (): number => settingsNow().autoRoundSeconds;
  let lastOpenAt = 0;
  /** La llamada en marcha la pidió la ronda (Alt+Enter): la cuenta round-next, no el oyente de clics. */
  let roundCalling = false;
  let peekTimer: number | undefined;
  let peekOpened = false; // el menú lo abrimos nosotros al mantener Alt

  const root = document.documentElement;

  const page = createPage();
  const {
    findContacts,
    findMenuContacts,
    visibleContacts,
    findHangup,
    callingFab,
    isCalling,
    findAnswer,
    findCloseIntervention,
    backButton,
    goBack,
    canGoBack,
    dialInput,
    dialButtonFor,
    menuToggle,
  } = page;

  // ---------- Aviso breve ----------

  const toast = createToast();

  // ---------- Las partes ----------

  const events = createEventsNav({ visible, toast, once: page.once });
  // Eventos nuevos (de los tipos elegidos en Ajustes) -> notificación del navegador, desde el fondo
  const sendAlerts = createAlertSender({
    settings: readSettings,
    send: (message) => {
      try {
        void chrome.runtime.sendMessage(message).catch(() => {});
      } catch {
        /* contexto invalidado: ya no hay a quién avisar */
      }
    },
  });
  const mascot = createMascot();
  // Notificaciones solo de cuentas activas: el estado sale del índice de cuentas (si no se sabe, se avisa igual)
  const dataStore = createDataStore((alerts) => {
    const active = onlyActiveAccounts(alerts, (number) => {
      try {
        return indexFeature.byNumber(number)?.status;
      } catch {
        return null; // el índice todavía no existe: se avisa
      }
    });
    if (active.length > 0) void sendAlerts(active);
  });
  const currentAccountId = (): string | null => accountIdFromLocation(location.pathname, location.search);
  const copyLastContact = createLastContact({
    visible,
    toast,
    known: () => {
      const id = currentAccountId();
      return id ? dataStore.lastCalledName(id) : null;
    },
  });
  const copyClientMessage = createClientCopy({
    visible,
    toast,
    known: () => {
      const id = currentAccountId();
      return id ? dataStore.clientMessage(id) : null;
    },
  });
  const callCard = createCallCard({
    isCalling,
    visible,
    onCallStart: (contact, button) => {
      const id = currentAccountId();
      if (id) dataStore.recordLocalCall(id, contact.name);
      // Llamada a mano a un contacto (botón, menú «Llamar a» o Alt+N): si está pendiente en la ronda, cuenta igual que
      // Alt+Enter y arma el piloto. La de Alt+Enter ya la cuenta round-next (roundCalling evita contarla dos veces)
      if (!button || roundCalling || !keysOn() || !roundOn()) return;
      const hit = [...findContacts(), ...findMenuContacts()].find((c) => c.button === button && !isForbiddenContact(c.name));
      if (hit && round.commitManual(hit.position, hit.name)) armAuto();
      else if (hit && autoOn() && autoMode() !== 'off') toast(`${hit.name} ya se llamó en esta ronda: la automática no mira esta llamada`);
    },
  });
  const panel = createPanelActions({ visible, ownText });
  const dialogConfirm = createDialogConfirm({ visible, ownText, toast });
  const sip = createSipClient();
  // El silencio se conserva entre llamadas de la misma ronda (issue #35); `round` se crea más abajo y se usa recién en una llamada
  const callMute = createCallMute({ sip, toast, roundKey: () => round.roundAccount() });
  const mediaBar = createMusic();
  const voice = createVoiceControl({ toast });
  // Todo Gavriel con el teclado: modo pistas (F), Tab llega a lo cliqueable y Enter/Espacio lo activan
  const keyboard = createKeyboardAccess();
  // Miguel (issues #40–#42): sin clave cargada en Ajustes › Miguel no aparece nada
  // Tras recargar la extensión, chrome.storage tira de forma sincrónica («Extension context invalidated»).
  const miguelConfigured = async (): Promise<boolean> => {
    // App del celular: lo dice la app (hay clave en su intermediario nativo); la clave nunca está en la página
    const proxy = asRecord((globalThis as { __gvMiguel?: unknown }).__gvMiguel);
    if (proxy) return proxy.ready === true;
    try {
      return isMiguelKey((await chrome.storage.local.get(MIGUEL_KEY))[MIGUEL_KEY]);
    } catch {
      return false;
    }
  };
  const miguelAccount = createMiguelAccount({
    accountNumber: () => {
      const id = currentAccountId();
      return (id && dataStore.account(id)?.accountNumber) || null;
    },
    configured: miguelConfigured,
  });
  const miguelChat = createMiguelChat({ configured: miguelConfigured });
  const miguelVideo = createMiguelVideoSwap({
    accountNumber: () => {
      const id = currentAccountId();
      return (id && dataStore.account(id)?.accountNumber) || null;
    },
    configured: miguelConfigured,
    events: {
      list: () => {
        const id = currentAccountId();
        return id ? dataStore.events(id) : [];
      },
      watch: (fn) => dataStore.onEvents((accountId) => accountId === currentAccountId() && fn()),
    },
  });
  // Candado de armado junto al nombre de la cuenta (dato de Miguel)
  createMiguelLock({
    accountNumber: () => {
      const id = currentAccountId();
      return (id && dataStore.account(id)?.accountNumber) || null;
    },
    configured: miguelConfigured,
    events: () => {
      const id = currentAccountId();
      return id ? dataStore.events(id) : [];
    },
  }).setEnabled(true);
  // En el celular, de Miguel solo las cámaras (por el intermediario de la app); ni pestaña ni mensajería
  const phone = matchMedia(MOBILE_QUERY).matches;
  miguelVideo.setEnabled(true);
  if (phone) installMiguelKeyMenu();
  miguelAccount.setEnabled(!phone);
  miguelChat.setEnabled(!phone);
  const indexFeature = createIndexFeature({ sip, repaint: () => schedule() });
  // Cierre rápido de las cuentas seleccionadas en el panel (Ctrl+clic en las tarjetas y Ctrl+Enter): ver close-selected.ts
  const closeSelected = createCloseSelected({
    call: createActionCaller(),
    byNumber: indexFeature.byNumber,
    toast,
    clearSelection: () => [...document.querySelectorAll<HTMLButtonElement>('button')].find((b) => !b.disabled && visible(b) && ownText(b) === 'Limpiar')?.click(),
  });
  // Rueda de cierre con plantillas («.» en la cuenta): ver close-wheel.ts
  const closeWheel = createCloseWheel({
    call: createActionCaller(),
    accountId: currentAccountId,
    accountName: (id) => dataStore.account(id)?.name,
    knownName: () => {
      const id = currentAccountId();
      return id ? dataStore.lastCalledName(id) : null;
    },
    findName: () => copyLastContact.resolve(),
    toast,
    onClosed: (id) => {
      mascot.cheer();
      round.forget(false, id);
    },
    // Después de cerrar, en el celular el panel ofrece «Siguiente» (la primera de Nuevas, como Bold Manitou; nunca la abre solo)
    navigate: (url) => {
      if (mobileMq.matches) sessionStorage.setItem('gv-mnext', String(Date.now()));
      spaNavigate(url);
    },
  });
  // Cartelito con el motivo de observación al pasar el mouse por una tarjeta de «En observación»: ver observation-tip.ts
  const observationTip = createObservationTip({ call: createActionCaller(), byNumber: indexFeature.byNumber });
  const interventionNotes = createInterventionNotes({ request: createApiRequester(10_000), interventionOf: (eventId) => dataStore.interventionOf(eventId) });
  // Mensajes de WhatsApp («,» en la cuenta): ver whatsapp-picker.ts
  const whatsapp = createWhatsappPicker({
    accountId: currentAccountId,
    account: (id) => {
      const a = dataStore.account(id);
      // «Alarma de»: calle y ciudad (la provincia sobra en el mensaje)
      return a ? { name: a.name, address: [a.address, a.city].filter(Boolean).join(', ') } : null;
    },
    events: (id) => dataStore.events(id),
    copy: (text) => copyText(text),
    toast,
  });
  // G + letra: ir a otra pantalla (ver shared/leader.ts)
  const leader = createLeader({
    enabled: leaderOn,
    blocked: () => modalOpen() || dialogOpen(),
    run: (command, event) => {
      runCommand(command, event);
      countUse(`leader:${command.kind}`);
    },
    toast,
  });
  const round = createCallRound({
    isCalling,
    accountId: currentAccountId,
    repaint: () => schedule(),
    // Botón «Automático / Manual» de la barra: alterna entre la ronda de siempre y la que sigue sola
    // El botón muestra lo que de verdad pasa: sin el interruptor «Ronda automática» de Opciones es Manual. Pasar a Automático
    // prende también ese interruptor (antes decía «Automático» con el interruptor apagado y no hacía nada)
    auto: {
      mode: () => (autoOn() ? autoMode() : 'off'),
      toggle: () => void writeSettings(autoOn() && autoMode() === 'live' ? { autoRoundMode: 'off' } : { autoRoundMode: 'live', autoRound: true }),
      armed: () => autoRound.armed(),
    },
    accountName: (id) => dataStore.account(id)?.name,
  });
  // «Volver a <cuenta>»: con una ronda en curso y el operador en otra pantalla (ver round-return.ts)
  const roundReturn = createRoundReturn({
    active: () => (keysOn() && roundOn() ? round.active() : null),
    currentAccountId,
    accountName: (id) => dataStore.account(id)?.name,
    isCalling,
    dismiss: () => round.dismiss(),
    say: toast,
  });
  const badges = createBadges();

  // Al cerrar la intervención la ronda de esa cuenta vuelve a cero, y se vuelve a lo que sigue: cierre masivo → «Limpiar
  // filtros»; cierre de un evento o «Dejar en observación» → «Volver a panel». La ronda se conserva hasta que la
  // intervención de verdad se cierra (resolución y categoría); «Dejar en observación» no la toca
  watchInterventionEnd((_bulk, kind, dialog) => {
    const id = currentAccountId();
    mascot.cheer();
    runAfterEnd(kind, dialog, {
      clearFilters: () => panel.clearFilters(),
      goBack,
      forgetRound: (all) => round.forget(all, all ? undefined : id),
    });
  });

  // ---------- Indicadores dentro de cada componente ----------

  /** Qué haría Ctrl+Enter ahora mismo (null = no interceptar). */
  const plan = (): Action | null => {
    // La decisión y su orden de prioridad están en ctrl-enter.ts (con su prueba); acá solo se le dice cómo leer la pantalla
    const action = planPrimary({
      dialogPrimary: () => !!dialogConfirm.primary(),
      calling: () => isCalling(),
      answer: () => !!findAnswer(),
      dialReady: () => {
        const input = dialInput();
        return !!input && document.activeElement === input && !!input.value.trim() && !!dialButtonFor(input);
      },
      panelActive: () => events.active(),
      editing: () => isEditable(document.activeElement),
      modal: () => modalOpen(),
      hasSelection: () => closeSelected.hasSelection(),
      bulkButton: () => !!panel.bulkButton(),
      closeButton: () => !!findCloseIntervention(),
      pageButton: () => !!findPagePrimary(),
    });
    return action;
  };

  /** Tildes, colores y barra de la ronda sobre «Contactos de emergencia» (no en el panel ni con un diálogo abierto). */
  const paintRound = (): void => {
    const listed = keysOn() && roundOn() && !events.active() ? findContacts() : [];
    round.paint(
      listed.map((c) => ({ name: c.name, button: c.button, card: c.card })),
      listed[0]?.heading ?? null,
    );
  };

  /** El botón al que apunta el Ctrl+Enter de ahora, según la acción. */
  const primaryTarget = (action: Action | null): HTMLElement | null | undefined => {
    switch (action) {
      case 'confirm':
        return dialogConfirm.primary();
      case 'hangup':
        return findHangup();
      case 'answer':
        return findAnswer();
      case 'dial':
        return dialButtonFor(dialInput()!);
      case 'bulk':
        return panel.bulkButton();
      case 'close':
        return findCloseIntervention();
      case 'page':
        return findPagePrimary();
      default:
        return null;
    }
  };

  const paint = (): void => {
    mediaBar.ensureMounted(); // la barra de arriba se redibuja con la pantalla: se vuelve a ubicar el reproductor
    indexFeature.paint(findAnswer() !== undefined);
    mascot.ensureMounted(); // la barra de arriba se redibuja con la pantalla
    mascot.sense({ calling: isCalling() }); // solo cambia la vincha: su vida sigue igual
    roundReturn.update();
    // Con un diálogo abierto no hay nada que indicar y escribir ahí dispara muchos cambios: no se toca el DOM
    if (dialogOpen()) {
      const wantedNow = new Map<Element, string>();
      if (keysOn()) {
        const main = dialogConfirm.primary();
        const out = dialogConfirm.dismissButton();
        if (main) wantedNow.set(main, 'Ctrl+Enter');
        if (out) wantedNow.set(out, 'Esc');
      }
      badges.syncDialog(wantedNow);
      callCard.update();
      return;
    }
    const wanted = new Map<Element, BadgeSpec>();
    if (keysOn()) {
      if (events.active()) {
        // Lista de eventos del panel: Alt+N abre el evento N (columna por columna)
        events.numbered().forEach((card, index) => {
          wanted.set(card.el, { text: String(index + 1), place: 'inside', altOnly: false, corner: true });
        });
        panel.filters().forEach((chip, index) => {
          wanted.set(chip, { text: `Alt+⇧${index + 1} · Alt+${FILTER_KEYS[index]}`, place: 'inside', altOnly: true });
        });
        const clear = panel.clearButton();
        if (clear && !modalOpen()) wanted.set(clear, { text: 'Esc', place: 'inside', altOnly: false });
      } else {
        for (const contact of visibleContacts()) {
          if (contact.position > MAX_SHORTCUT_DIGIT) continue;
          wanted.set(contact.badgeHost, { text: String(contact.position), place: 'before', altOnly: false });
        }
      }
      const back = currentAccountId() ? backButton() : null;
      if (back && !modalOpen()) wanted.set(back, { text: 'Esc', place: 'inside', altOnly: false });
      const target = primaryTarget(plan());
      if (target) wanted.set(target, { text: 'Ctrl+Enter', place: 'inside', altOnly: false });
      // El botón de colgar muestra su tecla propia (Ctrl+Enter ya no corta)
      const hang = isCalling() ? findHangup() : null;
      if (hang && hang !== target) wanted.set(hang, { text: 'Alt+Q', place: 'inside', altOnly: false });
    }
    badges.sync(wanted);
    events.refresh();
    callCard.update();
    callMute.update(isCalling());
    voice.update(isCalling() || round.active() !== null); // Meet/Discord en silencio mientras dura la ronda
    paintRound();
  };

  // Una sola lectura de los botones de la página por pasada (ver page.ts); con la pestaña oculta no se hace nada
  // (al volver a verla, el observador del DOM repinta)
  const decorate = guard('indicadores', (): void => {
    if (document.hidden) return;
    hideButton?.mount();
    mobilePanel?.mount();
    mobileAccount?.mount();
    page.snapshot(paint);
  });
  let hideButton: ReturnType<typeof installPanelHide> | undefined;
  let mobilePanel: ReturnType<typeof installMobilePanel> | undefined;
  let mobileAccount: ReturnType<typeof installMobileAccount> | undefined;

  let timer: number | undefined;
  const schedule = (): void => {
    if (timer !== undefined) return;
    timer = window.setTimeout(() => {
      timer = undefined;
      decorate();
    }, 80);
  };

  // ---------- Mantener Alt: ver los contactos ----------

  const cancelPeekTimer = (): void => {
    clearTimeout(peekTimer);
    peekTimer = undefined;
  };

  /**
   * Al mantener Alt, abre el menú "Llamar a…" para que se vean los contactos con su "Alt+N". Solo si la lista de contactos
   * no está ya a la vista, no hay llamada ni diálogo abierto, y el menú no lo abrió el usuario por su cuenta.
   */
  const openPeek = (): void => {
    peekTimer = undefined;
    const toggle = menuToggle();
    if (!keysOn() || !toggle || isCalling() || modalOpen() || findContacts().length > 0) return;
    if (toggle.getAttribute('aria-expanded') === 'true') return;
    toggle.click();
    peekOpened = true;
    schedule();
  };

  /** Al soltar Alt: cierra el menú si lo abrimos nosotros. Devuelve true si hizo algo. */
  const closePeek = (): boolean => {
    cancelPeekTimer();
    if (!peekOpened) return false;
    peekOpened = false;
    const toggle = menuToggle();
    if (toggle?.getAttribute('aria-expanded') === 'true') toggle.click(); // si ya se cerró (elegiste un contacto), no
    schedule();
    return true;
  };

  // ---------- Acciones ----------

  /** Alt+N en la lista de eventos del panel: abre el evento N (con una pausa para no abrir dos). */
  const openEvent = (position: number): void => {
    if (modalOpen()) return toast('Cerrá el menú o diálogo abierto para abrir un evento');
    if (Date.now() - lastOpenAt < LOCK_MS) return;
    lastOpenAt = Date.now();
    events.openNth(position);
  };

  // Llamar, cortar, cerrar y Ctrl+Enter: ver call-actions.ts (con su prueba)
  const calls = createCallActions({
    isCalling,
    modalOpen,
    findContacts,
    findMenuContacts,
    findHangup,
    callingFab,
    findAnswer,
    findCloseIntervention,
    dialInput,
    dialButtonFor,
    visible,
    ownText,
    menuToggleSelector: MENU_TOGGLE,
    fabOpenSelector: FAB_OPEN,
    toast,
    schedule: () => schedule(),
    sip,
    confirmDialog: () => dialogConfirm.confirm(),
    openCloseSelected: () => void closeSelected.open(),
    openBulk: () => void panel.openBulk(),
  });
  const { callContact, hangUp, runPrimary } = calls;

  /**
   * Alt+Enter: siguiente contacto de la ronda. Con una llamada en curso, la corta primero. Solo cuenta una llamada si de
   * verdad arrancó (si Gavriel no dejó llamar, el contacto sigue pendiente).
   */
  // La lógica (atada a la cuenta, con cuenta regresiva y Esc) está en round-next.ts, probada sin pantalla; acá solo se conecta
  const accountEntries = (): { name: string; callable: boolean }[] => {
    const id = currentAccountId();
    return (id ? [...(dataStore.account(id)?.contacts ?? [])].sort((a, b) => a.order - b.order) : []).map((c) => ({ name: c.name, callable: c.phone.trim().length > 0 }));
  };
  const roundNav = createRoundNext({
    currentAccountId,
    modalOpen,
    isCalling,
    hangUpDirect: () => sip.run('hangup'),
    hangUpUi: () => hangUp(),
    waitFor,
    sleep,
    toast,
    // En el celular Gavriel no dibuja la lista de contactos: la ronda se arma con los de la cuenta (y llama por el menú «Otros contactos»)
    peek: () => {
      const listed = findContacts();
      return listed.length > 0 ? round.peek(listed.map((c) => ({ name: c.name, button: c.button, card: c.card }))) : round.peekList(accountEntries());
    },
    commit: (position, number) => round.commit(position, number),
    callContact: async (position) => {
      roundCalling = true;
      try {
        return await callContact(position);
      } finally {
        roundCalling = false;
      }
    },
    remote: {
      account: () => round.roundAccount(),
      peek: () => round.peekRemote(),
      call: createRoundDialClient(),
      commit: (id, position, number) => round.commit(position, number, id),
    },
    disarmAuto: () => autoRound.disarm(), // autoRound se declara más abajo
    armAuto: (account) => armAuto(account),
    resetCallLock: () => calls.resetCallLock(),
    repaint: () => schedule(),
    pauseMs: ROUND_PAUSE_MS,
  });
  const roundNext = (reason?: string): Promise<void> => roundNav.next(reason);

  // Avance automático de la ronda (ver auto-round.ts): decide solo cuándo cortar y seguir; en modo prueba solo avisa
  let logQueue: Promise<unknown> = Promise.resolve();
  const autoRound = createAutoRound({
    sip,
    mode: () => autoMode(),
    ringTimeoutMs: () => autoSeconds() * 1000,
    accountId: currentAccountId,
    hangUp: async () => {
      if (isCalling()) await hangUp(); // si la llamada ya terminó, no se toca la interfaz
    },
    next: (why) => void roundNext(why),
    say: (message) => {
      toast(message);
      schedule(); // el botón de la barra deja de decir «mirando» si se desarmó
    },
    record: (entry) => {
      schedule();
      // Se guarda en el registro de Opciones (las últimas ROUND_LOG_MAX llamadas)
      // En fila: dos registros seguidos (apertura y cierre de la misma llamada) no se pisan al leer y escribir
      logQueue = logQueue
        .then(() => chrome.storage.local.get(ROUND_LOG_KEY))
        .then((saved) => chrome.storage.local.set({ [ROUND_LOG_KEY]: [...sanitizeLog(saved[ROUND_LOG_KEY]), entry].slice(-ROUND_LOG_MAX) }))
        .catch(() => {
          /* contexto invalidado */
        });
    },
  });

  /** Arma el piloto (la llamada de la ronda arrancó) y lo muestra en la barra. */
  const armAuto = (account?: string): void => {
    autoRound.arm(account);
    schedule();
  };

  // ---------- Teclado ----------

  /** Escribiendo (campo con foco), o con un menú o diálogo abierto: las teclas solas son de la página. */
  const typing = (event: KeyboardEvent): boolean =>
    isEditable(event.target) || isEditable(document.activeElement) || modalOpen() || dialogOpen();

  const consume = (event: KeyboardEvent): void => {
    event.preventDefault();
    event.stopPropagation();
  };

  // Qué comando es cada tecla lo decide la tabla pura de shared/key-map.ts; acá solo si aplica y qué se hace
  // En el celular los atajos de teclado están apagados del todo (se usan los gestos y los botones)
  const mobileMq = window.matchMedia(MOBILE_QUERY);
  const onKeyDown = guard('teclado', (event: KeyboardEvent): void => {
    if (mobileMq.matches) return; // en el celular no hay atajos de teclado: ni los de fábrica, ni los propios, ni la tecla líder
    // Cualquier otra tecla junto con Alt (Alt+Tab, Alt+←…) no es "mantener Alt"
    if (event.key !== 'Alt') cancelPeekTimer();
    if (miguelChat.onKey(event)) return; // Esc con la Mensajería abierta: la cierra y no vuelve al panel
    if (miguelVideo.isOpen() && miguelVideo.onKey(event)) return; // pared de cámaras abierta: F, Esc y 1–9 son de ella
    if (!keysOn() || event.isComposing || event.repeat || event.metaKey) return;
    if (keyboard.onKey(event)) return; // Enter/Espacio sobre algo que hicimos enfocable con Tab
    if (miguelVideo.onKey(event)) return; // F en la cuenta: pared de cámaras de Miguel (o «Ver cámaras» de Gavriel)
    // Con la ventana del cierre rápido abierta, Ctrl+Enter y Esc son de ella y de nadie más
    if (closeSelected.onKey(event)) return;
    if (closeWheel.onKey(event)) return;
    if (whatsapp.onKey(event)) return;
    if (leader.onKey(event)) return;
    const resolved = resolveKey(customKeys, keyOf(event), classifyKey);
    if (!resolved) return;
    const { command } = resolved;
    // Atajo propio sin Alt ni Ctrl: como las letras solas, nunca mientras se escribe
    if (resolved.custom && needsOutsideField(resolved.custom) && typing(event)) return;
    runCommand(command, event);
    // Se cuenta solo si el atajo actuó (consumió la tecla); copiar el nombre y mantener Alt no la consumen a propósito
    if (event.defaultPrevented || ((command.kind === 'copyLastContact' || command.kind === 'altHold') && currentAccountId())) {
      countUse(
        command.kind === 'arrow' && command.letter
          ? 'arrow:letter'
          : ('bare' in command && command.bare) || (command.kind === 'dialDigit' && !dialInput())
            ? `${command.kind}:key`
            : command.kind,
      );
    }
  });

  // Botones del mouse asignados por el usuario (rueda, atrás, adelante): el clic principal y el derecho nunca se toman
  const onMouseButton = guard('mouse-atajo', (event: MouseEvent): void => {
    if (!keysOn()) return;
    const b = bindingOfMouse(event);
    const action = b ? customActionFor(customKeys, b) : null;
    if (!action) return;
    event.preventDefault(); // que «atrás» no navegue ni la rueda abra el desplazamiento automático
    event.stopPropagation();
    if (event.type !== 'mousedown') return; // mouseup/auxclick: solo se frena, la acción ya corrió en mousedown
    const proxy = new KeyboardEvent('keydown', { cancelable: true });
    runCommand(ACTIONS[action].command, proxy);
    if (proxy.defaultPrevented) countUse(`${action}:mouse`);
  });
  for (const type of ['mousedown', 'mouseup', 'auxclick'] as const) window.addEventListener(type, onMouseButton, true);

  const filterBy = (position: number | null): void => {
    if (!position || !events.active()) return;
    if (modalOpen()) toast('Cerrá el menú o diálogo abierto para filtrar');
    else if (!panel.toggleFilter(position)) toast(`No hay filtro ${position}`);
  };

  function runCommand(command: KeyCommand, event: KeyboardEvent): void {
    switch (command.kind) {
      // Ctrl + Espacio: pausa o reanuda Spotify / YouTube Music, siempre (también escribiendo o con un diálogo abierto)
      case 'media':
        consume(event);
        if (!mediaBar.togglePlayback()) toast('No hay Spotify ni YouTube Music abiertos');
        return;
      // Softphone abierto: los números van al campo «Número…» aunque no esté enfocado
      case 'dialDigit': {
        const input = dialInput();
        if (input && visible(input) && !isEditable(event.target) && !modalOpen() && document.activeElement !== input) {
          consume(event);
          typeDigit(input, command.digit);
          return;
        }
        // Número solo, fuera de un campo y sin el marcador a la vista: en el panel abre el evento N, en la cuenta llama al contacto N
        const n = Number(command.digit);
        if (n < 1 || typing(event)) return;
        if (events.active()) {
          consume(event);
          openEvent(n);
        } else if (currentAccountId()) {
          consume(event);
          void callContact(n);
        }
        return;
      }
      // Alt + Shift solos, en una cuenta: copia el nombre del último contacto. Sin consumir: el sistema la usa para el idioma
      case 'copyLastContact':
        if (command.bare) {
          if (!currentAccountId() || typing(event)) return;
          consume(event);
          void copyLastContact();
          return;
        }
        if (currentAccountId()) {
          void copyLastContact();
          // Alt+Shift cambia el idioma del teclado en Windows: el atajo nuevo es N (Alt+Shift sigue andando)
          if ((event.key === 'Shift' || event.key === 'Alt') && !altShiftHinted && Date.now() < ALT_SHIFT_HINT_UNTIL) {
            altShiftHinted = true;
            window.setTimeout(() => toast('Nuevo: N copia el nombre (Alt+Shift cambia el idioma en Windows)'), 1600);
          }
        }
        return;
      // Flechas sobre los eventos del panel (escribiendo en un campo o dentro de un menú no son nuestras)
      case 'arrow':
        // H/J/K/L: solo fuera de un campo (escribiendo son letras)
        if (command.letter && (isEditable(event.target) || isEditable(document.activeElement))) return;
        if (events.active() && !modalOpen() && !ownsArrowKeys(event.target) && events.move(command.key)) consume(event);
        return;
      // Alt + Shift + N o Alt + Q…P: filtro N por tipo de evento (en el panel)
      case 'filter':
        if (command.letter && isEditable(event.target)) return;
        if (command.position && events.active()) consume(event);
        filterBy(command.position);
        return;
      // Mantener Alt solo: indicadores Alt+N y, tras un instante, el menú de contactos
      case 'altHold':
        root.setAttribute(ALT_ATTR, '');
        peekTimer = window.setTimeout(openPeek, PEEK_DELAY_MS);
        return;
      // Alt + C en una cuenta: «Estimado/a cliente» + nombre y dirección
      case 'copyClient':
        if (command.bare && typing(event)) return;
        if (currentAccountId()) {
          consume(event);
          void copyClientMessage();
        }
        return;
      // Alt + M durante una llamada: silenciar o reactivar el micrófono
      case 'voiceMic':
      case 'voiceDeafen':
      case 'voiceCam':
        if (voice.toggle(command.kind === 'voiceMic' ? 'mic' : command.kind === 'voiceDeafen' ? 'deafen' : 'cam')) consume(event);
        return;
      case 'mute':
        if (isCalling() && !(command.bare && typing(event))) {
          consume(event);
          void callMute.toggle();
        }
        return;
      // Alt + Enter: siguiente de la ronda (en una cuenta, o desde cualquier pantalla con una ronda en marcha)
      case 'roundNext':
        if (roundOn() && (currentAccountId() || round.roundAccount())) {
          consume(event);
          void roundNext();
        }
        return;
      case 'altDigit':
        consume(event);
        if (events.active()) openEvent(command.position);
        else void callContact(command.position);
        return;
      case 'enter': {
        // Solo abre si el foco está en la tarjeta marcada (no si estás en un botón o campo)
        const onMarkedCard = event.target === document.body || (event.target instanceof Element && event.target.hasAttribute(FOCUS_ATTR));
        if (events.active() && !modalOpen() && events.hasFocus() && onMarkedCard && events.openFocused()) {
          consume(event);
          return;
        }
        // En la cuenta, con el foco en la página (no en un botón, enlace ni campo), sin diálogo y sin llamada en curso:
        // arranca la ronda (o sigue con el siguiente), igual que Alt+Enter. En llamada no hace nada: nunca llama dos veces.
        if (event.target === document.body && roundOn() && currentAccountId() && !dialogOpen() && !modalOpen() && !isCalling() && !roundNav.countdownActive()) {
          consume(event);
          void roundNext();
        }
        return;
      }
      case 'escape':
        // Durante la cuenta regresiva de la ronda: la cancela y nada más
        if (roundNav.countdownActive()) {
          roundNav.cancelCountdown();
          consume(event);
        } else if (dialogOpen()) {
          // Esc en un diálogo = su botón de salida («Cancelar»); si no tiene, Radix lo cierra solo
          if (dialogConfirm.dismiss()) consume(event);
        } else if (events.hasFocus()) events.clear(); // sin consumir: Gavriel también la usa
        else if (events.active() && !modalOpen() && !isEditable(event.target) && panel.clearFilters()) consume(event);
        else if (canGoBack(event.target)) {
          consume(event);
          backButton()?.click();
        }
        return;
      // «.» solo, dentro de una cuenta y sin escribir en un campo ni tener un diálogo abierto: la rueda de cierre con plantillas
      case 'closeWheel':
        if (currentAccountId() && !isEditable(event.target) && !dialogOpen()) {
          consume(event);
          closeWheel.open();
        }
        return;
      // «,» en la cuenta, fuera de un campo y sin diálogo: mensajes de WhatsApp listos para copiar
      case 'softphone':
      case 'prioHigh':
      case 'prioMedium':
      case 'prioLow': {
        if (typing(event) || dialogOpen()) return;
        const target = PRESS_TARGETS[command.kind];
        const button = document.querySelector<HTMLElement>(target.selector);
        consume(event);
        if (button) activate(button);
        else toast(`${target.name}: no está en esta pantalla`);
        return;
      }
      case 'whatsapp':
        if (currentAccountId() && !isEditable(event.target) && !dialogOpen()) {
          consume(event);
          whatsapp.open();
        }
        return;
      case 'ctrlEnter': {
        const action = plan();
        if (action === 'page') {
          consume(event);
          findPagePrimary()?.click();
          return;
        }
        if (action === 'hangupHint') {
          consume(event); // no corta: solo recuerda la tecla
          toast('Ctrl+Enter ya no corta: para cortar, Alt+Q');
          return;
        }
        if (action) {
          consume(event);
          runPrimary(action);
        }
        return;
      }
      // «?» fuera de un campo: Ajustes › Atajos en otra pestaña (la de Gavriel no se toca)
      case 'help':
        if (!isEditable(event.target) && !dialogOpen()) {
          consume(event);
          void chrome.runtime.sendMessage({ type: 'gv-open-shortcuts' }).catch(() => toast('Recargá la página para abrir los atajos'));
        }
        return;
      // «/»: foco en el buscador de la pantalla (el de Gavriel; en la lista de cuentas, «Búsqueda general»)
      case 'focusSearch': {
        if (isEditable(event.target) || dialogOpen()) return;
        const box = findSearchBox();
        consume(event);
        if (!box) return toast('No hay buscador en esta pantalla');
        box.focus();
        box.select();
        return;
      }
      // G + letra: otra pantalla sin recargar (la página no se recarga: no corta llamadas ni rondas)
      case 'goto':
        consume(event);
        if (location.pathname !== command.path) spaNavigate(command.path);
        return;
      // (sin tecla propia desde v0.91: queda para el futuro) la pestaña N de la cuenta (Eventos, Contactos…), con foco en ella para seguir con las flechas
      // «T» / Shift+T: pestaña siguiente / anterior de la cuenta
      case 'nextTab': {
        if (!currentAccountId() || typing(event)) return;
        const tabs = [...document.querySelectorAll<HTMLElement>('[role="tablist"] [role="tab"]')].filter((t) => t.offsetParent !== null);
        if (tabs.length === 0) return;
        consume(event);
        const at = tabs.findIndex((t) => t.getAttribute('aria-selected') === 'true');
        const tab = tabs[(at + (command.back ? -1 : 1) + tabs.length) % tabs.length]!;
        tab.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }));
        tab.focus({ preventScroll: true });
        return;
      }
      case 'accountTab': {
        const tabs = [...document.querySelectorAll<HTMLElement>('[role="tablist"] [role="tab"]')].filter((t) => t.offsetParent !== null);
        const tab = tabs[command.position - 1];
        consume(event);
        if (!tab) {
          toast(`No hay pestaña ${command.position}`);
          return;
        }
        tab.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }));
        tab.focus({ preventScroll: true });
        return;
      }
      case 'hangup': {
        // Alt+Q corta siempre que haya llamada, aunque estés escribiendo (es la única tecla que corta)
        if (!isCalling()) return;
        consume(event);
        calls.markHangupShown();
        runPrimary('hangup');
        return;
      }
    }
  }

  const onKeyUp = guard('teclado', (event: KeyboardEvent): void => {
    if (event.key !== 'Alt') return;
    root.removeAttribute(ALT_ATTR); // se ocultan los indicadores Alt+N
    // preventDefault evita que Windows/Chrome le den foco a su menú al soltar Alt
    if (closePeek()) event.preventDefault();
  });

  window.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('keyup', onKeyUp, true);
  window.addEventListener('blur', () => {
    // Alt+Tab: se pierde el keyup
    root.removeAttribute(ALT_ATTR);
    leader.cancel();
    void closePeek();
  });
  // Si usás el mouse, la marca del teclado ya no tiene sentido
  // (con Shift no: la marca sirve de ancla para el Shift+clic de panel-select.ts, que la lee en el clic)
  document.addEventListener('pointerdown', (event) => event.shiftKey || events.clear(), true);
  // Shift+clic y Ctrl+Shift+clic en las tarjetas del panel: selección por rango (ver panel-select.ts)
  installPanelSelect({ enabled: () => keysOn() && events.active(), cards: () => events.cards(), focusedKey: () => events.focusedKey(), toast });

  // ---------- Ajustes e inicio ----------

  // Lo que depende de varios ajustes mira todos juntos (watchSettings): el orden de llegada ya no importa
  watchSettings(['autoCameras'], (s) => miguelVideo.setAutoShow(s.autoCameras));
  watchSettings(['shortcutsEnabled', 'callRound'], (s) => {
    round.setEnabled(s.shortcutsEnabled && s.callRound);
    voice.setRoundDeafen(s.voiceRoundDeafen);
    if (!s.shortcutsEnabled) {
      root.removeAttribute(ALT_ATTR);
      events.clear();
      closePeek();
    }
    // Habilita el puente de la llamada desde cualquier pantalla (round-dial.ts, mundo MAIN) solo con la ronda prendida
    root.toggleAttribute(ROUND_DIAL_ATTR, s.callRound);
    schedule();
  });
  watchSettings(['autoRound', 'autoRoundMode'], (s) => {
    autoRound.setEnabled(s.autoRound);
    if (s.autoRoundMode === 'off') autoRound.disarm();
    schedule(); // repinta el botón de la barra
  });
  bindSettings({
    showCallCard: (value) => callCard.setEnabled(value),
    mediaPlayer: (value) => mediaBar.setEnabled(value && !phone), // sin reproductor de música en el celular
    accountIndex: (value) => indexFeature.setEnabled(value),
    mascot: (value) => mascot.setEnabled(value && !mobileMq.matches), // en el celular no hay mascota
    closeSelected: (value) => closeSelected.setEnabled(value),
    closeWheel: (value) => closeWheel.setEnabled(value),
    observationTip: (value) => observationTip.setEnabled(value && !phone), // cartel al pasar el mouse: en el celular no hay mouse (ni sus pedidos)
    interventionNotes: (value) => interventionNotes.setEnabled(value),
    whatsappPicker: (value) => whatsapp.setEnabled(value),
  });

  installKeyHighlight(); // valor de Clave y Contraclave en blanco (la etiqueta queda gris)
  installArrowPaste(); // pegar el nombre del último contacto en la resolución agrega « →»
  const start = (): void => {
    watchDom(decorate, { delayMs: 150, fallbackMs: 1500, name: 'indicadores' });
    hideButton = installPanelHide();
    mobilePanel = installMobilePanel(window, {
      // Deslizar una tarjeta a la izquierda (celular): la rueda de cierre de esa cuenta, con las mismas operaciones de siempre
      onSwipeClose: (card) => {
        const number = cardNumber(card);
        const account = number ? indexFeature.byNumber(number) : null;
        if (!account) return toast('No encontré esa cuenta en el índice: abrila y usá «.»');
        closeWheel.open({ id: account.id, name: account.name });
      },
      // Cuentas seleccionadas con el dedo: la misma ventana del cierre rápido (categoría y resolución a elección; nada se cierra sin ella)
      onCloseSelection: () => void closeSelected.open(),
      // Deslizar a la derecha: la misma «Poner en observación» de la rueda (misma escritura, ya autorizada), para esa cuenta
      onSwipeObserve: (card) => {
        const number = cardNumber(card);
        const account = number ? indexFeature.byNumber(number) : null;
        if (!account) return toast('No encontré esa cuenta en el índice: abrila y usá «Poner en observación»');
        void observeAccount(createActionCaller(), { id: account.id, number: number ?? '', name: account.name }).then((result) =>
          toast(result === true ? `${account.name}: en observación` : result),
        );
      },
    });
    mobilePanel.mount();
    // Los gestos no se ven: la primera vez en el celular se explican una sola vez
    try {
      if (mobileMq.matches && !localStorage.getItem('gv-mobile-hint')) {
        localStorage.setItem('gv-mobile-hint', '1');
        window.setTimeout(() => toast('Deslizá una alarma a la izquierda para cerrarla'), 1500);
      }
    } catch {
      /* sin almacenamiento: no se muestra */
    }
    // Barra Llamar / Cámaras / WhatsApp / Cerrar en la cuenta (celular): las mismas acciones de Llamar, F, «,» y «.»
    mobileAccount = installMobileAccount({
      accountId: currentAccountId,
      account: (id) => dataStore.account(id),
      lastCalled: (id) => dataStore.lastCalledName(id),
      summary: createAccountSummaryClient(),
      mute: { toggle: () => callMute.toggle(), isMuted: () => callMute.isMuted() },
      callContact: (position) => void callContact(position),
      // Lo mismo que Alt+Enter: arranca la ronda o sigue con el siguiente
      roundNext: () => (roundOn() ? void roundNext() : toast('La ronda de llamados está apagada en Ajustes')),
      // Rojo de la barra de la ronda: corta y deja la ronda donde estaba (nadie más suena hasta «Siguiente»)
      roundStop: () => {
        roundNav.cancelCountdown();
        if (isCalling()) void hangUp();
      },
      countdown: () => roundNav.countdownActive(),
      // Tilde de cada contacto: el mismo de la ronda de escritorio (la casilla de su tarjeta)
      round: {
        status: (position) => (roundOn() ? round.statusList(accountEntries())[position - 1] ?? null : null),
        toggle: (position) => round.toggleAt(accountEntries(), position - 1),
      },
      isCalling,
      hangUp: () => void hangUp(),
      cameras: () => {
        // Celular sin clave de Miguel: la app pide la clave en su ventana nativa (la página nunca la ve)
        const proxy = asRecord((globalThis as { __gvMiguel?: unknown }).__gvMiguel);
        const host = (globalThis as { ReactNativeWebView?: { postMessage: (m: string) => void } }).ReactNativeWebView;
        if (proxy && proxy.ready !== true && host) {
          host.postMessage(JSON.stringify({ type: 'miguel-setup' }));
          return true;
        }
        return miguelVideo.openCameras();
      },
      // Celular: el ícono siempre (sin clave de Miguel es el camino para cargarla)
      hasCameras: () => (mobileMq.matches ? undefined : miguelVideo.hasCameras()),
      // «Poner en observación» (celular): la misma acción de arrastrar la tarjeta a esa columna; solo con una intervención en curso
      observe: (comment) => {
        const id = currentAccountId();
        if (!id) return;
        void observeAccount(createActionCaller(), { id, number: '', name: dataStore.account(id)?.name ?? '' }, comment).then((result) => {
          if (result !== true) return toast(result);
          closeWheel.close();
          toast('Pasada a observación');
          try {
            sessionStorage.setItem('gv-mobile-tab', '2'); // En observación... el panel recuerda la sección
          } catch {
            /* sin almacenamiento */
          }
          spaNavigate('/monitoring-panel');
        });
      },
      whatsapp: () => whatsapp.open(),
      close: () => closeWheel.open(),
      toast,
    });
    mobileAccount.mount();
    // Botón «atrás» del teléfono (la app lo manda como evento): primero se cierra lo que esté encima, de adentro hacia afuera;
    // solo si no hay nada abierto responde '0' y la app vuelve a la pantalla anterior (o sale)
    document.addEventListener('gv-back', () => {
      const esc = (): KeyboardEvent => new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
      const overlay = [...document.querySelectorAll<HTMLElement>('[role="dialog"], [role="menu"], [role="listbox"]')].find(
        (el) => visible(el) && getComputedStyle(el.closest<HTMLElement>('.gv-scope.fixed') ?? el).opacity !== '0' && !el.closest('.gv-closesel, .gv-wheel'),
      );
      const wheel = document.querySelector<HTMLElement>('.gv-wheel');
      const used =
        (closeSelected.isOpen() && closeSelected.onKey(esc())) ||
        (!!wheel && (wheel.click(), true)) ||
        (miguelVideo.isOpen() && miguelVideo.onKey(esc())) ||
        miguelChat.onKey(esc()) ||
        (!!overlay && (overlay.dispatchEvent(esc()) || (document.activeElement ?? document.body).dispatchEvent(esc()), true)) ||
        !!mobileAccount?.back() ||
        !!mobilePanel?.back();
      document.documentElement.setAttribute(ATTR.backUsed, used ? '1' : '0');
    });
    document.addEventListener('focusin', (event) => {
      if (!isEditable(event.target)) schedule(); // enfocar un campo de texto no cambia ningún indicador
    });
    document.addEventListener('input', (event) => {
      if (event.target === dialInput()) schedule(); // solo el campo del marcador cambia qué hace Ctrl+Enter
    });
    window.addEventListener('resize', schedule);
  };
  if (document.body) start();
  else document.addEventListener('DOMContentLoaded', start);
}

if (!window.__gvShortcuts) {
  window.__gvShortcuts = true;
  main();
}
