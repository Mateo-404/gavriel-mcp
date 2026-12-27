import { describe, expect, test, jest } from 'bun:test';
import * as fc from 'fast-check';
import { MjpegParser } from '../src/shared/mjpeg';
import {
  allowedRequest,
  channelCount,
  isMiguelKey,
  normalizeBase,
  panelsOf,
  parseArming,
  parseNet,
  sameAccount,
  videoPath,
  videoRecorders,
} from '../src/shared/miguel';

const UUID = '5267906e-8a85-42d8-82b9-ead8dfec1a23';

describe('lista cerrada de pedidos a Miguel', () => {
  test('lecturas permitidas', () => {
    for (const p of ['/api/me', '/api/paneles', '/api/asistente/ficha/0100', '/api/dispositivos/cuenta/3344', '/api/hpp/panel/Q14709273', '/api/hpp/panel/Q14709273/network'])
      expect(allowedRequest('GET', p)).toBe(true);
  });

  test('mensajería: leer, mandar, marcar visto y guardar la bitácora propia (cuerpos de mensajes.js de Miguel)', async () => {
    const { canalPath } = await import('../src/shared/miguel');
    const dm = canalPath('dm:ana|mgariboglio')!;
    expect(dm).toBe('/api/mensajes/dm%3Aana%7Cmgariboglio');
    for (const [m, p] of [['GET', '/api/mensajes'], ['GET', `/api/mensajes/${UUID}`], ['POST', `/api/mensajes/${UUID}`], ['POST', `/api/mensajes/${UUID}/visto`], ['GET', dm], ['POST', dm], ['GET', '/api/mensajes/bitacora/hoja'], ['PUT', '/api/mensajes/bitacora/hoja/2026-12-13']] as const)
      expect(allowedRequest(m, p)).toBe(true);
    // nada de enviar la bitácora por mail, plantillas, canales, reacciones ni ids sin codificar
    for (const [m, p] of [['POST', '/api/mensajes/bitacora/hoja/2026-12-13/enviar'], ['POST', '/api/mensajes/canales'], ['PUT', `/api/mensajes/${UUID}`], ['GET', '/api/mensajes/dm:ana|pepe'], ['POST', '/api/mensajes/plantillas'], ['GET', `/api/mensajes/${UUID}/visto`], ['POST', '/api/mensajes/leer-todo']] as const)
      expect(allowedRequest(m, p)).toBe(false);
  });

  test('agrupa por día y por autor seguido (como Miguel)', async () => {
    const { groupMessages } = await import('../src/shared/miguel');
    const m = (id: string, de: string, en: string) => ({ id, de, texto: id, en, bitacora: false });
    const g = groupMessages([m('a', 'ana', '2026-12-12T10:00:00Z'), m('b', 'ana', '2026-12-12T10:02:00Z'), m('c', 'ana', '2026-12-12T10:20:00Z'), m('d', 'yo', '2026-12-13T09:00:00Z')]);
    expect(g.map((x) => ('dia' in x ? x.dia : x.mensajes.map((y) => y.id).join('')))).toEqual(['2026-12-12', 'ab', 'c', '2026-12-13', 'd']);
  });

  test('nunca armar, desarmar, anular, borrar ni tocar claves; nada fuera de la lista', () => {
    for (const [m, p] of [
      ['POST', '/api/hpp/panel/Q14709273/disarm'],
      ['POST', '/api/hpp/panel/Q14709273/network'],
      ['POST', '/api/citymesh/cuenta/0100/armar'],
      ['POST', '/api/dc09/armar'],
      ['DELETE', `/api/mensajes/${UUID}/x`],
      ['GET', '/api/me/tokens'],
      ['GET', '/api/me/sip'],
      ['GET', '/api/paneles/../me/tokens'],
      ['GET', '/api/asistente/ficha/0100?x=1'],
      ['PUT', `/api/mensajes/${UUID}`],
      ['GET', 'https://otro.com/api/me'],
      ['PATCH', '/api/me'],
    ] as const)
      expect(allowedRequest(m, p)).toBe(false);
  });

  test('video: solo grabador y canal válidos', () => {
    expect(videoPath('DS7108ABC123', 3)).toBe('/api/hpp/mjpeg/DS7108ABC123/3');
    expect(videoPath('DS7108ABC123', 3, true)).toBe('/api/hpp/mjpeg/DS7108ABC123/3?fmt=ts&hd=1');
    expect(videoPath('../me', 1)).toBeNull();
    expect(videoPath('ABCD1234', 0)).toBeNull();
    expect(videoPath('ABCD1234', 99)).toBeNull();
  });
});

