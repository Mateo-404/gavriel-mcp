import { describe, expect, test } from 'bun:test';
import { type RoundNextDeps, createRoundNext } from '../src/content/round-next';

/** Una pantalla y un softphone de mentira: todo lo que hace la ronda queda anotado en `log`, y los esperas son instantáneas. */
function world(over: Partial<RoundNextDeps> & { calling?: boolean; account?: string | null; modal?: boolean } = {}) {
  const log: string[] = [];
  const state = { account: over.account === undefined ? 'cuenta-A' : over.account, calling: over.calling ?? false, modal: over.modal ?? false };
  let sleeps = 0;
  const deps: RoundNextDeps = {
    currentAccountId: () => state.account,
    modalOpen: () => state.modal,
    isCalling: () => state.calling,
    hangUpDirect: async () => {
      log.push('colgar-directo');
      state.calling = false;
      return true;
    },
    hangUpUi: async () => {
      log.push('colgar-interfaz');
      state.calling = false;
    },
    waitFor: async (read) => read(),
    sleep: async () => void sleeps++,
    toast: (m) => void log.push(`aviso:${m}`),
    peek: () => ({ position: 2, round: 1 }),
    commit: (p, r) => void log.push(`commit:${p}:${r}`),
    callContact: async (p) => (log.push(`llamar:${p}`), true),
    disarmAuto: () => void log.push('piloto-off'),
    armAuto: (account) => void log.push(account === 'cuenta-A' ? 'piloto-on' : `piloto-on:${account}`),
    resetCallLock: () => void log.push('desbloquear'),
    repaint: () => void log.push('repintar'),
    pauseMs: 5000,
    ...over,
  };
  const round = createRoundNext(deps);
  return { round, log, state, sleeps: () => sleeps, deps };
}
const calls = (log: string[]): string[] => log.filter((l) => l.startsWith('llamar:'));

describe('ronda: Alt+Enter (siguiente contacto)', () => {
  test('sin llamada en curso llama de una al contacto que toca, la cuenta y arma el piloto', async () => {
    const w = world();
    await w.round.next();
    expect(w.log).toEqual(['piloto-off', 'desbloquear', 'llamar:2', 'commit:2:1', 'piloto-on', 'repintar']);
    expect(w.sleeps()).toBe(0); // sin cuenta regresiva: no había nada que cortar
  });

  test('con una llamada en curso: la corta, cuenta 5 s avisando cada segundo y recién después llama', async () => {
    const w = world({ calling: true });
    await w.round.next();
    expect(w.log).toContain('colgar-directo');
    const avisos = w.log.filter((l) => l.startsWith('aviso:Llamo al siguiente'));
    expect(avisos).toEqual([5, 4, 3, 2, 1].map((s) => `aviso:Llamo al siguiente en ${s} s… (Esc cancela, Alt+Enter llama ya)`));
    expect(w.sleeps()).toBe(5);
    expect(w.log.indexOf('colgar-directo')).toBeLessThan(w.log.indexOf('llamar:2'));
    expect(calls(w.log)).toEqual(['llamar:2']);
  });

  test('si durante la cuenta regresiva arranca o entra otra llamada, o se abre un diálogo, no llama a nadie', async () => {
    for (const change of ['llamada', 'dialogo'] as const) {
      const w = world({ calling: true });
      let n = 0;
      w.deps.sleep = async () => {
        if (++n === 3) change === 'llamada' ? (w.state.calling = true) : (w.state.modal = true);
      };
      await w.round.next();
      expect(calls(w.log)).toEqual([]);
    }
  });

  test('con el motivo del avance automático hay cuenta regresiva aunque la llamada ya haya terminado, y lo dice', async () => {
    const w = world({ calling: false });
    await w.round.next('Ocupado');
    expect(w.log).toContain('aviso:Ocupado: llamo al siguiente en 5 s… (Esc cancela, Alt+Enter llama ya)');
    expect(w.log).not.toContain('colgar-directo'); // no había nada que cortar
    expect(calls(w.log)).toEqual(['llamar:2']);
  });

  test('sin cuenta abierta, o con un menú o diálogo abierto, avisa y no llama a nadie', async () => {
    const sinCuenta = world({ account: null });
    await sinCuenta.round.next();
    expect(sinCuenta.log).toContain('aviso:Abrí una cuenta para llamar a sus contactos');
    expect(calls(sinCuenta.log)).toEqual([]);
    const conMenu = world({ modal: true });
    await conMenu.round.next();
    expect(conMenu.log).toContain('aviso:Cerrá el menú o diálogo abierto para llamar');
    expect(calls(conMenu.log)).toEqual([]);
  });
});

