import { describe, expect, test } from 'bun:test';
import { stillLabel, ajaxCams, allowedCams, directCams, directRecorders, equipoCams, mergeCams, rtspCams, snapshotPath, videoAccess, videoAccountMatch, videoSrcPath } from '../src/shared/miguel-video';
import { allowedRequest, type Equipo } from '../src/shared/miguel';

describe('rutas de video por marca', () => {
  test('cada marca va a su ruta, con H.264 si se pide', () => {
    expect(videoSrcPath({ kind: 'hpp', serial: 'K266ABC', channel: 2 }, true)).toBe('/api/hpp/mjpeg/K266ABC/2?fmt=ts&hd=1');
    expect(videoSrcPath({ kind: 'dolynk', serial: 'AB12CD34', channel: 0 }, true)).toBe('/api/dolynk/video/AB12CD34/0/stream?fmt=ts&hd=1');
    expect(videoSrcPath({ kind: 'ajax', espacio: 'e-1', edge: 'ed2', canal: 'c3' })).toBe('/api/ajax/video/e-1/ed2/c3/mjpeg');
    expect(videoSrcPath({ kind: 'hikdir', id: 'nvr_1', channel: 33 }, true)).toBe('/api/hikdirecto/nvr_1/33/stream?fmt=ts&hd=1');
    expect(videoSrcPath({ kind: 'rtsp', id: 'a1b2c3' })).toBe('/api/rtsp/mjpeg/a1b2c3');
    expect(videoSrcPath({ kind: 'dahua', id: 'DVR9' }, true)).toBe('/api/dahua-remote/mjpeg/DVR9?fmt=ts&hd=1');
  });
  test('rechaza datos que podrían armar otra ruta', () => {
    for (const bad of [
      { kind: 'rtsp', id: '../x' },
      { kind: 'ajax', espacio: 'a', edge: 'b/c', canal: 'd' },
      { kind: 'hpp', serial: 'K266ABC', channel: 0 },
      { kind: 'hikdir', id: 'a', channel: 1.5 },
      { kind: 'otra', id: 'a' },
      null,
      'hpp',
    ]) expect(videoSrcPath(bad)).toBeNull();
  });
  test('la lista cerrada permite solo las listas de cámaras', () => {
    expect(allowedRequest('GET', '/api/ajax/video/camaras')).toBe(true);
    expect(allowedRequest('GET', '/api/hikdirecto/nvr_1/info')).toBe(true);
    expect(allowedRequest('POST', '/api/rtsp/camaras')).toBe(false);
    expect(allowedRequest('GET', '/api/hikdirecto/nvr_1/motion')).toBe(false);
  });
});

describe('cámaras de la cuenta', () => {
  test('cuenta de alarma y sus cuentas de video, sin confundir números', () => {
    expect(videoAccountMatch('3404', '3404')).toBe(true);
    expect(videoAccountMatch('34041', '3404')).toBe(true);
    expect(videoAccountMatch('340412', '3404')).toBe(false);
    expect(videoAccountMatch('123', '12')).toBe(false);
    expect(videoAccountMatch('', '12')).toBe(false);
  });
  test('Ajax y directas por la cuenta de su lista', () => {
    const ajax = [
      { espacio: 'E1', edge: 'X1', edgeNombre: 'Patio', cuenta: '34041', canales: [{ id: 'C1', nombre: 'Frente', online: true }, { id: 'C2', online: false }] },
      { espacio: 'E2', edge: 'X2', cuenta: '9999', canales: [{ id: 'C9' }] },
    ];
    expect(ajaxCams(ajax, '3404')).toEqual([{ src: { kind: 'ajax', espacio: 'E1', edge: 'X1', canal: 'C1' }, label: 'Patio · Frente' }]);
    expect(rtspCams([{ id: 'ab12', nombre: 'Portón', cuenta: '3404' }, { id: 'cd', cuenta: '3404', online: false }], '3404')).toEqual([{ src: { kind: 'rtsp', id: 'ab12' }, label: 'Portón' }]);
    expect(ajaxCams({ error: 'x' }, '3404')).toEqual([]);
  });
  test('grabadores por red local y sus canales en línea', () => {
    const recs = directRecorders([{ id: 'n1', nombre: 'NVR', cuenta: '3404' }, { id: 'n2', cuenta: '1' }], '3404');
    expect(recs).toEqual([{ id: 'n1', name: 'NVR' }]);
    expect(directCams({ canales: [{ numero: 33, nombre: 'Entrada' }, { numero: 34, online: false }] }, recs[0]!).map((c) => c.src)).toEqual([{ kind: 'hikdir', id: 'n1', channel: 33 }]);
  });
  test('DoLynk y Dahua con registro activo salen de los equipos en línea', () => {
    const eq = (serial: string, nubes: string[], online = true): Equipo => ({ serial, nombre: serial, modelo: '', tipo: 'video', online, marca: 'Dahua', nubes });
    expect(equipoCams([eq('DL1234', ['Dahua DoLynk']), eq('DR5678', ['Dahua']), eq('OFF999', ['Dahua'], false), eq('HK1234', ['Hik-Partner Pro'])]).map((c) => c.src)).toEqual([
      { kind: 'dolynk', serial: 'DL1234', channel: 0 },
      { kind: 'dahua', id: 'DR5678' },
    ]);
  });
  test('la red local solo entra si ninguna nube dio cámaras, sin repetir y con tope', () => {
    const a = { src: { kind: 'rtsp' as const, id: 'a' }, label: 'a' };
    const d = { src: { kind: 'hikdir' as const, id: 'n', channel: 1 }, label: 'd' };
    expect(mergeCams([a, a], [d])).toEqual([a]);
    expect(mergeCams([], [d])).toEqual([d]);
    expect(mergeCams([a], [], 0)).toEqual([]);
  });
});

