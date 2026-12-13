import { afterEach, describe, expect, test } from 'bun:test';
import type { AccountEvent } from '../../src/shared/account-events';
import { createWhatsappPicker, PICKER_CLASS } from '../../src/content/whatsapp-picker';
import { createDataStore } from '../../src/content/data-store';
import { TAP_EVENT } from '../../src/shared/constants';
import { until } from '../until';

const NOW = Date.parse('2026-12-10T12:00:00Z');
const key = (k: string, code = k): KeyboardEvent => new KeyboardEvent('keydown', { key: k, code, bubbles: true, cancelable: true });

function setup(events: AccountEvent[], account: { name: string; address: string } | null = { name: 'FICTICIO JUAN', address: 'CALLE INVENTADA 200, RAFAELA' }) {
  const copied: string[] = [];
  const toasts: string[] = [];
  const picker = createWhatsappPicker({
    accountId: () => 'acc1',
    account: () => account,
    events: () => events,
    copy: async (text) => (copied.push(text), true),
    toast: (t) => toasts.push(t),
    now: () => NOW,
  });
  return { picker, copied, toasts };
}

const items = (): string[] => [...document.querySelectorAll('.gv-wa-item .gv-wa-label')].map((e) => e.textContent ?? '');

describe('mensajes de WhatsApp («,»)', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  test('sugiere arriba lo de los eventos, muestra el texto completo y 1 lo copia', async () => {
    const { picker, copied, toasts } = setup([
      { id: '', interventionId: '', type: 'BUR', code: 'E130', status: 'attending', zone: { code: '6', name: 'Escalera' }, ref: '6', user: '', device: '', at: NOW - 60_000 },
      { id: '', interventionId: '', type: 'POW', code: 'E301', status: 'pending', zone: null, ref: '', user: '', device: '', at: NOW - 120_000 },
    ]);
    picker.open();
    expect(document.querySelector(`.${PICKER_CLASS}`)).not.toBeNull();
    expect(items().slice(0, 2)).toEqual(['bur', 'pow']);
    expect(items()).toHaveLength(10);
    expect(document.querySelector('.gv-wa-sec')?.textContent).toBe('Sugeridos por los eventos');
    // La vista previa se ve como en WhatsApp (negrita sin asteriscos); lo copiado lleva los símbolos (ver más abajo)
    const preview = document.querySelector('.gv-wa-preview')!;
    expect(preview.textContent).toContain('* Zona 6: Escalera');
    expect([...preview.querySelectorAll('b')].map((b) => b.textContent)).toContain('Zona 6: Escalera');
    expect(preview.querySelector('script, img, [onerror]')).toBeNull();
    expect((document.querySelector('.gv-wa-warn') as HTMLElement).hidden).toBe(true);

    const ev = key('1', 'Digit1');
    expect(picker.onKey(ev)).toBe(true);
    expect(ev.defaultPrevented).toBe(true);
    await until(() => copied.length === 1);
    expect(copied[0]).toStartWith('Estimado/a cliente: *FICTICIO JUAN*\nAlarma de: *CALLE INVENTADA 200, RAFAELA*');
    expect(toasts).toEqual(['Copiado: bur']);
    expect(picker.isOpen()).toBe(false);
  });

  test('↓ y Enter copian el siguiente; el aviso dice qué falta', async () => {
    const { picker, copied, toasts } = setup([], null);
    picker.open();
    expect(document.querySelector('.gv-wa-sec')).toBeNull(); // sin eventos: no hay sugeridos
    expect((document.querySelector('.gv-wa-warn') as HTMLElement).hidden).toBe(false);
    expect(document.querySelector('.gv-wa-warn')?.textContent).toContain('nombre de la cuenta');
    picker.onKey(key('ArrowDown'));
    expect(document.querySelectorAll('.gv-wa-item')[1]!.classList.contains('is-active')).toBe(true);
    picker.onKey(key('Enter'));
    await until(() => copied.length === 1);
    expect(copied[0]).toContain('no está reportando señal'); // la segunda: nsr
    expect(toasts[0]).toContain('revisá los **');
  });

  test('Esc y «,» cierran sin copiar; los dígitos no se escapan a la página mientras está abierta', () => {
    const { picker, copied } = setup([]);
    picker.open();
    expect(picker.onKey(key('Escape'))).toBe(true);
    expect(picker.isOpen()).toBe(false);
    picker.open();
    expect(picker.onKey(key(',', 'Comma'))).toBe(true);
    expect(picker.isOpen()).toBe(false);
    expect(picker.onKey(key('5', 'Digit5'))).toBe(false); // cerrada: no se mete
    expect(copied).toEqual([]);
  });

  test('un clic copia; apagada no abre', async () => {
    const { picker, copied } = setup([]);
    picker.open();
    (document.querySelectorAll('.gv-wa-item')[2] as HTMLButtonElement).click();
    await until(() => copied.length === 1);
    expect(copied[0]).toContain('corte en el suministro de energía');
    picker.setEnabled(false);
    picker.open();
    expect(picker.isOpen()).toBe(false);
  });

  test('los eventos que llegan de la página se juntan por cuenta, sin repetir y los más nuevos primero', () => {
    const store = createDataStore();
    const send = (events: unknown[]): void => void document.dispatchEvent(new CustomEvent(TAP_EVENT, { detail: JSON.stringify({ kind: 'events', accountId: 'accX', events }) }));
    const a = { id: '', interventionId: '', type: 'BUR', code: 'E130', status: 'attending', zone: { code: '1', name: 'Ingreso' }, ref: '1', at: 2000 };
    const b = { id: '', interventionId: '', type: 'POW', code: 'E301', status: 'processed', zone: null, ref: '', at: 1000 };
    send([a]);
    send([a, b]); // otra página / recarga: el repetido no se duplica
    expect(store.events('accX').map((e) => e.code)).toEqual(['E130', 'E301']);
    expect(store.events('otra')).toEqual([]);
    // evento → intervención (lo usa la resolución en las tarjetas); un id que no es de Gavriel no cuenta
    send([{ ...a, id: 'ev-9', interventionId: 'cmficticio000000000000001' }, { ...b, id: 'ev-8', interventionId: 'x"><img>' }]);
    expect(store.interventionOf('ev-9')).toBe('cmficticio000000000000001');
    expect(store.interventionOf('ev-8')).toBeNull();
    expect(store.interventionOf('nada')).toBeNull();
  });
});
