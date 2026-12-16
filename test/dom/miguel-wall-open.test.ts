import { describe, expect, test } from 'bun:test';
import { openWall, type WallCamera } from '../../src/content/miguel-wall';
import type { AccountEvent } from '../../src/shared/account-events';

const tick = () => new Promise((r) => setTimeout(r, 0));

describe('pared de cámaras: F abre al instante', () => {
  test('se abre antes de que llegue la lista, con «Conectando…»; las cámaras entran al llegar', async () => {
    let resolve!: (c: readonly WallCamera[]) => void;
    const cameras = new Promise<readonly WallCamera[]>((r) => (resolve = r));
    const wall = openWall({ cameras, title: 'Cuenta 1', onClose: () => {} });
    const root = document.querySelector('.gv-wall')!;
    expect(root).not.toBeNull();
    expect(root.querySelector('.gv-wall-empty')?.textContent).toContain('Conectando');
    expect(root.querySelectorAll('.gv-wall-cell')).toHaveLength(0);
    resolve([{ src: { kind: 'hpp', serial: 'X', channel: 1 }, label: 'Cámara 1' }, { src: { kind: 'hpp', serial: 'X', channel: 2 }, label: 'Cámara 2' }]);
    await tick();
    expect(root.querySelectorAll('.gv-wall-cell')).toHaveLength(2);
    wall.close();
    expect(document.querySelector('.gv-wall')).toBeNull();
  });

  test('sin cámaras (o si falla la lista) se cierra sola y avisa para abrir las de Gavriel', async () => {
    let empty = 0;
    let closed = 0;
    openWall({ cameras: Promise.resolve([]), title: 'Cuenta 2', onClose: () => closed++, onEmpty: () => empty++ });
    await tick();
    openWall({ cameras: Promise.reject(new Error('x')), title: 'Cuenta 3', onClose: () => closed++, onEmpty: () => empty++ });
    await tick();
    expect([empty, closed]).toEqual([2, 2]);
    expect(document.querySelector('.gv-wall')).toBeNull();
  });

  test('cerrada antes de que llegue la lista: no arma nada', async () => {
    let resolve!: (c: readonly WallCamera[]) => void;
    const wall = openWall({ cameras: new Promise((r) => (resolve = r)), title: 'Cuenta 4', onClose: () => {} });
    wall.close();
    resolve([{ src: { kind: 'hpp', serial: 'X', channel: 1 }, label: 'Cámara 1' }]);
    await tick();
    expect(document.querySelector('.gv-wall')).toBeNull();
  });

  test('eventos de la cuenta: los que ya estaban solo cuentan; uno nuevo entra como aviso y suma al contador', () => {
    const ev = (id: string, at: number, status = 'pending'): AccountEvent => ({ id, interventionId: '', type: 'BUR', code: 'E130', status, zone: { code: '3', name: 'Living' }, ref: '', user: '', device: '', label: 'Alarma de robo', at });
    let list: AccountEvent[] = [ev('a', 1), ev('b', 2, 'processed')];
    let fire = (): void => {};
    let watching = true;
    const wall = openWall({ cameras: new Promise(() => {}), title: 'Cuenta 5', onClose: () => {}, events: { list: () => list, watch: (fn) => ((fire = fn), () => void (watching = false)) } });
    const feed = document.querySelector('.gv-wall-feed')!;
    expect(feed.querySelector('.gv-wall-chip')?.textContent).toBe('1 evento pendiente');
    expect(feed.querySelectorAll('.gv-wall-toast')).toHaveLength(0);
    list = [ev('c', 3), ...list];
    fire();
    expect(feed.querySelectorAll('.gv-wall-toast')).toHaveLength(1);
    expect(feed.querySelector('.gv-wall-toast')?.textContent).toContain('Alarma de robo · Zona 3 Living');
    expect(feed.querySelector('.gv-wall-chip')?.textContent).toBe('2 eventos pendientes');
    fire(); // la página volvió a pedir lo mismo: no se repite
    expect(feed.querySelectorAll('.gv-wall-toast')).toHaveLength(1);
    wall.close();
    expect(watching).toBe(false);
  });
});
