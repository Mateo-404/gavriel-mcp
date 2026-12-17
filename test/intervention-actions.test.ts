import { describe, expect, test } from 'bun:test';
import {
  MAX_ACCOUNTS,
  parseCategories,
  parseOpenState,
  pickCategoryByCode,
  validateAction,
} from '../src/shared/intervention-actions';

const patch = (over: Record<string, unknown> = {}, path = '/api/interventions/abc123'): unknown => ({
  method: 'PATCH',
  path,
  body: { currentStatus: 'closed', categoryId: 'cat-90', resolution: '.', ...over },
});
const post = (body: unknown, path = '/api/interventions/bulk-transition'): unknown => ({ method: 'POST', path, body });

describe('lista cerrada de acciones (validateAction)', () => {
  test('acepta exactamente las cuatro operaciones de la página', () => {
    expect(validateAction({ method: 'GET', path: '/api/intervention-categories/active' })).not.toBeNull();
    expect(validateAction({ method: 'GET', path: '/api/interventions/account/a-1_B/open' })).not.toBeNull();
    expect(validateAction(post({ accountIds: ['a', 'b'], targetStatus: 'in_progress' }))).not.toBeNull();
    expect(validateAction(patch())).toEqual({ method: 'PATCH', path: '/api/interventions/abc123', body: { currentStatus: 'closed', categoryId: 'cat-90', resolution: '.' } });
  });

  test('rechaza otros métodos, otras rutas y rutas con relleno', () => {
    for (const bad of [
      { method: 'DELETE', path: '/api/interventions/abc' },
      { method: 'PUT', path: '/api/interventions/abc', body: {} },
      { method: 'GET', path: '/api/interventions' },
      { method: 'GET', path: '/api/interventions/account/a-1' }, // la lista completa pesa megas: ya no se pide
      { method: 'GET', path: '/api/interventions/account//open' },
      { method: 'GET', path: '/api/interventions/account/a/b/open' },
      { method: 'GET', path: '/api/interventions/account/a/open?x=1' },
      { method: 'GET', path: '/api/interventions/account/a/open/extra' },
      { method: 'GET', path: 'https://otro.com/api/intervention-categories/active' },
      { method: 'GET', path: '/api/intervention-categories/active', body: { x: 1 } },
      { method: 'GET', path: '/api/accounts?page=1' }, // esa ya tiene su propio puente de lectura
      { method: 'POST', path: '/api/interventions/bulk', body: { accountIds: ['a'], reason: '.' } }, // el cierre masivo de Gavriel no
      { method: 'POST', path: '/api/interventions' },
      { method: 'PATCH', path: '/api/interventions/abc/extra', body: { currentStatus: 'closed', categoryId: 'c', resolution: '.' } },
      { method: 'PATCH', path: '/api/interventions/../x', body: { currentStatus: 'closed', categoryId: 'c', resolution: '.' } },
    ]) {
      expect(validateAction(bad), JSON.stringify(bad)).toBeNull();
    }
    for (const junk of [null, undefined, 'x', 5, [], {}, { method: 'GET' }, { path: '/api/x' }]) expect(validateAction(junk)).toBeNull();
  });

  test('«En intervención»: solo ese estado, de 1 a 20 cuentas distintas y con ids válidos, sin campos de más', () => {
    const ids = (n: number): string[] => Array.from({ length: n }, (_, i) => `acc-${i}`);
    expect(validateAction(post({ accountIds: ids(MAX_ACCOUNTS), targetStatus: 'in_progress' }))).not.toBeNull();
    expect(validateAction(post({ accountIds: ids(MAX_ACCOUNTS + 1), targetStatus: 'in_progress' }))).toBeNull(); // un clic no cierra «todo el panel»
    for (const body of [
      { accountIds: [], targetStatus: 'in_progress' },
      { accountIds: ['a', 'a'], targetStatus: 'in_progress' }, // repetida
      { accountIds: ['a'], targetStatus: 'observation' },
      { accountIds: ['a'], targetStatus: 'closed' },
      { accountIds: ['a'] },
      { accountIds: ['a'], targetStatus: 'in_progress', observationComment: 'x' }, // campo de más
      { accountIds: ['a b'], targetStatus: 'in_progress' },
      { accountIds: ['../x'], targetStatus: 'in_progress' },
      { accountIds: [5], targetStatus: 'in_progress' },
      { accountIds: 'a', targetStatus: 'in_progress' },
      [],
      null,
    ]) {
      expect(validateAction(post(body)), JSON.stringify(body)).toBeNull();
    }
  });

  test('cerrar una intervención: solo «closed» con categoría y resolución (1 a 300 caracteres), sin campos de más', () => {
    expect(validateAction(patch({ resolution: 'x'.repeat(300) }))).not.toBeNull();
    for (const over of [
      { resolution: 'x'.repeat(301) },
      { resolution: '   ' },
      { resolution: '' },
      { resolution: 5 },
      { categoryId: '' },
      { categoryId: 'a b' },
      { categoryId: 7 },
      { currentStatus: 'observation' },
      { currentStatus: 'in_progress' },
      { extra: 'campo de más' },
    ]) {
      expect(validateAction(patch(over)), JSON.stringify(over)).toBeNull();
    }
    expect(validateAction({ method: 'PATCH', path: '/api/interventions/abc', body: { currentStatus: 'closed', categoryId: 'c' } })).toBeNull(); // falta la resolución
  });

  test('devuelve una copia reconstruida: lo que se manda no puede traer nada que no se validó', () => {
    const body = { accountIds: ['a'], targetStatus: 'in_progress' as const };
    const checked = validateAction(post(body)) as { body: { accountIds: string[] } };
    expect(checked.body).not.toBe(body);
    expect(checked.body.accountIds).not.toBe(body.accountIds);
  });
});