describe('ronda: atada a la cuenta donde arrancó (nunca llama a un contacto de otra)', () => {
  test('si abrís otra cuenta mientras se corta la llamada, se detiene y no llama', async () => {
    const w = world({ calling: true });
    w.deps.hangUpDirect = async () => {
      w.log.push('colgar-directo');
      w.state.calling = false;
      w.state.account = 'cuenta-B'; // el operador abrió otra cuenta justo ahí
      return true;
    };
    await w.round.next();
    expect(w.log).toContain('aviso:Cambiaste de cuenta: ronda detenida (Alt+Enter para seguir en esta)');
    expect(calls(w.log)).toEqual([]);
    expect(w.log).not.toContain('commit:2:1');
    expect(w.log).not.toContain('piloto-on');
  });

  test('si abrís otra cuenta durante la cuenta regresiva de 5 s, se detiene y no llama', async () => {
    const w = world({ calling: true });
    let segundos = 0;
    w.deps.sleep = async () => {
      if (++segundos === 3) w.state.account = 'cuenta-B';
    };
    await w.round.next();
    expect(w.log).toContain('aviso:Cambiaste de cuenta: ronda detenida (Alt+Enter para seguir en esta)');
    expect(calls(w.log)).toEqual([]);
  });

  test('con el motivo del piloto automático pasa lo mismo: si cambió la cuenta no sigue', async () => {
    const w = world();
    w.deps.sleep = async () => void (w.state.account = 'cuenta-B');
    await w.round.next('Sonó 50 s sin respuesta');
    expect(calls(w.log)).toEqual([]);
    expect(w.log).not.toContain('piloto-on');
  });

  test('si la cuenta es la misma hasta el final, llama normalmente (el control no estorba)', async () => {
    const w = world({ calling: true });
    await w.round.next();
    expect(w.log).not.toContain('aviso:Cambiaste de cuenta: ronda detenida (Alt+Enter para seguir en esta)');
    expect(calls(w.log)).toEqual(['llamar:2']);
  });
});

describe('ronda: cuenta regresiva, cortes y errores', () => {
  test('Esc cancela la cuenta regresiva: la ronda queda en pausa, no llama, y se puede seguir con otro Alt+Enter', async () => {
    const w = world({ calling: true });
    expect(w.round.countdownActive()).toBe(false);
    let activoEnMedio = false;
    w.deps.sleep = async () => {
      activoEnMedio = w.round.countdownActive();
      w.round.cancelCountdown(); // el operador aprieta Esc
    };
    await w.round.next();
    expect(activoEnMedio).toBe(true); // mientras cuenta, Esc tiene algo que cancelar
    expect(w.round.countdownActive()).toBe(false);
    expect(w.log).toContain('aviso:Ronda en pausa: Alt+Enter para seguir');
    expect(calls(w.log)).toEqual([]);
    // sigue funcionando: la cancelación no queda pegada
    w.state.calling = false;
    w.deps.sleep = async () => {};
    await w.round.next();
    expect(calls(w.log)).toEqual(['llamar:2']);
  });

  test('si la llamada no se pudo cortar, lo dice y no llama a otro contacto encima', async () => {
    const w = world({ calling: true, waitFor: async () => null });
    await w.round.next();
    expect(w.log).toContain('aviso:No se pudo cortar la llamada');
    expect(calls(w.log)).toEqual([]);
  });

  test('si el corte directo del softphone falla y sigue la llamada, corta por la interfaz; si ya terminó, no toca la interfaz', async () => {
    const w = world({ calling: true });
    w.deps.hangUpDirect = async () => false;
    await w.round.next();
    expect(w.log).toContain('colgar-interfaz');

    const terminada = world({ calling: true });
    terminada.deps.hangUpDirect = async () => {
      terminada.state.calling = false; // terminó sola mientras tanto
      return false;
    };
    await terminada.round.next();
    expect(terminada.log).not.toContain('colgar-interfaz');
  });

  test('si Gavriel no dejó llamar (callContact false) la llamada no se cuenta ni se arma el piloto', async () => {
    const w = world({ callContact: async () => false });
    await w.round.next();
    expect(w.log).not.toContain('commit:2:1');
    expect(w.log).not.toContain('piloto-on');
  });

  test('si no hay a quién llamar (fin de ronda u otro motivo) muestra el motivo y no llama', async () => {
    const w = world({ peek: () => ({ message: 'La ronda terminó' }) });
    await w.round.next();
    expect(w.log).toContain('aviso:La ronda terminó');
    expect(calls(w.log)).toEqual([]);
  });

  test('un segundo Alt+Enter mientras la ronda está ocupada se ignora (no hay llamadas dobles) y después se puede volver a usar', async () => {
    const w = world({ calling: true });
    let soltar: () => void = () => {};
    w.deps.sleep = () => new Promise<void>((resolve) => (soltar = resolve)); // la cuenta regresiva queda esperando
    const primera = w.round.next();
    await Promise.resolve();
    await w.round.next(); // el operador aprieta Alt+Enter otra vez
    expect(w.log.filter((l) => l === 'piloto-off')).toHaveLength(1); // la segunda ni arrancó
    w.deps.sleep = async () => {};
    soltar();
    await primera;
    expect(calls(w.log)).toEqual(['llamar:2']); // una sola llamada
    await w.round.next(); // ya libre
    expect(calls(w.log)).toEqual(['llamar:2', 'llamar:2']);
  });

  test('un segundo Alt+Enter durante la cuenta regresiva llama ya, sin esperar el resto ni llamar dos veces', async () => {
    const w = world({ calling: true });
    let soltar: () => void = () => {};
    let sleeps = 0;
    w.deps.sleep = () => {
      sleeps++;
      return new Promise<void>((resolve) => (soltar = resolve));
    };
    const primera = w.round.next();
    await Promise.resolve();
    await Promise.resolve();
    await w.round.next(); // Alt+Enter otra vez: «llamá ya»
    soltar();
    await primera;
    expect(sleeps).toBe(1); // cortó la cuenta en el primer segundo
    expect(calls(w.log)).toEqual(['llamar:2']);
  });

  test('siempre se repinta al terminar, también cuando algo corta el camino', async () => {
    for (const w of [world(), world({ calling: true, waitFor: async () => null }), world({ peek: () => ({ message: 'x' }) })]) {
      await w.round.next();
      expect(w.log.at(-1)).toBe('repintar');
    }
  });
});

