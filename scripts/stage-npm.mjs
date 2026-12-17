// Build a registry-sized distribution without rewriting the checkout or desktop bundles.
import { cpSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';

assert.ok(process.argv[2], 'Specify a new output directory');
const root = resolve(process.argv[2]);
mkdirSync(root);
const main = join(root, 'main');
mkdirSync(main);
for (const file of ['bin', 'public', 'LICENSE', 'README.md', 'next.config.ts', 'package.json']) {
  cpSync(file, join(main, file), { recursive: true });
}
cpSync('.next', join(main, '.next'), { recursive: true,
  filter: file => !['.next/cache', '.next/dev', '.next/standalone'].includes(file.replaceAll('\\', '/')),
});
