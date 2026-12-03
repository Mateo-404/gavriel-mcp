import { beforeEach, describe, expect, test } from 'bun:test';
import { ANSWER_GUARD_MS, LOCK_MS, type CallActionsDeps, createCallActions } from '../../src/content/call-actions';
import type { Contact } from '../../src/content/page';

/** Acciones de llamada con una pantalla mínima: lo que importa es que nunca llame de más ni atienda por error. */
let calling = false;
let modal = false;
let clock = 1_000_000;
let listed: Contact[] = [];
let menu: Contact[] = [];
let hangupButton: HTMLButtonElement | undefined;
let sipOk = true;
let log: string[] = [];

const contact = (position: number, name: string, disabled = false): Contact => {
  const button = document.createElement('button');
  button.disabled = disabled;
  button.addEventListener('click', () => log.push(`click:${name}`));
  document.body.append(button);
  return { position, name, button, badgeHost: button, card: button };
};

function make(over: Partial<CallActionsDeps> = {}) {
  return createCallActions({
    isCalling: () => calling,
    modalOpen: () => modal,
    findContacts: () => listed,
    findMenuContacts: () => menu,
    findHangup: () => hangupButton,
    callingFab: () => undefined,
    findAnswer: () => undefined,
    findCloseIntervention: () => undefined,
    dialInput: () => null,
    dialButtonFor: () => null,
    visible: () => true,
    ownText: (el) => el.textContent?.trim() ?? '',
    menuToggleSelector: '#toggle',
    fabOpenSelector: '#fab',
    toast: (m) => log.push(`toast:${m}`),
    schedule: () => {},
    sip: { run: async (a) => (log.push(`sip:${a}`), sipOk) },
    confirmDialog: () => log.push('confirm'),
    openCloseSelected: () => log.push('closeSelected'),
    openBulk: () => log.push('bulk'),
    now: () => clock,
    ...over,
  });
}

beforeEach(() => {
  document.body.innerHTML = '';
  calling = false;
  modal = false;
  clock += 10 * LOCK_MS;
  listed = [];
  menu = [];
  hangupButton = undefined;
  sipOk = true;
  log = [];
});

describe('llamar a un contacto', () => {
  test('llama con el botón real del contacto y bloquea una segunda llamada durante 1,5 s', async () => {
    const calls = make();
    listed = [contact(1, 'Ana'), contact(2, 'Beto')];
    expect(await calls.callContact(2)).toBe(true);
    expect(await calls.callContact(1)).toBe(false);
    clock += LOCK_MS;
    expect(await calls.callContact(1)).toBe(true);
    expect(log.filter((l) => l.startsWith('click:'))).toEqual(['click:Beto', 'click:Ana']);
  });

  test('la ronda puede saltear el bloqueo (ya cortó la anterior)', async () => {
    const calls = make();
    listed = [contact(1, 'Ana'), contact(2, 'Beto')];
    await calls.callContact(1);
    calls.resetCallLock();
    expect(await calls.callContact(2)).toBe(true);
  });

  test('nunca llama con una llamada en curso, con un diálogo abierto, a uno sin teléfono o a un número que no existe', async () => {
    const calls = make();
    listed = [contact(1, 'Ana'), contact(2, 'Sin tel', true)];
    calling = true;
    expect(await calls.callContact(1)).toBe(false);
    calling = false;
    modal = true;
    expect(await calls.callContact(1)).toBe(false);
    modal = false;
    expect(await calls.callContact(2)).toBe(false);
    expect(await calls.callContact(7)).toBe(false);
    expect(log.some((l) => l.startsWith('click:'))).toBe(false);
  });

  test('sin la lista a la vista usa el menú «Llamar a…» y lo deja cerrado', async () => {
    const calls = make();
    const toggle = document.createElement('button');
    toggle.id = 'toggle';
    toggle.setAttribute('aria-expanded', 'false');
    toggle.addEventListener('click', () => {
      const open = toggle.getAttribute('aria-expanded') === 'true';
      toggle.setAttribute('aria-expanded', String(!open));
      menu = open ? [] : [contact(1, 'Ana')];
    });
    document.body.append(toggle);
    expect(await calls.callContact(1)).toBe(true);
    expect(log).toContain('click:Ana');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
  });

  test('si el menú no aparece, no llama a nadie', async () => {
    const calls = make();
    const toggle = document.createElement('button');
    toggle.id = 'toggle';
    document.body.append(toggle);
    expect(await calls.callContact(1)).toBe(false);
    expect(log.some((l) => l.startsWith('click:'))).toBe(false);
  });
});

describe('Ctrl+Enter', () => {
  test('cortar usa primero el softphone; si no puede y sigue la llamada, el botón de colgar', async () => {
    const calls = make();
    calling = true;
    calls.runPrimary('hangup');
    await Promise.resolve();
    expect(log).toEqual(['sip:hangup', 'toast:Llamada cortada']);
    log = [];
    sipOk = false;
    hangupButton = document.createElement('button');
    hangupButton.addEventListener('click', () => log.push('click:colgar'));
    calls.runPrimary('hangup');
    await new Promise((r) => setTimeout(r, 10));
    expect(log).toEqual(['sip:hangup', 'toast:Cortando llamada…', 'click:colgar']);
  });

  test('una entrante justo después de que Ctrl+Enter era «cortar» no se atiende con esa pulsación', async () => {
    const calls = make();
    calls.markHangupShown();
    calls.runPrimary('answer');
    expect(log).toEqual(['toast:Entró una llamada: Ctrl+Enter de nuevo para atender']);
    calls.runPrimary('answer');
    await Promise.resolve();
    expect(log).toContain('sip:answer');
    log = [];
    calls.markHangupShown();
    clock += ANSWER_GUARD_MS;
    calls.runPrimary('answer');
    expect(log).toEqual(['sip:answer']);
  });

  test('confirmar, cierre rápido y masivo pasan a quien corresponde', () => {
    const calls = make();
    calls.runPrimary('confirm');
    calls.runPrimary('closeSelected');
    calls.runPrimary('bulk');
    expect(log).toEqual(['confirm', 'closeSelected', 'toast:Procesar masivo: escribí el motivo', 'bulk']);
  });
});