describe('configuración', () => {
  test('dirección: https y del dominio de Miguel', () => {
    expect(normalizeBase('https://miguel.tumonitoreo.com.ar/')).toBe('https://miguel.tumonitoreo.com.ar');
    expect(normalizeBase('http://miguel.tumonitoreo.com.ar')).toBeNull();
    expect(normalizeBase('https://tumonitoreo.com.ar.evil.com')).toBeNull();
    expect(normalizeBase('nada')).toBeNull();
  });

  test('forma de la clave', () => {
    expect(isMiguelKey('mgl_' + 'a'.repeat(40))).toBe(true);
    expect(isMiguelKey('mgl_ con espacio y largo suficiente')).toBe(false);
    expect(isMiguelKey('Bearer abc')).toBe(false);
  });
});

describe('vínculo con Gavriel y datos', () => {
  test('la cuenta 100, 0100 y #0100 es la misma', () => {
    expect(sameAccount('0100', '100')).toBe(true);
    expect(sameAccount('#0100', '0100')).toBe(true);
    expect(sameAccount('0100', '1000')).toBe(false);
    expect(sameAccount('', '')).toBe(false);
  });

  test('paneles de una cuenta', () => {
    const raw = { paneles: [{ marca: 'hpp', id: 'Q1', cuenta: '0100', nombre: 'A', modelo: 'AX' }, { marca: 'netio', id: '2', cuenta: '0200', nombre: 'B', modelo: 'DSC' }] };
    expect(panelsOf(raw, '100').map((p) => p.id)).toEqual(['Q1']);
    expect(panelsOf(null, '100')).toEqual([]);
  });

  test('estado de armado: particiones, zonas en alarma, anuladas, batería y 220 V', () => {
    const a = parseArming({
      host: { ACConnect: false, faultNum: 2, tamperEvident: true, EzvizNetwork: 'mobile' },
      areas: [{ id: 1, name: 'Casa', arming: 'away', alarm: false, enabled: true }, { id: 2, arming: 'disarm', enabled: false }],
      zones: [
        { id: 1, name: 'Puerta', alarm: true },
        { id: 2, name: 'Garage', bypassed: true },
        { id: 3, name: 'Patio', charge: 'lowPower' },
        { id: 4, name: 'Fondo', status: 'offline' },
        { id: 5, name: 'Baño', status: 'breakDown' },
        { id: 6, name: 'Living', tamperEvident: true },
      ],
    });
    expect(a.areas).toEqual([{ name: 'Casa', arming: 'away', alarm: false }]);
    expect(a.alarmZones).toEqual(['Puerta']);
    expect(a.bypassed).toEqual(['Garage']);
    expect(a.lowBattery).toEqual(['Patio']);
    expect(a.offlineZones).toEqual(['Fondo']);
    expect(a.faultyZones).toEqual(['Baño']);
    expect(a.tamperedZones).toEqual(['Living']);
    expect(a.acPower).toBe(false);
    expect(a.faults).toBe(2);
    expect(a.tamper).toBe(true);
    expect(a.network).toBe('mobile');
  });

  test('red y batería del panel, sin inventar lo que el modelo no informa', () => {
    const n = parseNet({
      battery: { percent: 85, voltage: '13.2', status: 'normal' },
      wifi: { ssid: 'CASA-2.4', signal: 70 },
      cellular: { slot: 1, enabled: true, operador: 'Claro', apn: 'igprs.claro.com.ar', dataMB: 120, sims: [] },
      isup: [{ server: '200.1.2.3:7660', registered: true }, null],
      ip: { address: '192.168.0.50', gateway: '192.168.0.1' },
    });
    expect(n.battery).toEqual({ percent: 85, voltage: '13.2', status: 'normal' });
    expect(n.wifi).toEqual({ ssid: 'CASA-2.4', signal: 70 });
    expect(n.cellular?.operador).toBe('Claro');
    expect(n.isup).toEqual([{ server: '200.1.2.3:7660', registered: true }]);
    expect(n.ip?.address).toBe('192.168.0.50');
    expect(parseNet({})).toEqual({ battery: null, wifi: null, cellular: null, isup: [], ip: null });
  });

  test('canales del modelo de grabador Hikvision', () => {
    expect(channelCount('DS-7108HGHI-F1')).toBe(8);
    expect(channelCount('DS-7216HQHI-K1')).toBe(16);
    expect(channelCount('DS-7604NI-K1')).toBe(4);
    expect(channelCount('raro')).toBe(4);
  });

  test('grabadores con video en vivo: Hik en Hik-Partner Pro', () => {
    const eq = [
      { serial: 'A', nombre: '', modelo: '', tipo: 'video', online: true, marca: 'Hikvision', nubes: ['Hik-Partner Pro'] },
      { serial: 'B', nombre: '', modelo: '', tipo: 'video', online: true, marca: 'Ajax', nubes: ['Ajax'] },
      { serial: 'C', nombre: '', modelo: '', tipo: 'panel', online: true, marca: 'Hikvision', nubes: ['Hik-Partner Pro'] },
    ];
    expect(videoRecorders(eq).map((e) => e.serial)).toEqual(['A']);
  });

});

