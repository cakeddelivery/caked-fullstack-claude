import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { eq } from 'drizzle-orm';
import { accountTransactions, otherIncomes } from '../src/db/schema.js';
import { registerClient } from '../src/modules/realtime/hub.js';
import { authHeader, createActor, prepareDatabase, requireTestDatabase, testConfig, tinyJpeg } from './helpers.js';

const databaseUrl = requireTestDatabase();

describe.skipIf(!databaseUrl)('Marketplace banner ads: placements, submissions, and manual verification', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let areaId = '';
  let owner: { userId: string; token: string };
  let ops: { userId: string; token: string };
  let finance: { userId: string; token: string };
  let merchant: { userId: string; token: string };

  const call = (method: 'GET' | 'POST' | 'PATCH', url: string, token: string | null, payload?: unknown, headers: Record<string, string> = {}) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...(token ? authHeader(token) : {}), ...headers, ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });

  beforeAll(async () => {
    ({ areaId } = await prepareDatabase(resources.db));
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3015));
    owner = await createActor(resources.db, 'OWNER', 'Owner Banner');
    ops = await createActor(resources.db, 'OPS_ADMIN', 'Ops Banner');
    finance = await createActor(resources.db, 'FINANCE_ADMIN', 'Finance Banner');
    merchant = await createActor(resources.db, 'MERCHANT', 'Pemilik Toko Banner');
    await call('POST', '/merchant/profile', merchant.token, { name: 'Toko Banner ' + Date.now(), merchant_type: 'SHOP', area_id: areaId, address: 'Jl. Banner No. 1' });
  });
  afterAll(async () => {
    // Banner income lands on today's Laba Rugi and Arus Kas; remove it so report tests sharing this database see only their own figures.
    const booked = await resources.db.select({ id: otherIncomes.id }).from(otherIncomes).where(eq(otherIncomes.kind, 'IKLAN_BANNER'));
    for (const row of booked) {
      await resources.db.delete(accountTransactions).where(eq(accountTransactions.referenceId, row.id));
      await resources.db.delete(otherIncomes).where(eq(otherIncomes.id, row.id));
    }
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('lets only the Owner manage the placement catalog; Ops Admin, Finance Admin and Merchant stay out', async () => {
    expect((await call('POST', '/admin/banner-placements', finance.token, { name: 'Terlarang', price: 50000, duration_days: 7 })).statusCode).toBe(403);
    expect((await call('POST', '/admin/banner-placements', ops.token, { name: 'Terlarang', price: 50000, duration_days: 7 })).statusCode).toBe(403);
    expect((await call('POST', '/admin/banner-placements', merchant.token, { name: 'Terlarang', price: 50000, duration_days: 7 })).statusCode).toBe(403);

    const created = await call('POST', '/admin/banner-placements', owner.token, { name: 'Banner Beranda 7 Hari', description: 'Slot utama halaman depan', price: 50000, duration_days: 7 });
    expect(created.statusCode).toBe(200);
    expect(created.json().data).toMatchObject({ name: 'Banner Beranda 7 Hari', price: 50000, duration_days: 7, status: 'ACTIVE' });

    const viaOwner = await call('POST', '/admin/banner-placements', owner.token, { name: 'Banner Beranda 30 Hari', price: 150000, duration_days: 30 });
    expect(viaOwner.statusCode).toBe(200);

    const list = await call('GET', '/admin/banner-placements', owner.token);
    expect(list.json().data.length).toBeGreaterThanOrEqual(2);

    expect((await call('PATCH', '/admin/banner-placements/' + created.json().data.id, owner.token, { price: 60000 })).json().data.price).toBe(60000);
    expect((await call('PATCH', '/admin/banner-placements/' + created.json().data.id, finance.token, { price: 1 })).statusCode).toBe(403);
  });

  it('lets a Merchant see only ACTIVE placements, submit a banner request, and snapshots price/duration even if the placement changes later', async () => {
    const placement = await call('POST', '/admin/banner-placements', owner.token, { name: 'Banner Kategori 14 Hari', price: 80000, duration_days: 14 });
    const placementId = placement.json().data.id as string;
    const inactive = await call('POST', '/admin/banner-placements', owner.token, { name: 'Banner Nonaktif', price: 20000, duration_days: 3 });
    await call('PATCH', '/admin/banner-placements/' + inactive.json().data.id, owner.token, { status: 'INACTIVE' });

    const activeList = await call('GET', '/merchant/banner-placements', merchant.token);
    expect(activeList.statusCode).toBe(200);
    const names = activeList.json().data.map((row: { name: string }) => row.name);
    expect(names).toContain('Banner Kategori 14 Hari');
    expect(names).not.toContain('Banner Nonaktif');

    const heard: string[] = [];
    const stopListening = registerClient({ keys: new Set(['staff']), send: (topic) => { heard.push(topic); }, close: () => {} }, null);
    const submission = await call('POST', '/merchant/banner-submissions', merchant.token, { placement_id: placementId, banner_image: tinyJpeg(1), payment_proof: tinyJpeg(2) });
    stopListening();
    expect(submission.statusCode).toBe(200);
    expect(heard, 'staff screens are told at once').toContain('review');
    expect(submission.json().data).toMatchObject({ status: 'SUBMITTED', price_amount: 80000, duration_days: 14, placement_name: 'Banner Kategori 14 Hari' });
    const submissionId = submission.json().data.id as string;

    // Price changes after the fact never rewrite what this Merchant already agreed to.
    await call('PATCH', '/admin/banner-placements/' + placementId, owner.token, { price: 999000 });
    const ownList = await call('GET', '/merchant/banner-submissions', merchant.token);
    expect(ownList.json().data.find((row: { id: string }) => row.id === submissionId)).toMatchObject({ price_amount: 80000 });

    // Submitting against an inactive placement is refused outright.
    expect((await call('POST', '/merchant/banner-submissions', merchant.token, { placement_id: inactive.json().data.id, banner_image: tinyJpeg(3), payment_proof: tinyJpeg(4) })).statusCode).toBe(404);
  });

  it('isolates submissions per Merchant, and gates the private payment-proof image to Admin or the owning Merchant only', async () => {
    const placement = await call('POST', '/admin/banner-placements', owner.token, { name: 'Banner Isolasi', price: 30000, duration_days: 7 });
    const submission = await call('POST', '/merchant/banner-submissions', merchant.token, { placement_id: placement.json().data.id, banner_image: tinyJpeg(5), payment_proof: tinyJpeg(6) });
    const submissionId = submission.json().data.id as string;
    const proofFileId = submission.json().data.payment_proof_id as string;
    const bannerFileId = submission.json().data.banner_image_id as string;

    const stranger = await createActor(resources.db, 'MERCHANT', 'Merchant Banner Lain');
    await call('POST', '/merchant/profile', stranger.token, { name: 'Toko Banner Lain ' + Date.now(), merchant_type: 'SHOP', area_id: areaId, address: 'Jl. Banner Lain No. 1' });
    const strangerList = await call('GET', '/merchant/banner-submissions', stranger.token);
    expect(strangerList.json().data.find((row: { id: string }) => row.id === submissionId)).toBeUndefined();

    // Both the payment proof and the banner artwork itself go through the same generic private-file gateway
    // (drivers/service.ts's readFile) — Admin review or the owning Merchant only, a stranger or unrelated admin role never.
    for (const fileId of [proofFileId, bannerFileId]) {
      expect((await app.inject({ url: '/api/v1/files/' + fileId, headers: authHeader(merchant.token) })).statusCode).toBe(200);
      expect((await app.inject({ url: '/api/v1/files/' + fileId, headers: authHeader(ops.token) })).statusCode).toBe(200);
      expect((await app.inject({ url: '/api/v1/files/' + fileId, headers: authHeader(stranger.token) })).statusCode).toBe(404);
      expect((await app.inject({ url: '/api/v1/files/' + fileId, headers: authHeader(finance.token) })).statusCode).toBe(404);
    }
  });

  it('runs the full approve flow into a live public banner, and the reject-then-resubmit flow back to SUBMITTED', async () => {
    const placement = await call('POST', '/admin/banner-placements', owner.token, { name: 'Banner Approve Flow', price: 40000, duration_days: 10 });
    const approved = await call('POST', '/merchant/banner-submissions', merchant.token, { placement_id: placement.json().data.id, banner_image: tinyJpeg(7), payment_proof: tinyJpeg(8) });
    const approvedId = approved.json().data.id as string;

    expect((await call('POST', '/admin/banner-submissions/' + approvedId + '/approve', finance.token, {})).statusCode).toBe(403);
    const approveResult = await call('POST', '/admin/banner-submissions/' + approvedId + '/approve', ops.token, {});
    expect(approveResult.statusCode).toBe(200);
    expect(approveResult.json().data.status).toBe('APPROVED');
    expect(approveResult.json().data.starts_at).toBeTruthy();
    expect(approveResult.json().data.ends_at).toBeTruthy();

    // Approving twice is refused — it is no longer SUBMITTED.
    expect((await call('POST', '/admin/banner-submissions/' + approvedId + '/approve', ops.token, {})).json().error.code).toBe('SUBMISSION_INVALID_STATE');
    // The verified payment is booked once as company income (audit B4).
    const incomes = await resources.db.select().from(otherIncomes).where(eq(otherIncomes.bannerSubmissionId, approvedId));
    expect(incomes).toHaveLength(1);
    expect(incomes[0]).toMatchObject({ kind: 'IKLAN_BANNER', amount: approveResult.json().data.price_amount ?? incomes[0]!.amount });
    expect(incomes[0]!.amount).toBeGreaterThan(0);

    const publicList = await call('GET', '/public/marketplace/banners', null);
    expect(publicList.statusCode).toBe(200);
    const entry = publicList.json().data.find((row: { id: string }) => row.id === approvedId);
    expect(entry).toBeTruthy();
    expect((await app.inject(entry.image_url)).statusCode).toBe(200);

    // Reject-then-resubmit stays on the same submission (no re-picking a placement), per Owner decision 27 Sep 2026.
    const rejectMe = await call('POST', '/merchant/banner-submissions', merchant.token, { placement_id: placement.json().data.id, banner_image: tinyJpeg(9), payment_proof: tinyJpeg(10) });
    const rejectId = rejectMe.json().data.id as string;
    expect((await call('POST', '/admin/banner-submissions/' + rejectId + '/reject', ops.token, { reason: 'Bukti transfer tidak jelas' })).json().data).toMatchObject({ status: 'REJECTED', rejection_reason: 'Bukti transfer tidak jelas' });
    const resubmit = await call('POST', '/merchant/banner-submissions/' + rejectId + '/resubmit-proof', merchant.token, { payment_proof: tinyJpeg(11) });
    expect(resubmit.json().data).toMatchObject({ status: 'SUBMITTED', rejection_reason: null });
    // A submission that is not REJECTED cannot be "resubmitted".
    expect((await call('POST', '/merchant/banner-submissions/' + approvedId + '/resubmit-proof', merchant.token, { payment_proof: tinyJpeg(12) })).json().error.code).toBe('SUBMISSION_INVALID_STATE');

    const queue = await call('GET', '/admin/banner-submissions?status=SUBMITTED', ops.token);
    expect(queue.json().data.map((row: { id: string }) => row.id)).toContain(rejectId);
  });
});
