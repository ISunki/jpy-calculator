import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile, readdir, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const deployment = new URL('https://isunki.github.io/jpy-calculator/');
const read = path => readFile(new URL(path, root), 'utf8');
const [html, sw, manifestText, modules] = await Promise.all([
  read('index.html'), read('sw.js'), read('manifest.json'), readdir(new URL('js/', root)),
]);
const manifest = JSON.parse(manifestText);
const swAssets = [...sw.split('const ASSETS = [')[1].split('];')[0].matchAll(/'([^']+)'/g)].map(match => match[1]);
const resources = new Set([
  './index.html',
  ...[...html.matchAll(/\b(?:src|href)="(\.\/[^"]+)"/g)].map(match => match[1]),
  ...manifest.icons.map(icon => icon.src),
  ...modules.map(file => `./js/${file}`),
]);
assert.equal(new URL(manifest.scope, deployment).href, deployment.href);
assert.equal(new URL(manifest.start_url, deployment).href, deployment.href);
assert.equal(new URL(manifest.id, deployment).href, deployment.href);
assert.equal((await stat(new URL('.nojekyll', root))).isFile(), true);
assert.equal(resources.size, swAssets.length);
for (const file of resources) {
  assert.ok(swAssets.includes(file), `Missing offline asset ${file}`);
  assert.ok(new URL(file, deployment).href.startsWith(deployment.href), `Outside Pages path: ${file}`);
  assert.equal((await stat(new URL(file, root))).isFile(), true);
  if (file.endsWith('.js')) execFileSync(process.execPath, ['--check', fileURLToPath(new URL(file, root))]);
}
execFileSync(process.execPath, ['--check', fileURLToPath(new URL('sw.js', root))]);
for (const icon of manifest.icons) {
  const png = await readFile(new URL(icon.src, root));
  const [width, height] = icon.sizes.split('x').map(Number);
  assert.equal(png.toString('hex', 0, 8), '89504e470d0a1a0a');
  assert.equal(png.readUInt32BE(16), width);
  assert.equal(png.readUInt32BE(20), height);
}
console.log(`Verified ${resources.size} static and offline files, Pages scope, manifest icons and JavaScript syntax.`);