describe('ronda: Alt+Enter fuera de la cuenta (vía remota)', () => {
  const remote = (log: string[], result: true | string = true): NonNullable<RoundNextDeps['remote']> => ({
    account: () => 'cuenta-R',
    peek: () => ({ accountId: 'cuenta-R', position: 3, round: 1, name: 'Ana' }),
    call: async (id, index, name) => (log.push(`remota:${id}:${index}:${name}`), result),
    commit: (id, p, r) => void log.push(`commit-remoto:${id}:${p}:${r}`),
  });

  test('sin cuenta abierta llama por la vía remota, cuenta y arma el piloto atado a la cuenta de la ronda', async () => {
    const log: string[] = [];
    const w = world({ account: null, remote: remote(log) });
    w.log.push(...log.splice(0));
    await w.round.next();
    const all = [...w.log, ...log];
    expect(all).toContain('remota:cuenta-R:2:Ana');
    expect(all).toContain('commit-remoto:cuenta-R:3:1');
    expect(all).toContain('piloto-on:cuenta-R');
    expect(calls(all)).toEqual([]); // nunca toca botones de la pantalla
  });

  test('si la vía remota falla: avisa el motivo y no cuenta ni arma', async () => {
    const log: string[] = [];
    const w = world({ account: null, remote: remote(log, 'Ese contacto no tiene teléfono') });
    await w.round.next();
    const all = [...w.log, ...log];
    expect(all).toContain('aviso:Ese contacto no tiene teléfono');
    expect(all.some((l) => l.startsWith('commit'))).toBe(false);
    expect(all.some((l) => l.startsWith('piloto-on'))).toBe(false);
  });

  test('en una cuenta abierta sigue usando el botón real, aunque haya ronda remota', async () => {
    const log: string[] = [];
    const w = world({ remote: remote(log) });
    await w.round.next();
    expect(calls(w.log)).toEqual(['llamar:2']);
    expect(log).toEqual([]);
  });

  test('sin cuenta y sin ronda en marcha: solo avisa', async () => {
    const w = world({ account: null, remote: { ...remote([]), account: () => null } });
    await w.round.next();
    expect(w.log).toContain('aviso:Abrí una cuenta para llamar a sus contactos');
  });
});
