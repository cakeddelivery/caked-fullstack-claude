import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Content hash of everything under public/assets. HTML pages point at /assets/v<hash>/..., and every file under that
 * prefix is served as immutable, so a phone downloads each script module once and later page loads skip the
 * ~100 revalidation round trips that "max-age=0 + ETag" cost on a slow mobile connection. A new build changes the hash,
 * so old caches are never reused for new code. Empty when assets are not built (dev, tests): pages then keep plain /assets/ URLs.
 */
let cached: string | undefined;

function walk(directory: string, found: string[]): void {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) walk(path, found);
    else found.push(path);
  }
}

export function assetVersion(): string {
  if (cached !== undefined) return cached;
  const root = join(process.cwd(), 'public', 'assets');
  if (!existsSync(root)) { cached = ''; return cached; }
  const files: string[] = [];
  walk(root, files);
  files.sort();
  const hash = createHash('sha256');
  for (const file of files) hash.update(file.slice(root.length)).update(readFileSync(file));
  cached = 'v' + hash.digest('hex').slice(0, 10);
  return cached;
}

/** Rewrites the /assets/ URLs of an HTML page to the versioned prefix. */
export function versionAssets(html: string): string {
  const version = assetVersion();
  return version ? html.replace(/(["'(])\/assets\//g, `$1/assets/${version}/`) : html;
}
