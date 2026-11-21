import { describe, expect, test } from 'bun:test';
import { createLastContact, withArrow } from '../../src/content/last-contact';

describe('copiar el último contacto', () => {
  test('el nombre queda con un espacio y una flecha al final', () => {
    expect(withArrow('Carlos Ficticio')).toBe('Carlos Ficticio →');
    expect(withArrow('Ana')).toBe('Ana →');
  });

  test('por el camino rápido copia «Nombre →» y lo avisa', async () => {
    const copied: string[] = [];
    const toasts: string[] = [];
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (t: string) => void copied.push(t) }, configurable: true });
    const copy = createLastContact({ visible: () => true, toast: (m) => toasts.push(m), known: () => 'Carlos Ficticio' });
    await copy();
    expect(copied).toEqual(['Carlos Ficticio →']);
    expect(toasts).toEqual(['Copiado: Carlos Ficticio →']);
  });
});
