import { describe, expect, test } from 'bun:test';
import { createEventsNav } from '../../src/content/events-nav';

describe('eventos del panel: una lectura por pasada', () => {
  test('con el memo de la pasada, numbered y cards leen la página una sola vez; sin memo, cada vez', () => {
    document.body.innerHTML = `<div class="monitoring-panel-column-card" id="c1">${Array.from({ length: 12 }, (_, i) => `<div class="monitoring-panel-event-card"><div class="monitoring-panel-card-title">C${i}</div></div>`).join('')}</div>`;
    let reads = 0;
    const visible = (): boolean => (reads++, true);
    const memo = new Map<string, unknown>();
    const once = <T,>(key: string, read: () => T): T => (memo.has(key) ? (memo.get(key) as T) : (memo.set(key, read()), memo.get(key) as T));

    const nav = createEventsNav({ visible, toast: () => {}, once });
    expect(nav.numbered()).toHaveLength(9);
    expect(nav.cards()).toHaveLength(12);
    const perPass = reads;
    expect(perPass).toBe(13); // 1 columna + 12 tarjetas, una sola vez

    reads = 0;
    const plain = createEventsNav({ visible, toast: () => {} });
    plain.numbered();
    plain.cards();
    expect(reads).toBe(26);
  });
});