describe('video MJPEG', () => {
  // Referencia: todos los cuadros completos de un búfer entero.
  const reference = (buf: Uint8Array): number[][] => {
    const out: number[][] = [];
    let start = -1;
    for (let i = 0; i < buf.length - 1; i++) {
      if (buf[i] === 0xff && buf[i + 1] === 0xd8 && start < 0) start = i, i++;
      else if (start >= 0 && buf[i] === 0xff && buf[i + 1] === 0xd9) out.push([...buf.slice(start, i + 2)]), (start = -1), i++;
    }
    return out;
  };

  test('separa los cuadros y guarda el que quedó a medias para el próximo trozo', () => {
    const p = new MjpegParser();
    expect(p.push(new Uint8Array([1, 0xff, 0xd8, 9, 9, 0xff]), true)).toBeNull();
    expect([...p.push(new Uint8Array([0xd9, 2, 0xff, 0xd8, 7]), true)!]).toEqual([0xff, 0xd8, 9, 9, 0xff, 0xd9]);
    expect([...p.push(new Uint8Array([0xff, 0xd9]), true)!]).toEqual([0xff, 0xd8, 7, 0xff, 0xd9]);
  });

  test('cortado en cualquier lugar da el último cuadro de cada trozo, igual que leer todo junto', () => {
    const jpeg = fc.uint8Array({ maxLength: 40 }).map((body) => [0xff, 0xd8, ...body.map((x) => (x === 0xff ? 0 : x)), 0xff, 0xd9]);
    fc.assert(fc.property(fc.array(fc.oneof(jpeg, fc.uint8Array({ maxLength: 5 }).map((x) => [...x].map((y) => y & 0x7f))), { maxLength: 12 }), fc.array(fc.integer({ min: 1, max: 30 }), { minLength: 1 }), (parts, cuts) => {
      const all = new Uint8Array(parts.flat());
      const want = reference(all);
      const got: number[][] = [];
      const p = new MjpegParser();
      let o = 0;
      for (let k = 0; o < all.length; k++) {
        const n = cuts[k % cuts.length]!;
        const chunk = all.subarray(o, o + n);
        const before = reference(all.subarray(0, o)).length;
        const after = reference(all.subarray(0, o + n)).length;
        const f = p.push(chunk, true);
        if (after > before) expect(f && [...f]).toEqual(want[after - 1]!);
        else expect(f).toBeNull();
        if (f) got.push([...f]);
        o += n;
      }
      expect(got.length).toBeLessThanOrEqual(want.length);
    }));
  });
});