describe('permiso de video', () => {
  const cams = [
    { src: { kind: 'hpp' as const, serial: 'K266ABC', channel: 1 }, label: 'a' },
    { src: { kind: 'rtsp' as const, id: 'r1' }, label: 'b' },
    { src: { kind: 'hikdir' as const, id: 'n', channel: 2 }, label: 'c' },
    { src: { kind: 'ajax' as const, espacio: 'e', edge: 'd', canal: 'c' }, label: 'd' },
  ];
  test('se lee de /api/me', () => {
    expect(videoAccess({ perms: { video: true, video_solo_alerta: false } })).toBe('all');
    expect(videoAccess({ perms: { video: true, video_solo_alerta: true } })).toBe('alert');
    expect(videoAccess({ perms: { video: false, video_solo_alerta: true } })).toBe('none');
    expect(videoAccess(null)).toBe('all');
  });
  test('«solo con alerta» deja solo las que Miguel ata a la cuenta por la serie', () => {
    expect(allowedCams(cams, 'alert').map((c) => c.label)).toEqual(['a', 'c']);
    expect(allowedCams(cams, 'none')).toEqual([]);
    expect(allowedCams(cams, 'all')).toHaveLength(4);
  });
  test('foto de espera solo para Hik-Partner Pro', () => {
    expect(snapshotPath(cams[0]!.src)).toBe('/api/hpp/snapshot/K266ABC/1');
    expect(snapshotPath(cams[1]!.src)).toBeNull();
  });
});

describe('rótulo de la foto de espera', () => {
  test('dice de cuándo es, como Miguel', () => {
    const now = 1_000_000_000;
    expect(stillLabel(null, now)).toStartWith('Foto de hasta 10 min');
    expect(stillLabel(now - 4000, now)).toStartWith('Foto de hace 4 s');
    expect(stillLabel(now - 5 * 60_000, now)).toStartWith('Foto de hace 5 min');
    expect(stillLabel(now - 3 * 3_600_000, now)).toStartWith('Foto de hace 3 h');
  });
});

describe('calidad según el tamaño del cuadro', () => {
  test('HD con cuadros grandes; la versión liviana (sin hd) con cuadros chicos', async () => {
    const { videoSrcPath } = await import('../src/shared/miguel-video');
    const { videoPath } = await import('../src/shared/miguel');
    const src = { kind: 'hpp', serial: 'K36000000', channel: 3 };
    expect(videoSrcPath(src, true)).toBe('/api/hpp/mjpeg/K36000000/3?fmt=ts&hd=1');
    expect(videoSrcPath(src, true, false)).toBe('/api/hpp/mjpeg/K36000000/3?fmt=ts');
    expect(videoSrcPath(src, false, false)).toBe('/api/hpp/mjpeg/K36000000/3');
    expect(videoPath('K36000000', 3, true, false)).toBe('/api/hpp/mjpeg/K36000000/3?fmt=ts');
  });
});

describe('canales sin cámara', () => {
  test('se reconocen por el mensaje de Miguel y se vuelven a probar a los 5 minutos', async () => {
    const { ABSENT_MS, createAbsent, isAbsentChannel } = await import('../src/shared/miguel-video');
    expect(isAbsentChannel('El canal no existe o está offline')).toBe(true);
    expect(isAbsentChannel('El equipo no devolvió video a tiempo')).toBe(false);
    let t = 1000;
    const a = createAbsent(() => t);
    const src = { kind: 'hpp' as const, serial: 'NVR1', channel: 12 };
    a.mark(src);
    expect(a.wait(src)).toBe(ABSENT_MS);
    expect(a.wait({ ...src, channel: 11 })).toBe(0);
    t += ABSENT_MS;
    expect(a.wait(src)).toBe(0);
  });
});
