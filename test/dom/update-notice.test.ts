import { describe, expect, test } from 'bun:test';
import { until } from '../until';

const stub = (globalThis as unknown as { __chromeStub: { data: Record<string, unknown>; emit: (c: Record<string, unknown>) => void } }).__chromeStub;
const runtime = (globalThis as unknown as { chrome: { runtime: Record<string, unknown> } }).chrome.runtime;

describe('aviso de versión nueva dentro de Gavriel', () => {
  test('aparece con una versión más nueva, «Actualizar» le pide al fondo abrir la instalación y «×» lo oculta hasta la próxima', async () => {
    const sent: unknown[] = [];
    const originalSend = runtime.sendMessage;
    runtime.getManifest = () => ({ version: '0.78.1' });
    runtime.sendMessage = async (m: unknown) => void sent.push(m);
    stub.data.updateInfo = { checkedAt: 1, latest: '0.79.0', available: true, notes: '' };

    await import('../../src/content/update-notice');
    await until(() => document.querySelector('.gv-upd') !== null);
    expect(document.querySelector('.gv-upd')!.textContent).toContain('v0.79.0');

    (document.querySelector('.gv-upd-go') as HTMLButtonElement).click();
    // al cargar le pide al fondo que mire si hay versión (como mucho una vez por hora); el clic, abrir la instalación
    expect(sent).toEqual([{ type: 'gv-check-update' }, { type: 'gv-open-update' }]);

    // Otra versión: vuelve a aparecer; la «×» la oculta y guarda cuál se descartó
    stub.data.updateInfo = { checkedAt: 2, latest: '0.80.0', available: true, notes: '' };
    stub.emit({ updateInfo: {} });
    await until(() => document.querySelector('.gv-upd')?.textContent?.includes('v0.80.0') === true);
    (document.querySelector('.gv-upd-x') as HTMLButtonElement).click();
    expect(document.querySelector('.gv-upd')).toBeNull();
    expect(stub.data.updateDismissed).toBe('0.80.0');
    stub.emit({ updateDismissed: {} });
    await new Promise((r) => setTimeout(r, 20));
    expect(document.querySelector('.gv-upd')).toBeNull();

    // Ya instalada (o más vieja la publicada): no se muestra
    stub.data.updateInfo = { checkedAt: 3, latest: '0.78.1', available: false, notes: '' };
    delete stub.data.updateDismissed;
    stub.emit({ updateInfo: {} });
    await new Promise((r) => setTimeout(r, 20));
    expect(document.querySelector('.gv-upd')).toBeNull();
    runtime.sendMessage = originalSend;
  });
});
