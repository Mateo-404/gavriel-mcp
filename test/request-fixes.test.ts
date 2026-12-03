import { describe, expect, test } from 'bun:test';
import { ACCESS_TTL_MS,HEAVY_TTL_MS, ResponseCache, isHeavyList, listTtl, warmPaths } from '../src/shared/dedupe';
import { fixEmptySort } from '../src/shared/request-fixes';

describe('fixEmptySort (la lista de cuentas no cargaba por un sortBy vacío)', () => {
  test('quita solo el sortBy vacío de la lista de cuentas y deja lo demás idéntico', () => {
    expect(fixEmptySort('/api/accounts?page=1&limit=25&sortBy=&sortDirection=asc&includeLastEvent=true')).toBe('/api/accounts?page=1&limit=25&sortDirection=asc&includeLastEvent=true');
    expect(fixEmptySort('https://app.gavriel.com.ar/api/accounts?sortBy=&page=2')).toBe('https://app.gavriel.com.ar/api/accounts?page=2');
    expect(fixEmptySort('/api/accounts?sortBy=')).toBe('/api/accounts');
  });

  test('con un orden válido, en otra ruta o con otro método no toca nada', () => {
    const valid = '/api/accounts?page=1&sortBy=name&sortDirection=asc';
    expect(fixEmptySort(valid)).toBe(valid);
    expect(fixEmptySort('/api/accounts/123?sortBy=')).toBe('/api/accounts/123?sortBy=');
    expect(fixEmptySort('/api/tickets?sortBy=')).toBe('/api/tickets?sortBy=');
    expect(fixEmptySort('/api/accounts?sortBy=', 'POST')).toBe('/api/accounts?sortBy=');
    expect(fixEmptySort('/api/accounts')).toBe('/api/accounts');
    expect(fixEmptySort('/api/accounts?xsortBy=&sortBy=name')).toBe('/api/accounts?xsortBy=&sortBy=name');
  });
});

describe('precarga al pasar el mouse por el menú', () => {
  test('solo pantallas conocidas y solo listas de la lista cerrada', () => {
    expect(warmPaths('/tickets')).toEqual(['/api/accounts?limit=100', '/api/users?limit=100']);
    expect(warmPaths('/devices-inventory')).toEqual(['/api/cloud-devices-inventory']);
    for (const href of ['/', '/devices-inventory', '/tickets', '/events']) {
      for (const p of warmPaths(href)) expect(listTtl(p)).toBe(HEAVY_TTL_MS);
    }
    for (const href of ['/dashboard', '/accounts', '/map', '/video', '/security/two-factor', '', null, '/constructor']) expect(warmPaths(href)).toEqual([]);
  });
});

describe('listas pesadas con caché de 2 minutos', () => {
  test('solo los cuatro pedidos exactos de la lista cerrada', () => {
    for (const ok of ['/api/accounts?limit=100', '/api/cloud-devices-inventory', '/api/connections?page=1&limit=30&sortBy=name&sortDirection=asc', 'https://app.gavriel.com.ar/api/cloud-devices-inventory']) {
      expect(isHeavyList(ok)).toBe(true);
    }
    for (const no of ['/api/accounts/map-markers','/api/accounts?limit=25', '/api/accounts?limit=100&page=2', '/api/accounts', '/api/events?page=1&limit=25', '/api/accounts/123', 'https://otro.com/api/cloud-devices-inventory', '/api/connections']) {
      expect(isHeavyList(no)).toBe(false);
    }
  });

  test('vida de cada lista: pesadas 2 min, permisos 5 min, eventos 4 s; las demás no se guardan', () => {
    expect(listTtl('/api/monitoring/all-connections-events-chart')).toBe(HEAVY_TTL_MS);
    expect(listTtl('/api/monitoring/bridge-health-logs?limit=100&sortBy=checkTimestamp&sortDirection=desc')).toBe(HEAVY_TTL_MS);
    expect(listTtl('/api/me/access')).toBe(ACCESS_TTL_MS);
    for (const p of ['/api/ticket-categories', '/api/tickets/status-options', '/api/accounts/technical-companies', '/api/accounts/monitoring-companies', '/api/states']) expect(listTtl(p)).toBe(ACCESS_TTL_MS);
    expect(listTtl('/api/states?x=1')).toBeNull();
    expect(listTtl('/api/users?limit=100')).toBe(HEAVY_TTL_MS);
    expect(listTtl('/api/users?limit=100&page=2')).toBeNull();
    expect(listTtl('/api/users')).toBeNull();
    expect(listTtl('/api/events?page=1&limit=25&includeTotal=false&excludeOperationalEvents=true&sortBy=receivedAt')).toBeNull(); // eventos en vivo: nunca desde memoria
    expect(listTtl('/api/events?accountId=5&page=1')).toBeNull();
    expect(listTtl('/api/events/accounts-with-pending-events')).toBeNull();
    expect(listTtl('/api/me/companies?type=x')).toBeNull();
    expect(listTtl('https://otro.com/api/me/access')).toBeNull();
    expect(listTtl('/api/tickets/stats')).toBeNull();
  });

  test('vive 2 minutos, depende de la sesión y una escritura lo vacía', () => {
    const cache = new ResponseCache(HEAVY_TTL_MS);
    const key = ResponseCache.key('/api/cloud-devices-inventory', 'Bearer A');
    cache.set(key, { status: 200, statusText: 'OK', text: '[]', headers: 'content-type: application/json\r\n' }, 1000);
    expect(cache.get(key, 1000 + HEAVY_TTL_MS - 1)?.text).toBe('[]');
    expect(cache.get(key, 1000 + HEAVY_TTL_MS)).toBeUndefined();
    cache.set(key, { status: 200, statusText: 'OK', text: '[]', headers: '' }, 5000);
    expect(cache.get(ResponseCache.key('/api/cloud-devices-inventory', 'Bearer B'), 5001)).toBeUndefined();
    cache.set(ResponseCache.key('/api/accounts/map-markers', 'Bearer A'), { status: 500, statusText: 'x', text: '', headers: '' }, 5000);
    expect(cache.get(ResponseCache.key('/api/accounts/map-markers', 'Bearer A'), 5001)).toBeUndefined(); // solo 2xx
    cache.clear();
    expect(cache.get(key, 5001)).toBeUndefined();
  });
});
