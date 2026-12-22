import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const sources = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? sources(join(dir, entry.name)) : entry.name.endsWith('.ts') ? [join(dir, entry.name)] : []));

describe('web code and the content security policy', () => {
  // connect-src is 'self': fetch() of a blob: URL is refused by the browser, which made "Ukur Ulang Jaket 14 Hari" fail for every photo.
  it('only fetches same-origin addresses; a private file is read with getFileBlob', () => {
    const calls = sources('src/web').flatMap((file) => [...readFileSync(file, 'utf8').matchAll(/\bfetch\(([^)]{0,40})/g)].map((match) => file + ': ' + match[1]));
    expect(calls.length).toBeGreaterThan(3);
    expect(calls.filter((call) => !/: (?:['`]\/api\/v1\/|location\.pathname)/.test(call))).toEqual([]);
  });
});
