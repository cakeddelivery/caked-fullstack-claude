import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { gamePrizes, gameRuns, rewards } from '../src/db/schema.js';
import { expectedScore, judgeRun, levelOfDistance, shortName } from '../src/modules/game/rules.js';
import { createGameService, currentMonth } from '../src/modules/game/service.js';
import { authHeader, createActor, createCustomer, idem, prepareDatabase, requireTestDatabase, testConfig, uniquePhone } from './helpers.js';

const databaseUrl = requireTestDatabase();

describe('Game Balap: aturan skor', () => {
  it('menghitung ulang skor dari jarak dan koin, bonus Koin Emas maksimal 15%', () => {
    expect(expectedScore(1000, 10, 0)).toBe(1100);
    expect(expectedScore(1000, 10, 3)).toBe(1115);
    expect(levelOfDistance(0)).toBe(1);
    expect(levelOfDistance(600)).toBe(3);
  });
  it('hanya menandai permainan yang janggal, skor tetap dihitung ulang', () => {
    const clean = judgeRun({ score: 1100, distance: 1000, coins: 10, level: 4, duration_ms: 60_000 }, 60_500, 0);
    expect(clean).toEqual({ score: 1100, flags: [] });
    const cheat = judgeRun({ score: 999_999, distance: 1000, coins: 10, level: 4, duration_ms: 60_000 }, 60_500, 0);
    expect(cheat.score).toBe(1100);
    expect(cheat.flags).toContain('SKOR_TIDAK_COCOK');
    expect(judgeRun({ score: 50_000, distance: 50_000, coins: 0, level: 167, duration_ms: 5000 }, 5000, 0).flags).toContain('JARAK_TIDAK_WAJAR');
  });
  it('menandai larian yang dibuka lebih dari 30 menit (audit N22)', () => {
    const long = judgeRun({ score: 1100, distance: 1000, coins: 10, level: 4, duration_ms: 60_000 }, 31 * 60_000, 0);
    expect(long.flags).toContain('LARIAN_TERLALU_LAMA');
  });
  it('memendekkan nama di ranking', () => { expect(shortName('Bayu Setiawan Putra')).toBe('Bayu S.'); expect(shortName('  ')).toBe('Pemain'); });
});

