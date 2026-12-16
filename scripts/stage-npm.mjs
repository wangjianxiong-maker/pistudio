// Build a registry-sized distribution without rewriting the checkout or desktop bundles.
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';

const groups = {
  vector: ['vectorcraft', 'soundcraft'],
  design: ['designcraft', 'gridcraft'],
  pdf: ['pdfcraft', 'photocraft'],
  word: ['wordcraft', 'excalidraw'],
  slides: ['deckcraft', 'cadcraft'],
};
const read = file => JSON.parse(readFileSync(file, 'utf8'));
const write = (file, value) => writeFileSync(file, JSON.stringify(value, null, 2) + '\n');
const pkg = read('package.json');
const catalog = read('bundled-plugins/catalog.json');
assert.equal(new Set(catalog.map(entry => entry.id)).size, 72);
assert.ok(process.argv[2], 'Specify a new output directory');
const root = resolve(process.argv[2]);
mkdirSync(root);
const main = join(root, 'main');
mkdirSync(join(main, 'bundled-plugins'), { recursive: true });
for (const file of ['bin', 'public', 'LICENSE', 'README.md', 'next.config.ts', 'bundled-plugins/catalog.json']) {
  cpSync(file, join(main, file), { recursive: true });
}
cpSync('.next', join(main, '.next'), { recursive: true,
  filter: file => !['.next/cache', '.next/dev', '.next/standalone'].includes(file.replaceAll('\\', '/')),
});
const packages = {};
for (const [key, ids] of Object.entries(groups)) {
  const name = `${pkg.name}-assets-${key}`;
  const out = join(root, key);
  mkdirSync(out);
  const list = catalog.filter(entry => ids.includes(entry.id));
  assert.equal(list.length, ids.length);
  for (const id of ids) {
    assert.ok(!packages[id]);
    packages[id] = name;
  }
  pkg.dependencies[name] = pkg.version;
  write(join(out, 'package.json'), {
    name, version: pkg.version, description: `PiStudio offline assets for ${ids.join(' and ')}`,
    license: 'SEE LICENSE IN README.md', repository: pkg.repository, files: ['*.gz', 'catalog.json', 'README.md'],
  });
  write(join(out, 'catalog.json'), list);
  writeFileSync(join(out, 'README.md'), `# PiStudio offline assets\n\nInstalled with ${pkg.name}. Each archive retains its own licenses and third-party notices.\n\n` +
    list.map(e => `- ${e.id} ${e.version} — ${e.author}, ${e.license}. [Source](${e.upstream.url})`).join('\n') + '\n');
}
for (const entry of catalog) {
  assert.match(entry.id, /^[a-z0-9-]+$/);
  const file = `${entry.id}.gz`;
  const data = readFileSync(join('bundled-plugins', file));
  assert.equal(createHash('sha256').update(data).digest('hex'), entry.sha256);
  const group = Object.keys(groups).find(key => groups[key].includes(entry.id));
  writeFileSync(join(group ? join(root, group) : join(main, 'bundled-plugins'), file), data);
}
write(join(main, 'bundled-plugins', 'packages.json'), packages);
write(join(main, 'package.json'), pkg);
