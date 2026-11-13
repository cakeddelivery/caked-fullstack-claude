import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Drizzle applies only migrations whose `when` is newer than the last one already applied. A new migration stamped
// earlier than its predecessor is silently skipped on a database that is already migrated (it happened with 0091 on
// 13 Nov 2026 and broke every sign-in on production), so the journal must be strictly increasing.
describe('migration journal', () => {
  const journal = JSON.parse(readFileSync(new URL('../migrations/meta/_journal.json', import.meta.url), 'utf8')) as { entries: { idx: number; tag: string; when: number }[] };
  it('lists migrations with strictly increasing timestamps', () => {
    const outOfOrder = journal.entries.filter((entry, index) => index > 0 && entry.when <= journal.entries[index - 1]!.when).map((entry) => entry.tag);
    expect(outOfOrder).toEqual([]);
  });
});
