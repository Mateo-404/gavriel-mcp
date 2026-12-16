import { describe, expect, test } from 'bun:test';
import { openWall, type WallCamera } from '../../src/content/miguel-wall';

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
});
