import { describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FILE_BUDGET, TOTAL_JS_BUDGET, verifyBudget } from '../scripts/verify-budget';

/** `dist/` de mentira donde cada archivo "pesa" lo que diga su contenido (el gzip se sustituye por el largo). */
function fakeDist(sizes: Record<string, number>): string {
  const root = mkdtempSync(join(tmpdir(), 'gv-budget-'));
  for (const [file, size] of Object.entries(sizes)) {
    const path = join(root, file);
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(path, 'x'.repeat(size));
  }
  return root;
}
const length = (data: Uint8Array): number => data.length;
const allAt = (size: (limit: number) => number): Record<string, number> => Object.fromEntries(Object.entries(FILE_BUDGET).map(([f, limit]) => [f, size(limit)]));

describe('presupuesto de tamaño', () => {
  test('dentro del tope no hay problemas', () => {
    const root = fakeDist(allAt((limit) => Math.floor(limit * 0.5)));
    try {
      expect(verifyBudget(root, length)).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test('un archivo que pasa su tope se nombra con su tamaño y su tope', () => {
    const root = fakeDist({ ...allAt((limit) => Math.floor(limit * 0.5)), 'content/main.js': FILE_BUDGET['content/main.js']! + 1 });
    try {
      const problems = verifyBudget(root, length);
      expect(problems).toHaveLength(1);
      expect(problems[0]).toContain('content/main.js');
      expect(problems[0]).toContain('el tope es');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test('un archivo del presupuesto que falta es un problema, y el total de JS también tiene tope', () => {
    const root = fakeDist({ 'content/main.js': 10 });
    try {
      expect(verifyBudget(root, length).some((p) => p.startsWith('falta '))).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
    const big = fakeDist({ ...allAt((limit) => Math.floor(limit * 0.9)), 'extra/otro.js': TOTAL_JS_BUDGET });
    try {
      expect(verifyBudget(big, length).some((p) => p.startsWith('el JS total'))).toBe(true);
    } finally {
      rmSync(big, { recursive: true, force: true });
    }
  });
});