describe.skipIf(!databaseUrl)('Game Balap: API pelanggan dan Owner', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  const db = resources.db;
  let app: Awaited<ReturnType<typeof buildApp>>;
  const json = { 'content-type': 'application/json' };
  const call = (method: 'GET' | 'POST' | 'PUT', url: string, token: string | null, payload?: unknown) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...(token ? authHeader(token) : {}), ...idem(), ...(payload === undefined ? {} : json) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
  const guest = async (name: string): Promise<string> => (await call('POST', '/auth/guest', null, { whatsapp_number: uniquePhone(), name })).json().data.session.access_token as string;

  beforeAll(async () => { await prepareDatabase(db); process.env.GAME_FIRST_MONTH = '2026-01'; app = await buildApp(testConfig(databaseUrl!, storageDir, 3075)); }, 60_000);
  afterAll(async () => { await app?.close(); await resources.client.end(); rmSync(storageDir, { recursive: true, force: true }); });

  it('pelanggan baru dapat 30 poin awal sekali, tanpa sesi pelanggan ditolak', async () => {
    expect((await call('GET', '/customer/game/state', null)).statusCode).toBe(401);
    const token = await guest('Pemain Satu');
    const first = (await call('GET', '/customer/game/state', token)).json().data;
    expect(first.points).toBe(30);
    expect((await call('GET', '/customer/game/state', token)).json().data.points).toBe(30);
  });

  it('memulai dan mengirim skor, skor palsu dihitung ulang dan ditandai', async () => {
    const token = await guest('Pemain Dua');
    const run = (await call('POST', '/customer/game/runs', token)).json().data as { run_id: string };
    const done = await call('POST', `/customer/game/runs/${run.run_id}/finish`, token, { score: 9_000_000, distance: 800, coins: 10, level: 3, duration_ms: 1000 });
    expect(done.statusCode, done.body).toBe(200);
    expect(done.json().data.score).toBe(900);
    expect(done.json().data.rank).toBeGreaterThanOrEqual(1);
    expect((await call('POST', `/customer/game/runs/${run.run_id}/finish`, token, { score: 900, distance: 800, coins: 10, level: 3, duration_ms: 1000 })).statusCode).toBe(409);
    const [row] = await db.select().from(gameRuns).where(eq(gameRuns.id, run.run_id));
    expect(row!.flagged).toBe(true);
  });

  it('Garasi: beli lewat keranjang, poin kurang ditolak, tidak bisa lewat level 3', async () => {
    const token = await guest('Pemain Tiga');
    const ok = await call('POST', '/customer/game/purchase', token, { items: [{ kind: 'UPGRADE', key: 'shield' }] });
    expect(ok.statusCode, ok.body).toBe(200);
    expect(ok.json().data.state.points).toBe(0);
    expect(ok.json().data.state.upgrades.shield).toBe(1);
    const short = await call('POST', '/customer/game/purchase', token, { items: [{ kind: 'UPGRADE', key: 'magnet' }] });
    expect(short.statusCode).toBe(409);
    expect((await call('POST', '/customer/game/skin', token, { skin: 'red' })).statusCode).toBe(409);
  });

  it('Owner melihat ringkasan; pelanggan tidak boleh; diskualifikasi mengeluarkan skor dari ranking', async () => {
    const owner = await createActor(db, 'OWNER', 'Owner Game', { type: 'GLOBAL' }, { elevated: true });
    const customer = await createCustomer(db);
    expect((await call('GET', '/admin/game/summary', customer.token)).statusCode).toBe(403);
    expect((await call('GET', '/admin/game/summary', owner.token)).statusCode).toBe(200);
    const token = await guest('Pemain Empat');
    const run = (await call('POST', '/customer/game/runs', token)).json().data as { run_id: string };
    await call('POST', `/customer/game/runs/${run.run_id}/finish`, token, { score: 120, distance: 100, coins: 2, level: 1, duration_ms: 500 });
    const dq = await call('POST', `/admin/game/runs/${run.run_id}/disqualify`, owner.token, { reason: 'Skor tidak masuk akal' });
    expect(dq.statusCode, dq.body).toBe(200);
    expect((await call('GET', '/customer/game/state', token)).json().data.best_score).toBe(0);
    expect((await call('POST', `/admin/game/runs/${run.run_id}/restore`, owner.token, { reason: 'Sudah dicek, aman' })).statusCode).toBe(200);
    expect((await call('GET', '/customer/game/state', token)).json().data.best_score).toBe(120);
  });

  it('tutup bulan: larian bertanda curiga tidak menang hadiah (audit N22)', async () => {
    const month = '2026-03';
    await db.delete(gamePrizes).where(eq(gamePrizes.month, month));
    await db.delete(gameRuns).where(eq(gameRuns.month, month));
    const names = [['Bertanda', 9000, true], ['Bersih Satu', 5000, false], ['Bersih Dua', 4000, false], ['Bersih Tiga', 3000, false]] as const;
    const made = [];
    for (const [name, score, flagged] of names) {
      const c = await createCustomer(db, { name });
      made.push(c);
      await db.insert(gameRuns).values({ customerId: c.customerId, month, status: 'FINISHED', startedAt: new Date(), finishedAt: new Date(), score, distance: score, coins: 0, level: 1, durationMs: 1000, flagged, flagReason: flagged ? 'LARIAN_TERLALU_LAMA' : null });
    }
    expect((await createGameService(db).closeMonth(month, 'test-flag-close', null)).created).toBe(3);
    const prizes = await db.select().from(gamePrizes).where(eq(gamePrizes.month, month));
    expect(prizes.map((p) => p.customerId)).not.toContain(made[0]!.customerId);
  });

  it('tutup bulan: tiga terbaik dapat voucher, ulang tutup tidak menggandakan, hadiah bisa dibatalkan Owner', async () => {
    const owner = await createActor(db, 'OWNER', 'Owner Hadiah', { type: 'GLOBAL' }, { elevated: true });
    const month = '2026-02';
    await db.delete(gamePrizes).where(eq(gamePrizes.month, month));
    await db.delete(gameRuns).where(eq(gameRuns.month, month));
    const players = [];
    for (const [name, score] of [['Juara Satu', 5000], ['Juara Dua', 4000], ['Juara Tiga', 3000], ['Juara Empat', 2000]] as const) {
      const c = await createCustomer(db, { name });
      players.push(c);
      await db.insert(gameRuns).values({ customerId: c.customerId, month, status: 'FINISHED', startedAt: new Date(), finishedAt: new Date(), score, distance: score, coins: 0, level: 1, durationMs: 1000 });
    }
    const service = createGameService(db);
    expect((await service.closeMonth(month, 'test-close', null)).created).toBe(3);
    expect((await service.closeMonth(month, 'test-close-2', null)).created).toBe(0);
    const prizes = await db.select().from(gamePrizes).where(eq(gamePrizes.month, month));
    expect(prizes.map((p) => p.amount).sort((a, b) => b - a)).toEqual([30_000, 20_000, 10_000]);
    const mine = (await call('GET', '/customer/game/prizes', players[0]!.token)).json().data;
    expect(JSON.stringify(mine)).toContain('30000');
    const claim = await call('POST', '/customer/game/prizes/claim', players[0]!.token);
    expect(claim.statusCode, claim.body).toBe(200);
    expect(claim.json().data.amount).toBe(30_000);
    expect(JSON.stringify((await call('GET', '/customer/game/prizes', players[0]!.token)).json().data)).toContain('CLAIMED');
    const first = prizes.find((p) => p.rank === 1)!;
    expect((await call('POST', `/admin/game/prizes/${first.id}/cancel`, owner.token, { reason: 'Uji pembatalan' })).statusCode).toBe(200);
    const [reward] = await db.select().from(rewards).where(eq(rewards.id, first.rewardId!));
    expect(reward!.status).not.toBe('AVAILABLE');
    void currentMonth;
  });

  it('pengaturan hadiah hanya lewat izin game.manage', async () => {
    const owner = await createActor(db, 'OWNER', 'Owner Atur', { type: 'GLOBAL' }, { elevated: true });
    const finance = await createActor(db, 'FINANCE_ADMIN', 'Finance Game');
    const cfg = (await call('GET', '/admin/game/config', owner.token)).json().data;
    expect(cfg.prizes).toEqual([30_000, 20_000, 10_000]);
    expect((await call('PUT', '/admin/game/config', finance.token, cfg)).statusCode).toBe(403);
    expect((await call('PUT', '/admin/game/config', owner.token, { ...cfg, prizes: [40_000, 20_000, 10_000] })).statusCode).toBe(200);
    expect((await call('PUT', '/admin/game/config', owner.token, cfg)).statusCode).toBe(200);
  });
});
