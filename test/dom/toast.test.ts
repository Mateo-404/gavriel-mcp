import { expect, test } from 'bun:test';
import { createToast } from '../../src/content/toast';

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

test('el aviso se muestra, se reutiliza un solo elemento y se oculta solo', async () => {
  document.body.innerHTML = '';
  const toast = createToast(document, 30);
  toast('Hola');
  const el = document.querySelector('.gv-toast') as HTMLElement;
  expect(el.textContent).toBe('Hola');
  expect(el.classList.contains('gv-show')).toBe(true);
  expect(el.getAttribute('role')).toBe('status');
  toast('Otro'); // el mismo elemento, con el texto nuevo
  expect(document.querySelectorAll('.gv-toast')).toHaveLength(1);
  expect(el.textContent).toBe('Otro');
  await wait(60);
  expect(el.classList.contains('gv-show')).toBe(false);
});

test('si la página saca el aviso del documento, el siguiente lo vuelve a poner', () => {
  document.body.innerHTML = '';
  const toast = createToast(document, 30);
  toast('Uno');
  document.body.innerHTML = '<p>la página redibujó el body</p>'; // el aviso ya no está
  expect(document.querySelector('.gv-toast')).toBeNull();
  toast('Dos');
  expect(document.querySelector('.gv-toast')?.textContent).toBe('Dos');
});
