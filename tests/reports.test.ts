import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db/client.js';
import { setupCharges } from '../src/db/schema.js';
import { postEntry } from '../src/modules/finance/ledger.js';
import { cashBalanceAsOf } from '../src/modules/reports/accounting.js';
import { businessDate } from '../src/shared/time.js';
import { regionKey } from '../src/modules/master/region.js';
import { authHeader, createActor, createArea, createDriver, idem, prepareDatabase, requireTestDatabase, testConfig, tinyJpeg, uniquePhone, withDriverParties } from './helpers.js';

const databaseUrl = requireTestDatabase();

describe.skipIf(!databaseUrl)('Reports: omset, setoran, top-up/klaim, performa', () => {
  const storageDir = mkdtempSync(join(tmpdir(), 'cak-ed-storage-'));
  const resources = createDatabase(databaseUrl!);
  const db = resources.db;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let areaId = '';
  let driver: { userId: string; driverId: string; token: string };
  let ops: { token: string };
  let finance: { token: string };
  let owner: { token: string };
  let cashBaseline = 0;

  const call = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, token: string, payload?: unknown, headers: Record<string, string> = {}) =>
    app.inject({ method, url: '/api/v1' + url, headers: { ...authHeader(token), ...headers, ...(payload === undefined ? {} : { 'content-type': 'application/json' }) }, ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }) });
  const report = (type: string, token: string, days = 7) => call('GET', '/admin/reports?type=' + type + '&days=' + days, token);

  const orderBody = (over: Record<string, unknown> = {}) => withDriverParties({
    service_code: 'ED_SEND', customer_name: 'Bu Sari', customer_whatsapp: uniquePhone(), pickup: { address: 'Toko Berkah' },
    destination: { address: 'Perumahan Deltasari', region_name: 'Lamongan Kota Laporan' }, tariff_type: 'LAMKOT', route: 'BEDA_ARAH', order_count: 1, payment_method: 'CASH_COD', item_description: 'Paket', ...over,
  });
  async function createCompletedOrder(over: Record<string, unknown> = {}) {
    const created = await call('POST', '/driver/orders', driver.token, orderBody(over), idem());
    const order = created.json().data;
    for (const step of ['GOING_TO_PICKUP', 'ARRIVED_PICKUP', 'PICKED_UP', 'GOING_TO_CUSTOMER', 'ARRIVED_CUSTOMER', 'COMPLETED']) {
      await call('POST', '/driver/orders/' + order.id + '/progress', driver.token, { progress_type: step });
    }
    return order;
  }

  beforeAll(async () => {
    await prepareDatabase(db);
    areaId = await createArea(db, 'RPT');
    await db.insert(setupCharges).values({ areaId, regionName: 'Lamongan Kota Laporan', regionKey: regionKey('Lamongan Kota Laporan'), tariffType: 'LAMKOT', amount: 10000 });
    app = await buildApp(testConfig(databaseUrl!, storageDir, 3022));
    driver = await createDriver(db, areaId, { bidStatus: 'ON_BID', currentOperationalState: 'STAY' });
    ops = await createActor(db, 'OPS_ADMIN', 'Ops Laporan');
    finance = await createActor(db, 'FINANCE_ADMIN', 'Finance Laporan', { type: 'GLOBAL' }, { elevated: true });
    owner = await createActor(db, 'OWNER', 'Owner Laporan');
    // The Saldo account is a single shared row across every test file, so snapshot it before this file's own postings.
    cashBaseline = await cashBalanceAsOf(db);
  });
  afterAll(async () => {
    await app?.close();
    await resources.client.end();
    rmSync(storageDir, { recursive: true, force: true });
  });

  it('rejects a role without settlements.read.all', async () => {
    expect((await report('omset', ops.token)).statusCode).toBe(403);
    expect((await report('omset', owner.token)).statusCode).toBe(200);
  });

  it('reports omset, payment composition and daily trend from completed orders', async () => {
    await createCompletedOrder({ payment_method: 'CASH_COD' });
    await createCompletedOrder({ payment_method: 'BANK_TRANSFER', payment_proof: tinyJpeg(7) });
    const response = await report('omset', finance.token);
    expect(response.statusCode).toBe(200);
    const data = response.json().data;
    expect(data.total.completed).toBeGreaterThanOrEqual(2);
    const cod = data.by_payment.find((row: { method: string }) => row.method === 'CASH_COD');
    const transfer = data.by_payment.find((row: { method: string }) => row.method === 'BANK_TRANSFER');
    expect(cod.count).toBeGreaterThanOrEqual(1);
    expect(transfer.count).toBeGreaterThanOrEqual(1);
    expect(data.trend.length).toBe(7);
    expect(data.trend.at(-1).completed).toBeGreaterThanOrEqual(2);
  });

  // Item 4 (11 Okt 2026): the fixed 7/30/90-day pills always end today — there was no way to pick an arbitrary
  // period, so "omset bulan lalu" or any range that doesn't end today could not be seen at all.
  it('reports omset for an explicit date range, not just a rolling N days ending today', async () => {
    const today = businessDate();
    const ranged = await call('GET', '/admin/reports?type=omset&date_from=' + today + '&date_to=' + today, finance.token);
    expect(ranged.statusCode).toBe(200);
    const data = ranged.json().data;
    expect(data.days).toBe(1);
    expect(data.trend).toHaveLength(1);
    expect(data.trend[0].date).toBe(today);
    expect(data.total.completed).toBeGreaterThanOrEqual(2); // the two orders completed just above, today.

    expect((await call('GET', '/admin/reports?type=omset&date_from=2026-02-01&date_to=2026-01-01', finance.token)).statusCode).toBe(400);
    expect((await call('GET', '/admin/reports?type=omset&date_from=2020-01-01&date_to=2026-01-01', finance.token)).statusCode).toBe(400); // over 366 days
  });

  // Filter "Hari Ini" (Cak Ed, 23 Des 2026): satu hari dibaca per jam, dan klik satu jam membuka order jam itu saja.
  it('splits a single day into hours whose totals match the day and the order list of each hour', async () => {
    const today = businessDate();
    const data = (await report('omset', finance.token, 1)).json().data;
    expect(data.hourly).toHaveLength(24);
    expect(data.hourly.reduce((sum: number, row: { completed: number }) => sum + row.completed, 0)).toBe(data.total.completed);
    expect(data.hourly.reduce((sum: number, row: { omset: number }) => sum + row.omset, 0)).toBe(data.total.omset);
    const busy = data.hourly.find((row: { completed: number }) => row.completed > 0);
    const list = (await call('GET', '/admin/reports/orders?basis=completed&date_from=' + today + '&date_to=' + today + '&hour_from=' + busy.hour + '&hour_to=' + busy.hour, finance.token)).json().data;
    expect(list.total_rows).toBe(busy.completed);
    expect((await report('omset', finance.token, 7)).json().data.hourly).toBeUndefined();
  });

  // Klik grafik/kartu (13 Des 2026): daftar order di balik angka harus persis sama dengan angka yang diklik.
  it('lists the orders behind an omset or kepadatan figure, with the same filter and the same totals', async () => {
    const today = businessDate();
    const summary = (await call('GET', '/admin/reports?type=omset&date_from=' + today + '&date_to=' + today, finance.token)).json().data;
    const list = (await call('GET', '/admin/reports/orders?basis=completed&date_from=' + today + '&date_to=' + today, finance.token)).json().data;
    expect(list.total_rows).toBe(summary.total.completed);
    expect(list.total_omset).toBe(summary.total.omset);
    expect(list.total_commission).toBe(summary.total.commission);
    expect(list.rows.length).toBeGreaterThanOrEqual(2);
    expect(list.rows[0]).toEqual(expect.objectContaining({ order_code: expect.any(String), status: 'COMPLETED', region: expect.any(String) }));

    const transfer = (await call('GET', '/admin/reports/orders?basis=completed&date_from=' + today + '&date_to=' + today + '&payment_method=BANK_TRANSFER', finance.token)).json().data;
    const transferSummary = summary.by_payment.find((row: { method: string }) => row.method === 'BANK_TRANSFER');
    expect(transfer.total_rows).toBe(transferSummary.count);

    const density = (await call('GET', '/admin/reports/kepadatan?days=7', finance.token)).json().data;
    const created = (await call('GET', '/admin/reports/orders?basis=created&days=7', finance.token)).json().data;
    expect(created.total_rows).toBe(density.total);
    const busiestHour = (await call('GET', '/admin/reports/orders?basis=created&days=7&hour_from=' + density.peak_hour + '&hour_to=' + density.peak_hour, finance.token)).json().data;
    expect(busiestHour.total_rows).toBe(density.by_hour[density.peak_hour]);
    const busiestDay = (await call('GET', '/admin/reports/orders?basis=created&days=7&weekday=' + density.peak_weekday, finance.token)).json().data;
    expect(busiestDay.total_rows).toBe(density.by_weekday[density.peak_weekday - 1]);

    expect((await call('GET', '/admin/reports/orders?basis=completed', ops.token)).statusCode).toBe(403);
    expect((await call('GET', '/admin/reports/orders?weekday=9', finance.token)).statusCode).toBe(400);
  });

  it('reports today\'s dues/penalty/bpjstk/reward per driver, and negative-balance drivers', async () => {
    const solo = await createDriver(db, areaId);
    await db.transaction((tx) => postEntry(tx, { driverId: solo.driverId, type: 'DAILY_DUES', amount: -4000, businessDate: businessDate(), description: 'Iuran harian' }));
    await db.transaction((tx) => postEntry(tx, { driverId: solo.driverId, type: 'DAILY_REWARD', amount: 6000, businessDate: businessDate(), description: 'Reward harian' }));
    const response = await report('setoran', owner.token);
    expect(response.statusCode).toBe(200);
    const row = response.json().data.drivers.find((item: { driver_id: string }) => item.driver_id === solo.driverId);
    expect(row).toMatchObject({ dues: 4000, penalty: 0, bpjstk: 0, reward: 6000, net: 2000 });

    await db.transaction((tx) => postEntry(tx, { driverId: solo.driverId, type: 'ADJUSTMENT', amount: -2_000_000, businessDate: businessDate(), description: 'Uji saldo minus' }));
    const negatives = (await report('setoran', owner.token)).json().data.negative_balance_drivers;
    expect(negatives.some((item: { driver_id: string }) => item.driver_id === solo.driverId)).toBe(true);
  });

  it('reports top-up totals by status', async () => {
    const submitted = (await call('POST', '/driver/deposits', driver.token, { amount: 75000, proof: tinyJpeg(9), note: 'TF laporan' }, idem())).json().data;
    await call('POST', '/admin/finance/deposits/' + submitted.id + '/review', finance.token, { decision: 'APPROVE' });
    const response = await report('topup-klaim', owner.token);
    expect(response.statusCode).toBe(200);
    expect(response.json().data.deposits.APPROVED.count).toBeGreaterThanOrEqual(1);
    expect(response.json().data.deposits.APPROVED.amount).toBeGreaterThanOrEqual(75000);
    expect(response.json().data.claims).toMatchObject({ SUBMITTED: { count: expect.any(Number) }, PAID_OUT: { count: expect.any(Number) }, REJECTED: { count: expect.any(Number) } });
  });

  it('reports driver performance ranked by omset, with zero rating when none exists', async () => {
    const response = await report('performa', owner.token);
    expect(response.statusCode).toBe(200);
    const row = response.json().data.drivers.find((item: { driver_id: string }) => item.driver_id === driver.driverId);
    expect(row).toBeTruthy();
    expect(row.completed).toBeGreaterThanOrEqual(2);
    expect(row.rating_count).toBe(0);
    expect(row.rating_average).toBe(0);
  });

  it('rejects and accepts operating-expense CRUD by permission', async () => {
    expect((await call('POST', '/admin/expenses', ops.token, { category: 'Sewa', amount: 500000, expense_date: businessDate() }, idem())).statusCode).toBe(403);
    const created = await call('POST', '/admin/expenses', finance.token, { category: 'Sewa', amount: 500000, expense_date: businessDate(), description: 'Sewa kantor' }, idem());
    expect(created.statusCode).toBe(201);
    const expense = created.json().data;
    expect(expense).toMatchObject({ category: 'Sewa', amount: 500000, expense_date: businessDate() });
    const list = await call('GET', '/admin/expenses?limit=50', owner.token);
    expect(list.json().data.some((row: { id: string }) => row.id === expense.id)).toBe(true);
    expect((await call('POST', '/admin/expenses/' + expense.id + '/void', finance.token, { reason: 'x' })).statusCode).toBe(400);
    const voided = await call('POST', '/admin/expenses/' + expense.id + '/void', finance.token, { reason: 'Salah input nominal' });
    expect(voided.statusCode).toBe(200);
    const afterVoid = await call('GET', '/admin/expenses?limit=50', owner.token);
    expect(afterVoid.json().data.find((row: { id: string }) => row.id === expense.id)).toMatchObject({ voided: true, void_reason: 'Salah input nominal' });
  });

  it('computes laba rugi from revenue (commission+dues+penalty), reward expense, and operating expenses', async () => {
    await call('POST', '/admin/expenses', finance.token, { category: 'Listrik & Air', amount: 30000, expense_date: businessDate() }, idem());
    const response = await report('laba-rugi', owner.token);
    expect(response.statusCode).toBe(200);
    const data = response.json().data;
    expect(data.revenue).toBeGreaterThan(0);
    expect(data.reward_expense).toBeGreaterThanOrEqual(6000);
    expect(data.operating_expense).toBeGreaterThanOrEqual(30000);
    expect(data.net).toBe(data.revenue + data.merchant_revenue - data.reward_expense - data.operating_expense);
    expect(data.operating_expense_by_category.some((row: { category: string }) => row.category === 'Listrik & Air')).toBe(true);
  });

  it('takes refunded fees off revenue and shows a written-off driver saldo as an operating expense (Owner, 12 Nov 2026)', async () => {
    const day = businessDate();
    const before = (await report('laba-rugi', owner.token)).json().data;
    const mine = await createDriver(db, areaId, { balanceAmount: 0 });
    await db.transaction(async (tx) => {
      await postEntry(tx, { driverId: mine.driverId, type: 'DAILY_DUES', amount: -4000, businessDate: day, description: 'Iuran uji koreksi' });
      await postEntry(tx, { driverId: mine.driverId, type: 'ADJUSTMENT', amount: 4000, businessDate: day, description: 'Koreksi uji', metadata: { correction: 'uji-koreksi' } });
      await postEntry(tx, { driverId: mine.driverId, type: 'ADJUSTMENT', amount: 9000, businessDate: day, description: 'Tunggakan dihapus uji', metadata: { writeoff: true } });
    });
    const after = (await report('laba-rugi', owner.token)).json().data;
    expect(after.revenue).toBe(before.revenue);
    expect(after.components.find((row: { key: string }) => row.key === 'KOREKSI_POTONGAN').amount).toBe(before.components.find((row: { key: string }) => row.key === 'KOREKSI_POTONGAN').amount - 4000);
    expect(after.operating_expense).toBe(before.operating_expense + 9000);
    expect(after.operating_expense_by_category).toContainEqual({ category: 'Kerugian Driver Tidak Ada Kabar', amount: expect.any(Number) });
    expect(after.net).toBe(after.revenue + after.merchant_revenue - after.reward_expense - after.operating_expense);
    const correction = (await call('GET', '/admin/reports/laba-rugi/detail?component=KOREKSI_POTONGAN&days=7', owner.token)).json().data;
    expect(correction.rows.some((row: { amount: number; description: string }) => row.amount === -4000 && row.description === 'Koreksi uji')).toBe(true);
    const expenses = (await call('GET', '/admin/reports/laba-rugi/detail?component=BIAYA_OPERASIONAL&days=7', owner.token)).json().data;
    expect(expenses.rows.some((row: { party: string; amount: number }) => row.party.startsWith('Kerugian Driver Tidak Ada Kabar') && row.amount === 9000)).toBe(true);
  });

  it('breaks laba rugi into components that add up to the totals, and lists the transactions behind each one', async () => {
    const data = (await report('laba-rugi', owner.token)).json().data;
    const amountOf = (key: string) => data.components.find((row: { key: string }) => row.key === key).amount;
    expect(amountOf('KOMISI') + amountOf('IURAN') + amountOf('DENDA') + amountOf('DENDA_BOLOS') + amountOf('KOREKSI_POTONGAN') + amountOf('BIAYA_ADMIN_TUNAI')).toBe(data.revenue);
    expect(amountOf('BIAYA_ADMIN_MERCHANT')).toBe(data.merchant_revenue);
    expect(amountOf('REWARD') + amountOf('BIAYA_COLLECTOR') + amountOf('BONUS_DRIVER') + amountOf('PROMO_ONGKIR')).toBe(data.reward_expense);
    expect(amountOf('BIAYA_OPERASIONAL')).toBe(data.operating_expense);

    const detailOf = (component: string, token = owner.token) => call('GET', '/admin/reports/laba-rugi/detail?component=' + component + '&days=7', token);
    const commission = (await detailOf('KOMISI')).json().data;
    expect(commission.total_amount).toBe(amountOf('KOMISI'));
    expect(commission.rows.length).toBeGreaterThan(0);
    expect(commission.rows[0]).toMatchObject({ reference: expect.stringMatching(/\S/), party: expect.stringContaining('('), amount: expect.any(Number) });
    const expenses = (await detailOf('BIAYA_OPERASIONAL')).json().data;
    expect(expenses.rows.some((row: { party: string; amount: number }) => row.party === 'Listrik & Air' && row.amount === 30000)).toBe(true);

    expect((await detailOf('REWARD', ops.token)).statusCode).toBe(403);
    expect((await detailOf('TIDAK_ADA')).statusCode).toBe(400);
  });

  it('computes arus kas from the Saldo account only (top-up in, opex out) -- Klaim TF never appears here', async () => {
    const response = await report('arus-kas', owner.token);
    expect(response.statusCode).toBe(200);
    const data = response.json().data;
    expect(data.operating.cash_in.driver_topup).toBeGreaterThanOrEqual(75000);
    expect(data.operating.cash_out).not.toHaveProperty('driver_claim_payout');
    expect(data.net_cash_flow).toBe(data.operating.cash_in.driver_topup - data.operating.cash_out.operating_expense - data.operating.cash_out.driver_refund - data.operating.cash_out.kasbon);
  });

  it('computes neraca as-of-today from the real Saldo account balance, with pass-through accounts shown separately', async () => {
    const response = await call('GET', '/admin/reports?type=neraca', owner.token);
    expect(response.statusCode).toBe(200);
    const data = response.json().data;
    expect(data.assets.total).toBe(data.assets.cash + data.assets.pass_through_cash + data.assets.claim_money_pending + data.assets.receivable_from_drivers + data.assets.receivable_from_merchants + data.assets.receivable_from_kasbon);
    expect(data.liabilities.total).toBe(data.liabilities.payable_to_drivers + data.liabilities.payable_transfer_claims + data.liabilities.payable_bpjs_drivers + data.liabilities.payable_salary + data.liabilities.payable_tax);
    // Built from the journal, so it always balances (audit A1).
    expect(data.unreconciled_difference).toBe(0);
    // This file's own postings: top-up approved (75000) minus the 30000 expense that stayed (the 500000 one was deleted, so it nets to 0).
    expect(data.cash_check.ledger).toBe(cashBaseline + 75000 - 30000);
    expect(Array.isArray(data.pass_through_accounts)).toBe(true);
    expect(typeof data.note).toBe('string');
  });

  it('records pemasukan: modal is equity and financing, bunga bank is income, a void reverses the Saldo entry', async () => {
    expect((await call('POST', '/admin/incomes', ops.token, { kind: 'MODAL', amount: 1000000, income_date: businessDate() }, idem())).statusCode).toBe(403);
    expect((await call('POST', '/admin/incomes', finance.token, { kind: 'SALAH', amount: 1000, income_date: businessDate() }, idem())).statusCode).toBe(400);
    const before = await cashBalanceAsOf(db);
    const labaBefore = (await report('laba-rugi', owner.token)).json().data;
    const neracaBefore = (await call('GET', '/admin/reports?type=neraca', owner.token)).json().data;
    const modal = await call('POST', '/admin/incomes', finance.token, { kind: 'MODAL', amount: 1000000, income_date: businessDate(), description: 'Modal awal' }, idem());
    expect(modal.statusCode).toBe(201);
    const bunga = await call('POST', '/admin/incomes', finance.token, { kind: 'BUNGA_BANK', amount: 25000, income_date: businessDate() }, idem());
    expect(bunga.statusCode).toBe(201);
    expect(await cashBalanceAsOf(db)).toBe(before + 1025000);

    const laba = (await report('laba-rugi', owner.token)).json().data;
    expect(laba.other_revenue).toBe(25000);
    expect(laba.net - labaBefore.net).toBe(25000 - 125); // bunga is turnover: PPh Final 0,5% is booked as Beban Pajak
    expect(laba.components.find((item: { key: string }) => item.key === 'PENDAPATAN_LAIN').amount).toBe(25000);
    const detail = await call('GET', '/admin/reports/laba-rugi/detail?component=PENDAPATAN_LAIN&days=7', owner.token);
    expect(detail.statusCode).toBe(200);
    expect(detail.json().data.rows).toHaveLength(1);

    const flow = (await report('arus-kas', owner.token)).json().data;
    expect(flow.operating.cash_in.other_income).toBe(25000);
    expect(flow.financing.capital).toBe(1000000);
    expect(flow.net_cash_flow).toBe(flow.operating.net + 1000000);

    const neraca = (await call('GET', '/admin/reports?type=neraca', owner.token)).json().data;
    // Modal disetor now also holds every rekening's saldo awal (audit A1), so compare with the figure before this test's modal.
    expect(neraca.equity.paid_in_capital - neracaBefore.equity.paid_in_capital).toBe(1000000);
    expect(neraca.equity.total).toBe(neraca.equity.paid_in_capital + neraca.equity.prive + neraca.equity.retained_earnings + neraca.equity.unclassified_corrections);
    expect(neraca.unreconciled_difference).toBe(0);

    const voided = await call('POST', '/admin/incomes/' + modal.json().data.id + '/void', finance.token, { reason: 'Salah input modal' });
    expect(voided.statusCode).toBe(200);
    expect(await cashBalanceAsOf(db)).toBe(before + 25000);
    expect((await call('POST', '/admin/incomes/' + modal.json().data.id + '/void', finance.token, { reason: 'Salah input modal' })).statusCode).toBe(409);
    const list = await call('GET', '/admin/incomes?limit=50', owner.token);
    expect(list.json().data.find((row: { id: string }) => row.id === modal.json().data.id)).toMatchObject({ voided: true });
    // Leave the shared test database as found: other files assert Laba Rugi / Arus Kas totals without any Pemasukan.
    expect((await call('POST', '/admin/incomes/' + bunga.json().data.id + '/void', finance.token, { reason: 'Bersihkan data tes' })).statusCode).toBe(200);
    expect(await cashBalanceAsOf(db)).toBe(before);
  });

  it('builds the yearly PPh Final recap: turnover per month, tax due at 0.5%, and the settlement list', async () => {
    const year = Number(businessDate().slice(0, 4));
    const response = await call('GET', '/admin/reports/pajak/rekap?year=' + year, owner.token);
    expect(response.statusCode).toBe(200);
    const data = response.json().data;
    expect(data.rate).toBe(0.005);
    expect(data.months).toHaveLength(12);
    for (const row of data.months) {
      expect(row.tax_due).toBe(Math.round(Math.max(row.turnover, 0) * 0.005));
      expect(row.turnover).toBe(row.breakdown.driver + row.breakdown.merchant + row.breakdown.other);
      expect(row.due_date).toMatch(/^\d{4}-\d{2}-15$/);
    }
    expect(data.totals.tax_due).toBe(data.months.reduce((sum: number, row: { tax_due: number }) => sum + row.tax_due, 0));
    expect((await call('GET', '/admin/reports/pajak/rekap?year=' + year, ops.token)).statusCode).toBe(403);
    const doc = await call('GET', '/admin/reports/document?type=pajak&year=' + year, owner.token);
    expect(doc.statusCode).toBe(200);
    expect(doc.json().data.tables.map((table: { title: string }) => table.title)).toContain('Catatan setoran (NTPN)');
    expect((await call('GET', '/admin/reports/export.xlsx?type=pajak&year=' + year, owner.token)).statusCode).toBe(200);
  });

  it('summarizes the current month vs the previous month with a status and a monthly series', async () => {
    expect((await call('GET', '/admin/reports/bulanan?months=3', ops.token)).statusCode).toBe(403);
    const response = await call('GET', '/admin/reports/bulanan?months=3', owner.token);
    expect(response.statusCode).toBe(200);
    const data = response.json().data;
    expect(data.series).toHaveLength(3);
    expect(data.series.at(-1)).toMatchObject(data.current);
    expect(['LABA', 'RUGI', 'IMPAS']).toContain(data.status);
    expect(data.status).toBe(data.current.net > 0 ? 'LABA' : data.current.net < 0 ? 'RUGI' : 'IMPAS');
  });

  it('summarizes a whole year month by month against the year before', async () => {
    expect((await call('GET', '/admin/reports/tahunan', ops.token)).statusCode).toBe(403);
    expect((await call('GET', '/admin/reports/tahunan?year=1999', owner.token)).statusCode).toBe(400);
    const response = await call('GET', '/admin/reports/tahunan', owner.token);
    expect(response.statusCode).toBe(200);
    const data = response.json().data;
    const thisYear = Number(new Date().toISOString().slice(0, 4));
    expect(data.year).toBe(thisYear);
    expect(data.months).toHaveLength(12);
    expect(data.months.map((row: { month: number }) => row.month)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(['LABA', 'RUGI', 'IMPAS']).toContain(data.status);
    // The twelve months add up to the year, the same figure the Laba Rugi tab shows for 1 Jan – 31 Dec.
    expect(data.months.reduce((sum: number, row: { net: number }) => sum + row.net, 0)).toBe(data.total.net);
    const labaRugi = await call('GET', '/admin/reports?type=laba-rugi&date_from=' + thisYear + '-01-01&date_to=' + thisYear + '-12-31', owner.token);
    expect(labaRugi.json().data.net).toBe(data.total.net);
    const future = (await call('GET', '/admin/reports/tahunan?year=' + (thisYear + 1), owner.token)).json().data;
    expect(future.months.every((row: { reached: boolean; net: number }) => !row.reached && row.net === 0)).toBe(true);
    expect(future.total.net).toBe(0);
  });

  it('shows order density per destination region and hour, adding up the same three ways', async () => {
    expect((await call('GET', '/admin/reports/kepadatan', ops.token)).statusCode).toBe(403);
    expect((await call('GET', '/admin/reports/kepadatan?days=3', owner.token)).statusCode).toBe(400);
    const response = await call('GET', '/admin/reports/kepadatan?days=30', owner.token);
    expect(response.statusCode).toBe(200);
    const data = response.json().data;
    expect(data.by_hour).toHaveLength(24);
    expect(data.by_weekday).toHaveLength(7);
    const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
    expect(sum(data.by_hour)).toBe(data.total);
    expect(sum(data.by_weekday)).toBe(data.total);
    expect(sum(data.regions.map((row: { total: number }) => row.total))).toBeLessThanOrEqual(data.total);
    for (const row of data.regions) { expect(row.hours).toHaveLength(24); expect(sum(row.hours)).toBe(row.total); }
    if (data.total > 0) { expect(data.peak_hour).toBeGreaterThanOrEqual(0); expect(data.peak_cell).toBeGreaterThan(0); }
  });

  it('saves and returns company profile for the tax report', async () => {
    expect((await call('PUT', '/admin/reports/company-profile', ops.token, { name: 'Cak Ed', npwp: null })).statusCode).toBe(403);
    const saved = await call('PUT', '/admin/reports/company-profile', finance.token, { name: 'Cak Ed Indonesia', npwp: '01.234.567.8-901.000' });
    expect(saved.statusCode).toBe(200);
    expect(saved.json().data).toMatchObject({ name: 'Cak Ed Indonesia', npwp: '01.234.567.8-901.000' });
  });

  // Every sibling report endpoint requires settlements.read.all; the GET route for this one didn't check any
  // permission at all until this was found in a security audit — any authenticated session (a Driver, here) could
  // read the company's legal name/address/NPWP (audit, 12 Okt 2026).
  it('requires settlements.read.all to read the company profile, not just any authenticated session', async () => {
    expect((await call('GET', '/admin/reports/company-profile', driver.token)).statusCode).toBe(403);
    expect((await call('GET', '/admin/reports/company-profile', ops.token)).statusCode).toBe(403);
    expect((await call('GET', '/admin/reports/company-profile', finance.token)).statusCode).toBe(200);
    expect((await call('GET', '/admin/reports/company-profile', owner.token)).statusCode).toBe(200);
  });
});
