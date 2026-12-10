/**
 * `bun test` con los archivos en orden alfabético fijo. Algunos tests comparten el `document` y escuchas globales de happy-dom
 * entre archivos; en Windows el sistema los lista en orden alfabético y pasan, pero en Linux (GitHub Actions) el orden es otro y
 * fallaban por escuchas de otros archivos. Así el orden es el mismo en todas las máquinas. Los argumentos extra pasan tal cual.
 */
import { Glob } from 'bun';
import { spawnSync } from 'node:child_process';

const files = [...new Glob('test/**/*.test.ts').scanSync('.')].map((f) => f.replaceAll('\\', '/')).sort();
const result = spawnSync('bun', ['test', ...process.argv.slice(2), ...files.map((f) => `./${f}`)], { stdio: 'inherit' });
process.exit(result.status ?? 1);
