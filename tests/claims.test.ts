import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { accountTransactions, companyAccounts, payments, setupCharges } from '../src/db/schema.js';
import { regionKey } from '../src/modules/master/region.js';
import { authHeader, createActor, createArea, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig, tinyJpeg, uniquePhone, withDriverParties } from './helpers.js';

const databaseUrl = requireTestDatabase();

describe.skipIf(!databaseUrl)('Transfer claims (Klaim TF)', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  let app: Awaited<ReturnType<typeof buildApp>>;
  let areaId = '';
  let finance: { userId: string; token: string };
  let ops: { userId: string; token: string };
  let accountId = '';

  const call = (method: 'GET' | 'POST', url: string, token: string, payload?: unknown, headers: Record<string, string> = {}) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...authHeader(token), ...headers, ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
  const order = async (token: string, method: 'CASH_COD' | 'BANK_TRANSFER') => (await call('POST', '/driver/orders', token, withDriverParties({
    service_code: 'ED_SEND', customer_name: 'Bu Sari', customer_whatsapp: uniquePhone(), pickup: { address: 'Toko Berkah, Jl. Lamongrejo 12' },
    destination: { address: 'Perumahan Deltasari Blok C7', region_name: 'Lamongan Kota' }, tariff_type: 'LAMKOT', route: 'BEDA_ARAH', order_count: 1, payment_method: method,
    ...(method === 'BANK_TRANSFER' ? { payment_proof: tinyJpeg(9) } : {}),
  }), idem())).json().data as { id: string };
  const finish = async (token: string, orderId: string) => {
    for (const step of ['GOING_TO_PICKUP', 'ARRIVED_PICKUP', 'PICKED_UP', 'GOING_TO_CUSTOMER', 'ARRIVED_CUSTOMER', 'COMPLETED']) expect((await call('POST', '/driver/orders/' + orderId + '/progress', token, { progress_type: step })).statusCode).toBe(200);
  };
  const claimOf = async (orderId: string) => (await resources.db.select().from(payments).where(eq(payments.orderId, orderId)))[0]!.claimStatus;

  beforeAll(async () => {
    await prepareDatabase(resources.db);
    areaId = await createArea(resources.db, 'CLM');
    await resources.db.insert(setupCharges).values({ areaId, regionName: 'Lamongan Kota', regionKey: regionKey('Lamongan Kota'), tariffType: 'LAMKOT', amount: 10000 });
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3010));
    finance = await createActor(resources.db, 'FINANCE_ADMIN', 'Finance Claim', { type: 'GLOBAL' }, { elevated: true });
    ops = await createActor(resources.db, 'OPS_ADMIN', 'Ops Claim');
    const [account] = await resources.db.insert(companyAccounts).values({ name: 'BRI Klaim TF Uji', type: 'PASS_THROUGH' }).returning();
    accountId = account!.id;
  });
  afterAll(async () => {
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('refuses to pay a claim from an account that does not exist or is no longer active', async () => {
    const driver = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
    const transfer = await order(driver.token, 'BANK_TRANSFER');
    await finish(driver.token, transfer.id);
    const claim = (await call('POST', '/driver/claims', driver.token, { order_ids: [transfer.id] }, idem())).json().data;
    const [inactive] = await resources.db.insert(companyAccounts).values({ name: 'Rekening Tutup', type: 'PASS_THROUGH', status: 'INACTIVE' }).returning();
    for (const bad of ['00000000-0000-4000-8000-000000000000', inactive!.id]) {
      const refused = await call('POST', '/admin/finance/claims/' + claim.id + '/review', finance.token, { decision: 'PAY', proof: tinyJpeg(5), account_id: bad });
      expect(refused.statusCode).toBe(422);
      expect(refused.json().error.code).toBe('ACCOUNT_INVALID');
    }
    expect(await claimOf(transfer.id)).toBe('SUBMITTED');
    expect((await call('POST', '/admin/finance/claims/' + claim.id + '/review', finance.token, { decision: 'PAY', proof: tinyJpeg(5), account_id: accountId })).statusCode).toBe(200);
  });

  it('lets a driver claim finished transfer orders in one batch and Finance pay it out with proof', async () => {
    const driver = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
    const transferA = await order(driver.token, 'BANK_TRANSFER');
    const transferB = await order(driver.token, 'BANK_TRANSFER');
    const cash = await order(driver.token, 'CASH_COD');
    const unfinished = await order(driver.token, 'BANK_TRANSFER');
    for (const item of [transferA, transferB, cash]) await finish(driver.token, item.id);

    const eligible = (await call('GET', '/driver/claims/eligible', driver.token)).json().data;
    expect(eligible.items.map((item: { order_id: string }) => item.order_id).sort()).toEqual([transferA.id, transferB.id].sort());
    expect(eligible.total_amount).toBe(2 * 14000);
    expect((await call('GET', '/driver/claims/eligible', ops.token)).statusCode).toBe(403);

    // Cash orders, unfinished orders and other drivers' orders cannot be claimed.
    for (const bad of [cash.id, unfinished.id]) {
      const refused = await call('POST', '/driver/claims', driver.token, { order_ids: [transferA.id, bad] }, idem());
      expect(refused.statusCode).toBe(422);
      expect(refused.json().error.code).toBe('CLAIM_ORDER_INVALID');
    }
    const stranger = await createDriver(resources.db, areaId);
    expect((await call('POST', '/driver/claims', stranger.token, { order_ids: [transferA.id] }, idem())).statusCode).toBe(422);
    expect(await claimOf(transferA.id)).toBe('NOT_CLAIMED');

    const claimed = await call('POST', '/driver/claims', driver.token, { order_ids: [transferA.id, transferB.id] }, idem());
    expect(claimed.statusCode).toBe(201);
    const claim = claimed.json().data;
    expect(claim).toMatchObject({ status: 'SUBMITTED', total_amount: 28000 });
    expect(claim.claim_number).toMatch(/^KTF-\d{6}-\d{4}$/);
    expect(await claimOf(transferA.id)).toBe('SUBMITTED');
    const again = await call('POST', '/driver/claims', driver.token, { order_ids: [transferA.id] }, idem());
    expect(again.statusCode).toBe(422);

    expect((await call('GET', '/admin/finance/claims?status=SUBMITTED', ops.token)).statusCode).toBe(403);
    const listed = (await call('GET', '/admin/finance/claims?status=SUBMITTED', finance.token)).json().data;
    const listedClaim = listed.find((item: { id: string }) => item.id === claim.id);
    expect(listedClaim).toMatchObject({ driver_code: expect.stringMatching(/^DRE-/), total_amount: 28000 });
    // The customer's own transfer proof, surfaced per order so Finance can check it before paying (Owner, 11 Okt 2026).
    type ItemWithProof = { order_id: string; proof_asset_id: string | null };
    expect(listedClaim.items.every((item: ItemWithProof) => Boolean(item.proof_asset_id))).toBe(true);
    const [paymentA] = await resources.db.select().from(payments).where(eq(payments.orderId, transferA.id));
    expect(listedClaim.items.find((item: ItemWithProof) => item.order_id === transferA.id).proof_asset_id).toBe(paymentA!.proofAssetId);
    const readProof = await call('GET', '/files/' + listedClaim.items[0].proof_asset_id, finance.token);
    expect(readProof.statusCode).toBe(200);

    expect((await call('POST', '/admin/finance/claims/' + claim.id + '/review', finance.token, { decision: 'PAY' })).statusCode).toBe(400);
    expect((await call('POST', '/admin/finance/claims/' + claim.id + '/review', finance.token, { decision: 'PAY', proof: tinyJpeg(5) })).statusCode).toBe(400);
    expect((await call('POST', '/admin/finance/claims/' + claim.id + '/review', driver.token, { decision: 'PAY', proof: tinyJpeg(5), account_id: accountId })).statusCode).toBe(403);
    const paid = await call('POST', '/admin/finance/claims/' + claim.id + '/review', finance.token, { decision: 'PAY', proof: tinyJpeg(5), note: 'Transfer BCA', account_id: accountId });
    expect(paid.statusCode).toBe(200);
    expect(paid.json().data.status).toBe('PAID_OUT');
    expect(paid.json().data.account_id).toBe(accountId);
    const accountTx = await resources.db.select().from(accountTransactions).where(eq(accountTransactions.referenceId, claim.id));
    expect(accountTx.map((row) => row.source).sort()).toEqual(['CLAIM_PAYOUT', 'CLAIM_RECEIVED']);
    expect(accountTx.every((row) => row.amount === 28000)).toBe(true);
    expect(await claimOf(transferA.id)).toBe('PAID_OUT');
    const [paidPayment] = await resources.db.select().from(payments).where(eq(payments.orderId, transferA.id));
    expect(paidPayment!.status).toBe('VERIFIED');
    // Cash orders are settled at the door; unclaimed transfers stay open.
    expect((await resources.db.select().from(payments).where(eq(payments.orderId, cash.id)))[0]!.status).toBe('VERIFIED');
    expect((await resources.db.select().from(payments).where(eq(payments.orderId, unfinished.id)))[0]!.status).toBe('SUBMITTED');
    const proofId = paid.json().data.pay_proof_file_id;
    expect((await call('GET', '/files/' + proofId, driver.token)).statusCode).toBe(200);
    expect((await call('GET', '/files/' + proofId, stranger.token)).statusCode).toBe(404);
    expect((await call('POST', '/admin/finance/claims/' + claim.id + '/review', finance.token, { decision: 'REJECT', note: 'salah' })).statusCode).toBe(409);
    expect((await call('GET', '/driver/claims/eligible', driver.token)).json().data.items).toHaveLength(0);
  });

  it('returns the orders to the driver when a claim is rejected', async () => {
    const driver = await createDriver(resources.db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
    const item = await order(driver.token, 'BANK_TRANSFER');
    await finish(driver.token, item.id);
    const claim = (await call('POST', '/driver/claims', driver.token, { order_ids: [item.id] }, idem())).json().data;
    expect((await call('POST', '/admin/finance/claims/' + claim.id + '/review', finance.token, { decision: 'REJECT' })).statusCode).toBe(400);
    const rejected = await call('POST', '/admin/finance/claims/' + claim.id + '/review', finance.token, { decision: 'REJECT', note: 'Bukti tidak sesuai' });
    expect(rejected.json().data).toMatchObject({ status: 'REJECTED', review_note: 'Bukti tidak sesuai' });
    expect(await claimOf(item.id)).toBe('NOT_CLAIMED');
    const retry = await call('POST', '/driver/claims', driver.token, { order_ids: [item.id] }, idem());
    expect(retry.statusCode).toBe(201);
    const own = (await call('GET', '/driver/claims', driver.token)).json().data;
    expect(own.map((row: { status: string }) => row.status)).toEqual(['SUBMITTED', 'REJECTED']);
  });
});
