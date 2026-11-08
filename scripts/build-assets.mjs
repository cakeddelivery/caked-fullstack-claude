import { createHash } from 'node:crypto';
import { copyFile, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

// Compiled web modules keep their folder layout so relative ES imports resolve under /assets.
const source = 'dist/src/web';
const target = 'public/assets';
await mkdir(target, { recursive: true });
for (const stale of ['ui', 'views', 'shell']) await rm(join(target, stale), { recursive: true, force: true });
await rm(join(target, 'orders.js'), { force: true });

async function copyScripts(directory) {
  for (const entry of await readdir(join(source, directory), { withFileTypes: true })) {
    const relative = join(directory, entry.name);
    if (entry.isDirectory()) { await mkdir(join(target, relative), { recursive: true }); await copyScripts(relative); }
    else if (entry.name.endsWith('.js')) await copyFile(join(source, relative), join(target, relative));
  }
}
await copyScripts('');
for (const file of ['tokens.css', 'auth.css', 'ui.css']) await copyFile('src/web/' + file, join(target, file));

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
