import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// During a rolling deploy the new migrations run while the OLD app is still serving (deploy/rolling/deploy.sh), so a
// migration must not take away something the old code uses. Add first, remove in a later release. A statement that has
// been checked to be safe (or a release done with downtime on purpose) says so with a comment line:
//   -- aman-rolling: <reason>
const FIRST_CHECKED = 148;
const BREAKING = /\b(DROP\s+(TABLE|COLUMN|TYPE)|RENAME\s+(TO|COLUMN)|SET\s+NOT\s+NULL|ALTER\s+COLUMN\s+\S+\s+(SET\s+DATA\s+)?TYPE)\b/i;

export const breaksOldVersion = (sql: string): boolean => !/^--\s*aman-rolling:\s*\S/m.test(sql) && BREAKING.test(sql.replace(/^\s*--.*$/gm, ''));

describe('migrations stay compatible with the running version', () => {
  it('recognises a breaking statement and an explicit exception', () => {
    expect(breaksOldVersion('ALTER TABLE "a" DROP COLUMN "b";')).toBe(true);
    expect(breaksOldVersion('ALTER TABLE "a" RENAME COLUMN "b" TO "c";')).toBe(true);
    expect(breaksOldVersion('ALTER TABLE "a" ADD COLUMN "b" text;')).toBe(false);
    expect(breaksOldVersion('-- aman-rolling: no code reads it since last release\nALTER TABLE "a" DROP COLUMN "b";')).toBe(false);
  });

  it('has no unexplained breaking statement in new migrations', () => {
    const folder = new URL('../migrations/', import.meta.url);
    const offenders = readdirSync(folder).filter((name) => name.endsWith('.sql') && Number(name.slice(0, 4)) >= FIRST_CHECKED)
      .filter((name) => breaksOldVersion(readFileSync(new URL(name, folder), 'utf8')));
    expect(offenders).toEqual([]);
  });
});
