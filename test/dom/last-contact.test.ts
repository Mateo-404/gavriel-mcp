import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { createLastContact, installArrowPaste, lastCopiedName, withArrow } from '../../src/content/last-contact';

const copied: string[] = [];
const toasts: string[] = [];
let off: () => void = () => {};

/** Un pegado como el del navegador: con el texto del portapapeles y sobre el elemento dado. */
function paste(target: HTMLElement, text: string): { prevented: boolean } {
  const event = new Event('paste', { bubbles: true, cancelable: true }) as Event & { clipboardData?: unknown };
  event.clipboardData = { getData: () => text };
  target.dispatchEvent(event);
  return { prevented: event.defaultPrevented };
}

beforeEach(() => {
  copied.length = 0;
  toasts.length = 0;
  document.body.innerHTML = '';
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (t: string) => void copied.push(t) }, configurable: true });
  off = installArrowPaste();
});
afterEach(() => off());

const dialogArea = (): HTMLTextAreaElement => {
  document.body.innerHTML = '<div role="dialog" data-slot="dialog-content"><textarea></textarea></div>';
  return document.querySelector('textarea')!;
};

describe('copiar el último contacto', () => {
  test('al portapapeles va SOLO el nombre, sin flecha', async () => {
    const copy = createLastContact({ visible: () => true, toast: (m) => toasts.push(m), known: () => 'Carlos Ficticio' });
    await copy();
    expect(copied).toEqual(['Carlos Ficticio']);
    expect(toasts).toEqual(['Copiado: Carlos Ficticio']);
    expect(lastCopiedName()).toBe('Carlos Ficticio');
  });

  test('al pegar ese nombre en la resolución de un diálogo, queda «Nombre →»', () => {
    const area = dialogArea();
    area.value = 'Llamé a ';
    area.setSelectionRange(area.value.length, area.value.length);
    let inserted = '';
    (document as unknown as { execCommand: (c: string, s: boolean, v: string) => boolean }).execCommand = (_c, _s, v) => {
      inserted = v;
      area.value += v;
      return true;
    };
    expect(paste(area, 'Carlos Ficticio').prevented).toBe(true);
    expect(inserted).toBe(withArrow('Carlos Ficticio'));
    expect(area.value).toBe('Llamé a Carlos Ficticio →');
  });

  test('con otro texto, o fuera de un diálogo, o en otro tipo de campo, el pegado no se toca', () => {
    const area = dialogArea();
    expect(paste(area, 'otra cosa').prevented).toBe(false);
    document.body.innerHTML = '<textarea></textarea><input type="text">';
    expect(paste(document.querySelector('textarea')!, 'Carlos Ficticio').prevented).toBe(false);
    expect(paste(document.querySelector('input')!, 'Carlos Ficticio').prevented).toBe(false);
  });
});
