import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

// The web app is bundled from the TypeScript sources with esbuild: one file per page entry plus shared chunks that
// load on demand (the role shells and views are dynamic imports). Compared with ~120 separate modules this is a handful
// of small requests, which is what dominates load time on a slow 3G phone, and the minified code is also cheaper to parse
// on a low-end CPU. esbuild comes with the build toolchain (tsx/vitest); it is only needed here, never at runtime.
import { build, transform } from 'esbuild';
const target = 'public/assets';
await rm(target, { recursive: true, force: true });
await mkdir(target, { recursive: true });
await build({
  entryPoints: ['app', 'portal', 'marketplace', 'interview', 'riwayat', 'game', 'voucher'].map((name) => 'src/web/' + name + '.ts'),
  outdir: target,
  bundle: true,
  splitting: true,
  format: 'esm',
  target: 'es2020',
  minify: true,
  sourcemap: false,
  chunkNames: 'chunks/[name]-[hash]',
  legalComments: 'none',
  logLevel: 'warning',
});
for (const file of ['tokens.css', 'auth.css', 'ui.css', 'game.css']) {
  const css = await transform(await readFile('src/web/' + file, 'utf8'), { loader: 'css', minify: true });
  await writeFile(join(target, file), css.code);
}

// The service worker's cache-bust version is derived from the shell it actually serves offline (app.js + the three
// top-level stylesheets), so any change to what SHELL caches automatically invalidates old clients' caches on their
// next visit — no developer has to remember to hand-bump a version string (see src/web/sw.js's own comment).
// Versioned assets are cached by URL, so the cache name must roll over with any asset change to drop the old entries.
async function listFiles(directory) {
  const found = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) found.push(...(await listFiles(path))); else found.push(path);
  }
  return found.sort();
}
const hash = createHash('sha256');
for (const file of await listFiles(target)) hash.update(await readFile(file));
const buildHash = hash.digest('hex').slice(0, 10);
const swTemplate = await readFile('src/web/sw.js', 'utf8');
await writeFile('public/sw.js', swTemplate.replace('__BUILD_HASH__', buildHash));

console.info('Web assets built: portal mitra, owner access, customer portal.');