describe('lectura de las respuestas de Gavriel', () => {
  test('categorías: arreglo o dentro de data, y «90» solo si es única', () => {
    const list = [
      { id: 'c1', name: '10 - Falsa alarma' },
      { id: 'c90', name: '90 - Sin novedad' },
      { id: 'c91', name: '91 - Otra' },
      { id: 5, name: 'sin id válido' },
      { name: 'sin id' },
      'basura',
    ];
    for (const body of [list, { data: list }]) {
      const cats = parseCategories(body);
      expect(cats.map((c) => c.id)).toEqual(['c1', 'c90', 'c91']);
      expect(pickCategoryByCode(cats, '90')?.id).toBe('c90');
    }
    expect(pickCategoryByCode(parseCategories([{ id: 'a', name: '90 uno' }, { id: 'b', name: '90 - dos' }]), '90')).toBeNull(); // dos: no adivina
    expect(pickCategoryByCode(parseCategories([{ id: 'a', name: '900 otra' }, { id: 'b', name: 'Cat 90' }]), '90')).toBeNull(); // 900 y «Cat 90» no son «90»
    expect(pickCategoryByCode([], '90')).toBeNull();
    expect(parseCategories(null)).toEqual([]);
    expect(parseCategories({ data: 'x' })).toEqual([]);
  });

  test('intervención abierta (/open): con intervención, sin ella, o una forma rara que no se adivina', () => {
    const row = (currentStatus: string, closedAt: string | null = null): Record<string, unknown> => ({ id: 'int-1', currentStatus, closedAt, createdAt: '2026-12-03T02:55:49Z', account: { id: 'a' } });
    expect(parseOpenState({ openIntervention: row('observation'), pendingEventsCount: 2 })).toEqual({ open: { id: 'int-1', closedAt: null, currentStatus: 'observation' }, pending: 2 });
    expect(parseOpenState({ openIntervention: null, pendingEventsCount: 1 })).toEqual({ open: null, pending: 1 });
    expect(parseOpenState({ openIntervention: null })).toEqual({ open: null, pending: null });
    for (const weird of [null, 'x', [], {}, { openIntervention: 'x' }, { openIntervention: { currentStatus: 'in_progress' } }, { openIntervention: { id: 'a b' } }]) {
      expect(parseOpenState(weird), JSON.stringify(weird)).toBeNull();
    }
  });
});

describe('pasar a observación', () => {
  const path = '/api/interventions/abc123';
  test('acepta solo el estado con comentario opcional y corto', () => {
    expect(validateAction({ method: 'PATCH', path, body: { currentStatus: 'observation' } })).toEqual({ method: 'PATCH', path, body: { currentStatus: 'observation' } });
    expect(validateAction({ method: 'PATCH', path, body: { currentStatus: 'observation', observationComment: 'volver a llamar' } })).not.toBeNull();
    expect(validateAction({ method: 'PATCH', path, body: { currentStatus: 'observation', observationComment: 'x'.repeat(301) } })).toBeNull();
    expect(validateAction({ method: 'PATCH', path, body: { currentStatus: 'observation', categoryId: 'a' } })).toBeNull();
    expect(validateAction({ method: 'PATCH', path, body: { currentStatus: 'in_progress' } })).toBeNull();
  });
});