describe('video de Miguel en el fondo', () => {
  test('dos que miran la misma cámara comparten una sola conexión; se corta cuando se va el último', async () => {
    const { serveVideo, LINGER_MS } = await import('../src/miguel-server');
    const stub = (globalThis as unknown as { __chromeStub: { data: Record<string, unknown> } }).__chromeStub;
    stub.data.miguelKey = `mgl_${'a'.repeat(30)}`;
    const realFetch = globalThis.fetch;
    let fetches = 0;
    let aborted = false;
    let push: ((b: Uint8Array) => void) | null = null;
    globalThis.fetch = (async (_u: string, init?: RequestInit) => {
      fetches++;
      init?.signal?.addEventListener('abort', () => (aborted = true));
      const body = new ReadableStream<Uint8Array>({ start: (c) => void (push = (b) => c.enqueue(b)) });
      return new Response(body, { status: 200 });
    }) as unknown as typeof fetch;
    const port = () => {
      const got: unknown[] = [];
      let onMsg: (m: unknown) => void = () => {};
      let onDisc: () => void = () => {};
      const p = {
        postMessage: (m: unknown) => got.push(m),
        onMessage: { addListener: (fn: (m: unknown) => void) => void (onMsg = fn) },
        onDisconnect: { addListener: (fn: () => void) => void (onDisc = fn) },
      };
      return { p: p as unknown as chrome.runtime.Port, got, send: (m: unknown) => onMsg(m), leave: () => onDisc() };
    };
    try {
      const a = port();
      const b = port();
      serveVideo(a.p);
      serveVideo(b.p);
      a.send({ serial: 'K266', channel: 1, fps: 10 });
      b.send({ serial: 'K266', channel: 1, fps: 10 });
      const until = async (ok: () => boolean) => { for (let i = 0; i < 100 && !ok(); i++) await Bun.sleep(5); };
      await until(() => push !== null);
      push!(new Uint8Array([0xff, 0xd8, 1, 2, 0xff, 0xd9]));
      await until(() => a.got.length > 0 && b.got.length > 0);
      expect(fetches).toBe(1);
      expect(a.got[0]).toEqual({ frame: btoa(String.fromCharCode(0xff, 0xd8, 1, 2, 0xff, 0xd9)) });
      expect(b.got[0]).toEqual(a.got[0]);
      a.leave();
      expect(aborted).toBe(false);
      jest.useFakeTimers();
      b.leave();
      expect(aborted).toBe(false); // sigue viva un rato: reabrir arranca al instante
      const c = port();
      serveVideo(c.p);
      c.send({ serial: 'K266', channel: 1, fps: 10 });
      expect(fetches).toBe(1); // la misma conexión
      c.leave();
      jest.advanceTimersByTime(LINGER_MS + 1);
      jest.useRealTimers();
      expect(aborted).toBe(true);
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  test('tope de cámaras: la pared le saca el lugar al video de fondo (que vuelve al de Gavriel), nunca a otra pared', async () => {
    const { serveVideo, YIELDED, MAX_STREAMS } = await import('../src/miguel-server');
    const stub = (globalThis as unknown as { __chromeStub: { data: Record<string, unknown> } }).__chromeStub;
    stub.data.miguelKey = `mgl_${'a'.repeat(30)}`;
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async () => new Response(new ReadableStream<Uint8Array>({ start: () => {} }), { status: 200 })) as unknown as typeof fetch;
    const port = () => {
      const got: unknown[] = [];
      let onMsg: (m: unknown) => void = () => {};
      let onDisc: () => void = () => {};
      const p = { postMessage: (m: unknown) => got.push(m), onMessage: { addListener: (fn: (m: unknown) => void) => void (onMsg = fn) }, onDisconnect: { addListener: (fn: () => void) => void (onDisc = fn) } };
      return { p: p as unknown as chrome.runtime.Port, got, send: (m: unknown) => onMsg(m), leave: () => onDisc() };
    };
    const all: ReturnType<typeof port>[] = [];
    try {
      // cámaras de fondo (cuadros de Gavriel) ocupan todo
      for (let ch = 1; ch <= MAX_STREAMS; ch++) {
        const bg = port();
        all.push(bg);
        serveVideo(bg.p);
        bg.send({ serial: 'BG01', channel: ch, fps: 4, codec: 'mjpeg' });
      }
      const late = port();
      all.push(late);
      serveVideo(late.p);
      late.send({ serial: 'BG02', channel: 1, fps: 4, codec: 'mjpeg' });
      expect(late.got[0]).toEqual({ error: 'Demasiadas cámaras abiertas a la vez.' }); // otro de fondo: no desplaza
      // las de la pared desplazan a las de fondo, que reciben el aviso para soltar
      const walls: ReturnType<typeof port>[] = [];
      for (let ch = 1; ch <= MAX_STREAMS; ch++) {
        const w = port();
        walls.push(w);
        serveVideo(w.p);
        w.send({ serial: 'WALL', channel: ch, fps: 8, codec: 'mjpeg', wall: true });
      }
      expect(walls.every((w) => w.got.length === 0)).toBe(true);
      expect(all.slice(0, MAX_STREAMS).every((bg) => bg.got.some((m) => JSON.stringify(m) === JSON.stringify(YIELDED)))).toBe(true);
      const extra = port();
      walls.push(extra);
      serveVideo(extra.p);
      extra.send({ serial: 'WALL', channel: MAX_STREAMS + 1, fps: 8, codec: 'mjpeg', wall: true });
      expect(extra.got[0]).toEqual({ error: 'Demasiadas cámaras abiertas a la vez.' }); // nunca a otra pared
      all.push(...walls);
      await Bun.sleep(30); // los pedidos salen después de leer la clave: que usen el fetch de mentira y no la red
    } finally {
      for (const x of all) x.leave();
      globalThis.fetch = realFetch;
    }
  });

  test('H.264: pide fmt=ts&hd=1, manda cuadros con su códec y quien se suma tarde arranca en el último cuadro clave', async () => {
    const { serveVideo } = await import('../src/miguel-server');
    const { stream, idr, pframe, flushTail } = await import('./ts-fixture');
    const stub = (globalThis as unknown as { __chromeStub: { data: Record<string, unknown> } }).__chromeStub;
    stub.data.miguelKey = `mgl_${'a'.repeat(30)}`;
    const realFetch = globalThis.fetch;
    const urls: string[] = [];
    let push: ((b: Uint8Array) => void) | null = null;
    globalThis.fetch = (async (u: string) => {
      if (u.includes('/snapshot/')) return new Response('no', { status: 404 }); // sin foto guardada: no cambia nada
      urls.push(u);
      return new Response(new ReadableStream<Uint8Array>({ start: (c) => void (push = (b) => c.enqueue(b)) }), { status: 200 });
    }) as unknown as typeof fetch;
    const port = () => {
      const got: Record<string, unknown>[] = [];
      let onMsg: (m: unknown) => void = () => {};
      let onDisc: () => void = () => {};
      const p = { postMessage: (m: Record<string, unknown>) => got.push(m), onMessage: { addListener: (fn: (m: unknown) => void) => void (onMsg = fn) }, onDisconnect: { addListener: (fn: () => void) => void (onDisc = fn) } };
      return { p: p as unknown as chrome.runtime.Port, got, send: (m: unknown) => onMsg(m), leave: () => onDisc() };
    };
    const until = async (ok: () => boolean) => { for (let i = 0; i < 200 && !ok(); i++) await Bun.sleep(5); };
    try {
      const a = port();
      serveVideo(a.p);
      a.send({ serial: 'K266', channel: 2, fps: 4, codec: 'h264' });
      await until(() => push !== null);
      expect(urls[0]).toEndWith('/api/hpp/mjpeg/K266/2?fmt=ts&hd=1');
      push!(stream([pframe(10), idr(900), pframe(50), pframe(60)]));
      push!(flushTail);
      await until(() => a.got.length >= 4);
      expect(a.got.map((m) => m.key)).toEqual([false, true, false, false]);
      expect(a.got[1]!.codec).toBe('avc1.64001f');
      const b = port();
      serveVideo(b.p);
      b.send({ serial: 'K266', channel: 2, fps: 4, codec: 'h264' });
      expect(urls.length).toBe(1); // la misma conexión
      expect(b.got.map((m) => m.key)).toEqual([true, false, false]); // desde el IDR, no desde el principio
      expect(b.got[0]!.h264).toBe(a.got[1]!.h264);
      a.leave();
      b.leave();
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  const fakePort = () => {
    const got: Record<string, unknown>[] = [];
    let onMsg: (m: unknown) => void = () => {};
    let onDisc: () => void = () => {};
    const p = { postMessage: (m: Record<string, unknown>) => got.push(m), onMessage: { addListener: (fn: (m: unknown) => void) => void (onMsg = fn) }, onDisconnect: { addListener: (fn: () => void) => void (onDisc = fn) } };
    return { p: p as unknown as chrome.runtime.Port, got, send: (m: unknown) => onMsg(m), leave: () => onDisc() };
  };
  const waitFor = async (ok: () => boolean) => { for (let i = 0; i < 200 && !ok(); i++) await Bun.sleep(5); };

  test('foto de espera: la guardada del canal llega antes del primer cuadro de H.264, una sola vez', async () => {
    const { serveVideo } = await import('../src/miguel-server');
    (globalThis as unknown as { __chromeStub: { data: Record<string, unknown> } }).__chromeStub.data.miguelKey = `mgl_${'a'.repeat(30)}`;
    const realFetch = globalThis.fetch;
    const urls: string[] = [];
    const jpeg = new Uint8Array(200).fill(7);
    globalThis.fetch = (async (u: string) => {
      urls.push(u);
      if (u.includes('/snapshot/')) return new Response(jpeg, { status: 200, headers: { 'content-type': 'image/jpeg' } });
      return new Response(new ReadableStream<Uint8Array>({ start: () => undefined }), { status: 200 });
    }) as unknown as typeof fetch;
    try {
      const a = fakePort();
      serveVideo(a.p);
      a.send({ serial: 'K267', channel: 3, fps: 4, codec: 'h264' });
      await waitFor(() => a.got.length > 0);
      expect(urls.filter((u) => u.endsWith('/api/hpp/snapshot/K267/3'))).toHaveLength(1);
      expect(typeof a.got[0]!.frame).toBe('string');
      a.leave();
      // MJPEG y las otras marcas no piden foto
      const b = fakePort();
      serveVideo(b.p);
      b.send({ src: { kind: 'rtsp', id: 'cam1' }, fps: 4, codec: 'h264' });
      await waitFor(() => urls.some((u) => u.includes('/api/rtsp/')));
      expect(urls.find((u) => u.includes('/api/rtsp/'))).toEndWith('/api/rtsp/mjpeg/cam1?fmt=ts&hd=1');
      expect(urls.filter((u) => u.includes('/snapshot/'))).toHaveLength(1);
      b.leave();
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  test('403 de video: llega el motivo de Miguel con su código, para no reintentar', async () => {
    const { serveVideo } = await import('../src/miguel-server');
    (globalThis as unknown as { __chromeStub: { data: Record<string, unknown> } }).__chromeStub.data.miguelKey = `mgl_${'a'.repeat(30)}`;
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async () => Response.json({ error: 'Tu usuario no tiene permiso para ver video' }, { status: 403 })) as unknown as typeof fetch;
    try {
      const a = fakePort();
      serveVideo(a.p);
      a.send({ src: { kind: 'ajax', espacio: 'e', edge: 'd', canal: 'c' }, fps: 4 });
      await waitFor(() => a.got.length > 0);
      expect(a.got[0]).toEqual({ error: 'Tu usuario no tiene permiso para ver video', status: 403 });
      const bad = fakePort();
      serveVideo(bad.p);
      bad.send({ src: { kind: 'rtsp', id: '../x' }, fps: 4 });
      expect(bad.got[0]).toEqual({ error: 'Cámara inválida.' });
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});

describe('pedidos a Miguel: eficiencia', () => {
  const realFetch = globalThis.fetch;
  test('lecturas iguales a la vez se piden una sola vez y lo cacheable no se repite; las escrituras no vacían la caché', async () => {
    const { miguelRequest } = await import('../src/miguel-server');
    const stub = (globalThis as unknown as { __chromeStub: { data: Record<string, unknown> } }).__chromeStub;
    stub.data.miguelKey = `mgl_${'a'.repeat(30)}`;
    const calls: string[] = [];
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      calls.push(`${init?.method ?? 'GET'} ${url.replace('https://miguel.tumonitoreo.com.ar', '')}`);
      return new Response(JSON.stringify({ ok: 1 }), { status: 200, headers: { 'content-type': 'application/json' } });
    }) as unknown as typeof fetch;
    try {
      const [a, b] = await Promise.all([miguelRequest('GET', '/api/mensajes'), miguelRequest('GET', '/api/mensajes')]);
      expect(a.ok && b.ok).toBe(true);
      expect(calls).toEqual(['GET /api/mensajes']); // una sola
      await miguelRequest('GET', '/api/dispositivos/cuenta/3350');
      await miguelRequest('POST', `/api/mensajes/${UUID}`, { texto: 'hola' });
      await miguelRequest('GET', '/api/dispositivos/cuenta/3350'); // cacheado 2 min: la escritura de un mensaje no lo vacía
      expect(calls).toEqual(['GET /api/mensajes', 'GET /api/dispositivos/cuenta/3350', `POST /api/mensajes/${UUID}`]);
    } finally {
      globalThis.fetch = realFetch;
      delete stub.data.miguelKey;
    }
  });
});

describe('pared de cámaras: tamaño', () => {
});

describe('pared de cámaras: reintentos (como la app operador)', () => {
  test('retryDelay: 2, 4, 8, 16 y luego 30 s, con ±20 %', async () => {
    const { retryDelay } = await import('../src/content/miguel-wall');
    expect([0, 1, 2, 3, 4, 9].map((n) => retryDelay(n, () => 0.5))).toEqual([2000, 4000, 8000, 16000, 30000, 30000]);
    expect(retryDelay(0, () => 0)).toBe(1600);
    expect(retryDelay(0, () => 1)).toBe(2400);
  });
});

describe('pedidos a Miguel: copia vencida al instante', () => {
  const realFetch = globalThis.fetch;
  test('lo estable vencido se devuelve ya y se renueva detrás; el armado vencido se pide de nuevo', async () => {
    const { miguelRequest } = await import('../src/miguel-server');
    const stub = (globalThis as unknown as { __chromeStub: { data: Record<string, unknown> } }).__chromeStub;
    stub.data.miguelKey = `mgl_${'b'.repeat(30)}`;
    let n = 0;
    const calls: string[] = [];
    globalThis.fetch = (async (url: string) => {
      calls.push(url.replace('https://miguel.tumonitoreo.com.ar', ''));
      return new Response(JSON.stringify({ v: ++n }), { status: 200, headers: { 'content-type': 'application/json' } });
    }) as unknown as typeof fetch;
    const realNow = Date.now;
    let t = realNow();
    Date.now = () => t;
    try {
      const a = await miguelRequest('GET', '/api/dispositivos/cuenta/0777');
      t += 3 * 60_000; // vencida (2 min) pero usable (hasta 6 min)
      const b = await miguelRequest('GET', '/api/dispositivos/cuenta/0777');
      expect(b.data).toEqual(a.data); // al instante, la vieja
      await new Promise((r) => setTimeout(r, 400));
      const c = await miguelRequest('GET', '/api/dispositivos/cuenta/0777');
      expect(c.data).not.toEqual(a.data); // ya renovada
      expect(calls.filter((x) => x.endsWith('/0777'))).toHaveLength(2);
      await miguelRequest('GET', '/api/hpp/panel/ABC123456/network');
      t += 90_000;
      await miguelRequest('GET', '/api/hpp/panel/ABC123456/network');
      expect(calls.filter((x) => x.endsWith('/network'))).toHaveLength(2); // la red no se muestra vencida
    } finally {
      Date.now = realNow;
      globalThis.fetch = realFetch;
      delete stub.data.miguelKey;
    }
  });
});

describe('candado de armado', () => {
  test('lockState: armada, desarmada, parcial, disparada y sin dato', async () => {
    const { lockState } = await import('../src/shared/miguel');
    const a = (...arming: string[]) => ({ areas: arming.map((x, i) => ({ name: `A${i}`, arming: x, alarm: false })), alarmZones: [], bypassed: [], openZones: [], lowBattery: [], offlineZones: [], faultyZones: [], tamperedZones: [], acPower: null, faults: 0, tamper: false, network: '' });
    expect(lockState([a('away', 'away')])).toBe('armed');
    expect(lockState([a('stay')])).toBe('partial'); // modo presente: gente en casa (CLP en Gavriel)
    expect(lockState([a('away', 'stay')])).toBe('partial');
    expect(lockState([a('stay', 'disarm')])).toBe('partial');
    expect(lockState([a('disarm', 'disarm')])).toBe('disarmed');
    expect(lockState([a('away', 'disarm')])).toBe('partial');
    expect(lockState([a('away'), { ...a('away'), areas: [{ name: 'X', arming: 'away', alarm: true }] }])).toBe('alarm');
    expect(lockState([null])).toBe('unknown');
    expect(lockState([])).toBe('unknown');
  });
});

describe('grabadores de la cuenta y sus cuentas de video', () => {
  test('videoAccountsOf, recordersOf y recorderFor', async () => {
    const { videoAccountsOf, recordersOf, recorderFor } = await import('../src/shared/miguel');
    expect(videoAccountsOf('1478')).toEqual(['1478', '14781', '14782', '14783']);
    expect(videoAccountsOf('33501')).toEqual(['33501']);
    expect(videoAccountsOf('x')).toEqual([]);
    const eq = (serial: string, nombre: string, modelo: string, online = true) => ({ serial, nombre, modelo, tipo: 'video', online, marca: 'Hikvision', nubes: ['Hik-Partner Pro'] });
    const recs = recordersOf([[], [eq('K266', '1478', 'DS-7204HGHI-M1')], [eq('K266', '1478', 'DS-7204HGHI-M1'), eq('OFF1', 'x', 'DS-7208', false)]]);
    expect(recs).toEqual([{ serial: 'K266', name: '1478', channels: 4 }]);
    const prefixes = ['1478', '1478', '1478 Picone Gabriela (S-C)'];
    expect(recorderFor('1478', recs, prefixes)?.serial).toBe('K266');
    expect(recorderFor('1478 Picone Gabriela (S-C)', recs, prefixes)).toBeNull(); // ese grabador Miguel no lo tiene
    // un solo grabador y un solo rótulo con otro nombre: se usa
    expect(recorderFor('Casa', [{ serial: 'A', name: '33501', channels: 8 }], ['Casa', 'Casa'])?.serial).toBe('A');
    // dos grabadores sin nombre que coincida: no se adivina
    expect(recorderFor('Casa', [{ serial: 'A', name: 'x', channels: 4 }, { serial: 'B', name: 'y', channels: 4 }], ['Casa'])).toBeNull();
  });
});

describe('pedidos a Miguel: en paralelo', () => {
  test('una lectura no espera la respuesta de la anterior; después de una escritura sí', async () => {
    const { miguelRequest } = await import('../src/miguel-server');
    const stub = (globalThis as unknown as { __chromeStub: { data: Record<string, unknown> } }).__chromeStub;
    stub.data.miguelKey = `mgl_${'a'.repeat(30)}`;
    const c = globalThis as unknown as { fetch: unknown };
    const realFetch = c.fetch;
    const open: { path: string; done: () => void }[] = [];
    c.fetch = (url: string) =>
      new Promise((r) => open.push({ path: new URL(url).pathname, done: () => r(new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } })) }));
    const until = async (ok: () => boolean) => { for (let i = 0; i < 900 && !ok(); i++) await Bun.sleep(5); return ok(); };
    try {
      const reads = ['9001', '9002', '9003'].map((n) => miguelRequest('GET', `/api/dispositivos/cuenta/${n}`));
      expect(await until(() => open.length === 3)).toBe(true); // las tres viajan a la vez
      for (const o of open) o.done();
      await Promise.all(reads);
      const w = miguelRequest('POST', '/api/mensajes/5267906e-8a85-42d8-82b9-ead8dfec1a23', { texto: 'hola' });
      const after = miguelRequest('GET', '/api/dispositivos/cuenta/9004');
      expect(await until(() => open.length === 4)).toBe(true);
      await Bun.sleep(300);
      expect(open.length).toBe(4);
      open[3]!.done();
      expect(await until(() => open.length === 5)).toBe(true);
      open[4]!.done();
      await Promise.all([w, after]);
    } finally {
      c.fetch = realFetch;
      delete stub.data.miguelKey;
    }
  });
});
