import { readFileSync } from 'node:fs';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase } from '../src/db/client.js';
import { REGISTRY } from '../src/modules/rbac/registry.js';
import { prepareDatabase, requireTestDatabase } from './helpers.js';

const databaseUrl = requireTestDatabase();
const statements = readFileSync(new URL('../migrations/0147_izin_game_balap.sql', import.meta.url), 'utf8').split('--> statement-breakpoint');

/** Staging runs migrations but not the seed, so the migration itself must hand out game.manage. */
describe.skipIf(!databaseUrl)('migrasi izin Game Balap', () => {
  const { db, client } = createDatabase(databaseUrl ?? 'postgres://unused:unused@localhost/unused');
  beforeAll(async () => { await prepareDatabase(db); });
  afterAll(async () => { await client.end(); });

  it('grants the page where it is missing, changes nothing where the seed already did', async () => {
    class Rollback extends Error {}
    await expect(db.transaction(async (tx) => {
      const grants = async () => (await tx.execute(sql`SELECT r.code AS role, p.code AS permission FROM role_permissions rp JOIN roles r ON r.id = rp.role_id JOIN permissions p ON p.id = rp.permission_id ORDER BY 1, 2`)) as unknown as { role: string; permission: string }[];
      const migrate = async () => { for (const statement of statements) await tx.execute(sql.raw(statement)); };
      const seeded = [...await grants()];
      await migrate();
      expect([...await grants()]).toEqual(seeded);

      await tx.execute(sql`DELETE FROM role_permissions WHERE permission_id IN (SELECT id FROM permissions WHERE code = 'game.manage')`);
      await tx.execute(sql`DELETE FROM permissions WHERE code = 'game.manage'`);
      expect((await grants()).filter((row) => row.permission === 'game.manage')).toEqual([]);
      await migrate();
      const owners = REGISTRY.filter((entry) => (entry.permissionKeys as readonly string[]).includes('game.manage')).map((entry) => entry.code).sort();
      expect((await grants()).filter((row) => row.permission === 'game.manage').map((row) => row.role)).toEqual(owners);
      expect([...await grants()]).toEqual(seeded);
      throw new Rollback();
    })).rejects.toBeInstanceOf(Rollback);
  });
});
