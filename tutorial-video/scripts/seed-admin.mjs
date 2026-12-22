/**
 * Mengisi database uji dengan satu hari operasional contoh untuk video tutorial Admin (nama, nomor, dan foto karangan).
 *   TEST_DATABASE_URL=postgres://.../admin_auth_test STORAGE_DIR=/folder/berkas node --import tsx tutorial-video/scripts/seed-admin.mjs
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq, inArray } from 'drizzle-orm';
import { buildApp } from '../../src/app.js';
import { createDatabase } from '../../src/db/client.js';
import * as t from '../../src/db/schema.js';
import { regionKey } from '../../src/modules/master/region.js';
import { hashSecret } from '../../src/shared/security.js';
import { businessDate } from '../../src/shared/time.js';
import { authHeader, createActor, createDriver, customerTokenForOrder, idem, prepareDatabase, requireTestDatabase, testConfig, uniqueNik, uniquePhone, withDriverParties } from '../../tests/helpers.js';

const url = requireTestDatabase();
const storage = process.env.STORAGE_DIR;
if (!url || !storage) throw new Error('TEST_DATABASE_URL dan STORAGE_DIR wajib diisi.');
mkdirSync(storage, { recursive: true });
const tmp = mkdtempSync(join(tmpdir(), 'caked-seed-'));

/** Foto contoh digambar sendiri supaya tidak ada wajah atau dokumen orang. */
let serial = 0;
const draw = (size, background, shapes, texts = []) => {
  const file = join(tmp, 'g' + (++serial) + '.jpg');
  execFileSync('convert', ['-size', size, background, ...shapes.flatMap(([fill, shape]) => ['-fill', fill, '-draw', shape]), ...texts.flatMap(([fill, point, at, text]) => ['-fill', fill, '-font', 'DejaVu-Sans-Bold', '-pointsize', String(point), '-gravity', 'NorthWest', '-annotate', at, text]), '-quality', '88', '-set', 'comment', 'contoh ' + serial, file]);
  return 'data:image/jpeg;base64,' + readFileSync(file).toString('base64');
};
const face = (skin, hair, shirt = '#51159B') => draw('480x600', 'gradient:#dfe8ee-#b9c7cf', [[shirt, 'roundrectangle 70,430 410,700 90,90'], [skin, 'rectangle 205,350 275,450'], [skin, 'ellipse 240,270 95,120 0,360'], [hair, 'ellipse 240,185 105,75 180,360'], [hair, 'rectangle 136,180 160,260'], [hair, 'rectangle 320,180 344,260'], ['#2b2438', 'circle 205,270 212,270'], ['#2b2438', 'circle 275,270 282,270'], ['#a8492f', 'ellipse 240,330 28,9 0,180']]);
const card = (title, name, tone) => draw('760x480', 'xc:' + tone, [['#ffffff', 'roundrectangle 520,130 700,370 10,10'], ['#c99a74', 'ellipse 610,230 45,58 0,360'], ['#51159B', 'roundrectangle 545,300 675,369 30,30']], [['#1F1530', 38, '+40+34', title], ['#1F1530', 26, '+40+140', name], ['#1F1530', 22, '+40+200', 'Lamongan'], ['#8a2036', 34, '+40+390', 'CONTOH']]);
const motor = () => draw('760x520', 'gradient:#cfe3f2-#d9cfc0', [['#2b2438', 'circle 190,380 190,300'], ['#2b2438', 'circle 570,380 570,300'], ['#d9d9d9', 'circle 190,380 190,340'], ['#d9d9d9', 'circle 570,380 570,340'], ['#51159B', 'polygon 190,360 280,220 470,220 520,300 570,370 420,380 300,380'], ['#2b2438', 'roundrectangle 330,195 520,232 16,16'], ['#2b2438', 'polygon 560,150 590,150 575,370 550,370'], ['#F59B46', 'circle 590,200 590,180']]);
const warung = (roof, wall) => draw('760x520', 'gradient:#cfe3f2-#eadfce', [['#b9ad9a', 'rectangle 0,430 760,520'], [wall, 'rectangle 130,180 630,440'], [roof, 'polygon 100,190 160,90 600,90 660,190'], ['#6b4423', 'rectangle 180,280 270,440'], ['#8fc1e0', 'rectangle 320,260 580,360'], ['#6b4423', 'rectangle 310,360 590,380'], ['#ffffff', 'roundrectangle 260,115 500,170 8,8']]);
const slip = (amount, to) => draw('720x900', 'xc:#ffffff', [['#1B7A4C', 'circle 360,190 360,120']], [['#1F1530', 40, '+190+300', 'Transfer Berhasil'], ['#1F1530', 54, '+220+380', amount], ['#1F1530', 26, '+170+490', 'Ke: ' + to], ['#8a2036', 30, '+290+600', 'CONTOH']]);

const { db, client } = createDatabase(url);
const { areaId } = await prepareDatabase(db);
/** Iuran harian yang berlaku di Cak Ed (Owner, 22 Des 2026): Rp4.000, bukan bawaan Rp5.000. */
await db.insert(t.driverFeeRules).values({ code: 'DAILY_DUES', name: 'Iuran operasional harian', amount: 4000 }).onConflictDoUpdate({ target: t.driverFeeRules.code, set: { amount: 4000 } });
const app = await buildApp(testConfig(url, storage, 3095));
let ip = 0;
const call = async (method, path, token, payload) => {
  const response = await app.inject({ method, url: '/api/v1' + path, remoteAddress: '10.60.' + (1 + (ip >> 8)) + '.' + (1 + (ip++ & 127)), headers: { ...(token ? authHeader(token) : {}), ...idem(), ...(payload ? { 'content-type': 'application/json' } : {}) }, ...(payload ? { payload: JSON.stringify(payload) } : {}) });
  if (response.statusCode >= 400) throw new Error(method + ' ' + path + ' ' + response.statusCode + ' ' + response.body.slice(0, 400));
  return response.json().data;
};
const optional = async (label, run) => { try { return await run(); } catch (error) { console.error('LEWATI ' + label + ': ' + error.message.split('\n')[0]); return undefined; } };
const ago = (minutes) => new Date(Date.now() - minutes * 60_000);

const owner = await createActor(db, 'OWNER', 'Owner Contoh', { type: 'GLOBAL' }, { elevated: true });
const ops = await createActor(db, 'OPS_ADMIN', 'Rina Admin', { type: 'GLOBAL' }, { elevated: true });
const finance = await createActor(db, 'FINANCE_ADMIN', 'Dewi Keuangan', { type: 'GLOBAL' }, { elevated: true });
const hrd = await createActor(db, 'HRD', 'Maya HRD', { type: 'GLOBAL' }, { elevated: true });
for (const [actor, email] of [[hrd, 'maya@contoh.id'], [owner, 'owner@contoh.id'], [ops, 'rina@contoh.id'], [finance, 'dewi@contoh.id']]) {
  await db.update(t.users).set({ email }).where(eq(t.users.id, actor.userId));
  await db.insert(t.userStepUpPins).values({ userId: actor.userId, pinHash: await hashSecret('123456') });
}

for (const [name, amount] of [['Tumenggungan', 8000], ['Sukomulyo', 9000], ['Banjarmendalan', 10000], ['Jetis', 8000], ['Sidokumpul', 9000], ['Made', 12000], ['Deket', 15000], ['Tikung', 18000]]) await db.insert(t.setupCharges).values({ areaId, regionName: name, regionKey: regionKey(name), tariffType: 'LAMKOT', amount }).onConflictDoNothing();
await db.insert(t.setupCharges).values({ areaId, regionName: 'Babat', regionKey: regionKey('Babat'), tariffType: 'NO_LAMKOT', amount: 35000 }).onConflictDoNothing().catch(() => undefined);
await db.insert(t.geofenceConfigs).values({ areaId, name: 'Kantor Cak Ed', latitude: '-7.119000', longitude: '112.415000', radiusM: 5000 }).onConflictDoNothing();
await db.insert(t.companyAccounts).values([{ name: 'BRI Operasional', type: 'SALDO', bankName: 'BRI', accountNumber: '000100020003', accountHolder: 'CAK ED DELIVERY', openingBalance: 25_000_000 }, { name: 'BRI Klaim TF', type: 'PASS_THROUGH', bankName: 'BRI', accountNumber: '000100020004', accountHolder: 'CAK ED DELIVERY' }]).catch((error) => console.error('rekening', error.message));

const people = [
  ['Andi Wijaya', 'andi', -7.1192, 112.4152, 'STAY', 95], ['Budi Santoso', 'budi', -7.1165, 112.4128, 'STAY', 62], ['Slamet Riyadi', 'slamet', -7.1204, 112.4190, 'STAY', 41], ['Joko Prasetyo', 'joko', -7.1149, 112.4171, 'STAY', 18],
  ['Eko Saputra', 'eko', -7.1230, 112.4105, 'JALAN', 0], ['Fajar Hidayat', 'fajar', -7.1121, 112.4209, 'JALAN', 0], ['Agus Setiawan', 'agus', -7.1258, 112.4163, 'JALAN', 0], ['Hendra Kurnia', 'hendra', -7.1180, 112.4230, 'OFF', 0], ['Yusuf Maulana', 'yusuf', -7.1100, 112.4100, 'OFF', 0], ['Dimas Pratama', 'dimas', -7.1100, 112.4120, 'TRAINING', 0],
];
const skins = ['#c99a74', '#b98560', '#d8ab86'], hairs = ['#1f1a1a', '#2b2320', '#3a2a22'];
const crew = {};
// Daftar di aplikasi mengurutkan yang terbaru dulu, jadi Andi dibuat terakhir supaya tampil di atas.
for (const [index, [name, username, lat, lng, state, stay]] of [...people.entries()].reverse()) {
  const working = state === 'STAY' || state === 'JALAN';
  const driver = await createDriver(db, areaId, { username, balanceAmount: 0, bankName: 'BRI', bankAccountNumber: '00001111222' + index, addressText: 'Jl. Veteran ' + (index + 3) + ', Lamongan', regionName: 'Tumenggungan', ...(state === 'TRAINING' ? { status: 'TRAINING' } : {}) }).catch(async (error) => { console.error(error.message); return createDriver(db, areaId, { username, balanceAmount: 60_000 }); });
  await db.update(t.users).set({ displayName: name, email: username + '@contoh.id' }).where(eq(t.users.id, driver.userId));
  await db.insert(t.driverVehicles).values({ driverId: driver.driverId, brandModel: ['Honda Beat', 'Honda Vario 125', 'Yamaha Mio'][index % 3], plateNumber: 'S ' + (1200 + index * 7) + ' XX', manufactureYear: 2020 + (index % 4) });
  await db.insert(t.driverLocations).values({ driverId: driver.driverId, latitude: String(lat), longitude: String(lng) });
  crew[username] = { ...driver, name };
  // Saldo awal lewat top up yang diverifikasi, supaya Saldo Driver cocok dengan jurnal.
  await optional('saldo awal ' + username, async () => {
    const amount = 60_000 + index * 11_500;
    const deposit = await call('POST', '/driver/deposits', driver.token, { amount, proof: slip('Rp ' + amount.toLocaleString('id-ID'), 'CAK ED DELIVERY') });
    await call('POST', '/admin/finance/deposits/' + deposit.id + '/review', finance.token, { decision: 'APPROVE' });
  });
  if (working) {
    await optional('absen ' + username, () => call('POST', '/driver/attendance', driver.token, { type: 'CHECK_IN', photo: face(skins[index % 3], hairs[index % 3]), latitude: -7.119, longitude: 112.415, accuracy_m: 12, dresscode_purple_percent: 40 + index * 4 }));
    await db.update(t.drivers).set({ bidStatus: 'ON_BID', currentOperationalState: 'STAY', staySince: ago(stay || 200) }).where(eq(t.drivers.id, driver.driverId));
  }
}
const steps = ['GOING_TO_PICKUP', 'ARRIVED_PICKUP', 'PICKED_UP', 'GOING_TO_CUSTOMER', 'ARRIVED_CUSTOMER', 'COMPLETED'];
const streets = [['Perumahan Deltasari Blok C7', 'Sukomulyo'], ['Jl. Kusuma Bangsa 12', 'Tumenggungan'], ['Jl. Veteran 8', 'Banjarmendalan'], ['Jl. Basuki Rahmat 21', 'Sidokumpul'], ['Perumahan Made Indah A3', 'Made'], ['Jl. Sunan Drajat 5', 'Jetis']];
const outlets = [['Warung Bu Ani', 'Jl. Lamongrejo 12', 'Tumenggungan', '2 Nasi Goreng, 1 Es Teh'], ['Soto Lamongan Pak Min', 'Jl. Veteran 30', 'Banjarmendalan', '3 Soto Ayam'], ['Bakso Mbak Yuni', 'Jl. Sunan Giri 18', 'Jetis', '2 Bakso Urat'], ['Ayam Bakar Pak Kumis', 'Jl. Pahlawan 9', 'Sidokumpul', '1 Ayam Bakar']];
const order = (driver, customer, n, extra = {}) => {
  const [address, region_name] = streets[n % streets.length]; const [outlet_name, from, from_region, item] = outlets[n % outlets.length];
  return call('POST', '/driver/orders', driver.token, withDriverParties({ service_code: 'ED_FOOD', customer_name: customer, customer_whatsapp: uniquePhone(), pickup: { address: from, outlet_name, region_name: from_region }, destination: { address, region_name }, tariff_type: 'LAMKOT', route: 'BEDA_ARAH', order_count: 1, item_description: item, payment_method: 'CASH_COD', ...extra }));
};
const advance = async (driver, row, count) => { for (const step of steps.slice(0, count)) await call('POST', '/driver/orders/' + row.id + '/progress', driver.token, { progress_type: step, ...(step === 'PICKED_UP' ? { pickup_details: { parking_amount: 0, purchases: [{ name: 'Outlet 1', amount: 35000, quantity: 2, unit: 'Porsi', place_index: 0 }] } } : {}) }); };
const clients = ['Bu Sari', 'Pak Hadi', 'Mbak Rini', 'Bu Tutik', 'Mas Doni', 'Bu Wulan', 'Pak Anwar', 'Mbak Putri', 'Bu Endang', 'Mas Rizal'];
const finished = [];
// Riwayat: 24 order selesai, sebagian hari ini, sisanya disebar 14 hari ke belakang.
const working = ['andi', 'budi', 'slamet', 'joko', 'eko', 'fajar', 'agus'];
for (let n = 0; n < 26; n++) {
  const driver = crew[working[[0, 1, 0, 2, 3, 4, 0, 5, 6, 1][n % 10]]];
  // Dua order pertama Andi dibayar transfer dengan bukti dari pelanggan, untuk contoh klaim TF.
  const row = await order(driver, clients[n % clients.length], n, n === 0 || n === 2 ? { payment_method: 'BANK_TRANSFER', payment_proof: slip('Rp ' + (n ? 49_000 : 48_000).toLocaleString('id-ID'), 'CAK ED DELIVERY') } : {});
  await advance(driver, row, 6);
  const at = n < 9 ? ago(25 + n * 17) : ago(1440 * (1 + (n % 14)) + n * 9);
  await db.update(t.orders).set({ completedAt: at, createdAt: new Date(at - 35 * 60_000) }).where(eq(t.orders.id, row.id));
  await db.update(t.driverBalanceEntries).set({ createdAt: at }).where(eq(t.driverBalanceEntries.orderId, row.id)).catch(() => undefined);
  const [saved] = await db.select().from(t.orders).where(eq(t.orders.id, row.id));
  finished.push(saved);
  if (n % 4 !== 3) await db.insert(t.ratings).values({ orderId: row.id, subjectType: 'DRIVER', subjectId: driver.driverId, raterType: 'CUSTOMER', raterId: saved.customerId, score: [5, 5, 4, 5, 5, 3][n % 6], review: ['Cepat dan ramah.', 'Pesanan rapi, terima kasih.', 'Sesuai pesanan.', null, 'Driver sopan.', 'Agak lama menunggu.'][n % 6], reasonCode: null, createdAt: at }).catch((error) => console.error('rating', error.message.split('\n')[0]));
}
for (const [username, , , , state, stay] of people.map((p) => [p[1], p[0], p[2], p[3], p[4], p[5]])) if (state === 'STAY') await db.update(t.drivers).set({ staySince: ago(stay), currentOperationalState: 'STAY', currentActiveOrderCount: 0 }).where(eq(t.drivers.id, crew[username].driverId));
// Order berjalan.
for (const [username, customer, n, count] of [['eko', 'Bu Lilik', 1, 4], ['fajar', 'Pak Yanto', 3, 2], ['agus', 'Mbak Nisa', 5, 1]]) await advance(crew[username], await order(crew[username], customer, n), count);
// Order menunggu admin.
for (const [customer, n] of [['Rina Amelia', 1], ['Pak Doni', 2]]) { const [address, region_name] = streets[n]; await call('POST', '/admin/orders', ops.token, { service_code: 'ED_FOOD', customer_name: customer, customer_whatsapp: uniquePhone(), pickup: { address: outlets[n][0] + ', ' + outlets[n][1] }, destination: { address, region_name }, purchase_amount: 35000, notes: outlets[n][3], payment_method: 'CASH_COD' }); }
await db.update(t.orders).set({ createdAt: ago(6) }).where(eq(t.orders.status, 'WAITING_ADMIN'));

// Pendaftaran driver.
const apply = (name, extra = {}) => call('POST', '/public/driver-applications', undefined, { whatsapp_number: uniquePhone(), full_name: name, email: name.split(' ')[0].toLowerCase() + '.daftar@contoh.id', nik: uniqueNik(), gender: 'L', birth_date: '1998-04-12', education: 'SMA', address_text: 'Jl. Merdeka 10, Lamongan', region_name: 'Tumenggungan', vehicle_brand_model: 'Honda Beat', plate_number: 'S 4321 XX', vehicle_year: 2022, sim_expires_on: '2030-01-01', stnk_expires_on: '2029-06-30', selfie_photo: face('#c99a74', '#1f1a1a', '#2c6fa6'), sim_photo: card('SURAT IZIN MENGEMUDI', name, '#dfe9d8'), stnk_photo: card('STNK', 'Honda Beat', '#f1e6cf'), vehicle_photo: motor(), ktp_photo: card('KARTU TANDA PENDUDUK', name, '#cfe0ef'), platform_experience: 'NO', consent: true, ...extra });
await optional('pendaftar', async () => {
  await apply('Rizky Ramadhan'); await apply('Taufik Hidayah', { vehicle_brand_model: 'Honda Vario 125', platform_experience: 'YES', platform_name: 'Ojek Online' });
  const invited = await apply('Bagas Nugroho');
  const at = new Date(Date.now() + 26 * 3_600_000); at.setUTCHours(3, 0, 0, 0);
  await call('POST', '/admin/driver-applications/' + invited.id + '/interview', ops.token, { scheduled_at: at.toISOString(), location: 'Kantor Cak Ed Delivery, Jl. Sunan Giri Gang Beringin Indah No 3, Lamongan' });
});
// HRD: jawaban interview, pelamar staf, absensi, dan slip gaji.
await optional('interview', async () => {
  const at = new Date(); at.setUTCHours(3, 0, 0, 0);
  for (const [name, vehicle] of [['Wahyu Firmansyah', 'Yamaha Mio'], ['Ilham Saputra', 'Honda Vario 125']]) { const row = await apply(name, { vehicle_brand_model: vehicle }); await call('POST', '/admin/driver-applications/' + row.id + '/interview', hrd.token, { scheduled_at: new Date(Date.now() + 26 * 3_600_000).toISOString(), location: 'Kantor Cak Ed Delivery, Jl. Sunan Giri Gang Beringin Indah No 3, Lamongan' }); }
  await db.update(t.driverApplications).set({ interviewAt: at, interviewResponse: 'ATTENDING', interviewRespondedAt: ago(300) }).where(eq(t.driverApplications.fullName, 'Ilham Saputra'));
  await db.update(t.driverApplications).set({ interviewResponse: 'RESCHEDULE', interviewResponseNote: 'Mohon diganti jam 1 siang', interviewRespondedAt: ago(120) }).where(eq(t.driverApplications.fullName, 'Wahyu Firmansyah'));
});
await optional('pelamar staf', async () => {
  const invite = await call('GET', '/owner/staff-invite', hrd.token);
  const send = (display_name, nickname, birth_date) => call('POST', '/public/staff-invites/' + invite.token + '/applications', undefined, { role_code: 'OPS_ADMIN', display_name, nickname, whatsapp_number: uniquePhone(), email: nickname.toLowerCase() + '.staf@contoh.id', address_text: 'Jl. Merdeka 21, Lamongan', birth_place: 'Lamongan', birth_date, nik: uniqueNik(), sim_photo: card('SURAT IZIN MENGEMUDI', display_name, '#dfe9d8'), sim_expires_on: '2030-01-01', consent: true });
  const accepted = await send('Bella Oktavia', 'Bella', '2000-10-02');
  await call('POST', '/owner/staff-applications/' + accepted.id + '/approve', hrd.token, { role_code: 'OPS_ADMIN' });
  await send('Nadia Putri', 'Nadia', '2001-05-14');
});
await optional('absensi staf', async () => {
  const day = (back) => new Date(Date.now() - back * 86_400_000).toISOString().slice(0, 10);
  await call('PUT', '/admin/staff/' + ops.userId + '/rate', owner.token, { daily_rate: 60_000 });
  await call('PUT', '/admin/staff/' + finance.userId + '/quota', owner.token, { monthly_quota: 1_500_000 });
  for (const [actor, days] of [[ops, 42], [hrd, 12]]) for (let back = 1; back <= days; back++) {
    if (back % 7 === 0) continue;
    const start = new Date(day(back) + 'T00:0' + (back % 9) + ':00Z'); const end = new Date(day(back) + 'T07:3' + (back % 9) + ':00Z');
    await db.insert(t.staffAttendance).values([{ userId: actor.userId, attendanceType: 'CHECK_IN', businessDate: day(back), occurredAt: start }, { userId: actor.userId, attendanceType: 'CHECK_OUT', businessDate: day(back), occurredAt: end }]);
    await db.insert(t.staffShiftReports).values({ userId: actor.userId, businessDate: day(back), rejectedOrderCount: back % 3, pendingOrderCount: 0, savedContactCount: 4 + back % 5, cancelItems: back % 4 ? [] : [{ reason: 'CUSTOMER_BATAL', count: 1 }], shiftStartedAt: start, submittedAt: end });
  }
});
// Order bulan lalu, supaya rekap pajak dan pembukuan punya masa yang sudah berakhir.
await optional('order bulan lalu', async () => {
  const now = new Date();
  for (let n = 0; n < 8; n++) {
    const driver = crew[working[n % 7]]; const row = await order(driver, clients[n], n); await advance(driver, row, 6);
    const at = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 4 + n * 3, 5));
    await db.update(t.orders).set({ completedAt: at, createdAt: new Date(at - 35 * 60_000) }).where(eq(t.orders.id, row.id));
    await db.update(t.driverBalanceEntries).set({ createdAt: at, businessDate: at.toISOString().slice(0, 10) }).where(eq(t.driverBalanceEntries.orderId, row.id));
  }
  for (const [username, , , , state, stay] of people.map((p) => [p[1], p[0], p[2], p[3], p[4], p[5]])) if (state === 'STAY') await db.update(t.drivers).set({ staySince: ago(stay), currentOperationalState: 'STAY', currentActiveOrderCount: 0 }).where(eq(t.drivers.id, crew[username].driverId));
});
await optional('perubahan data', () => call('POST', '/driver/profile-changes', crew.budi.token, { address_text: 'Jl. Panglima Sudirman 44, Lamongan', bank_name: 'BCA', bank_account_number: '1112223334' }));
await optional('izin', () => call('POST', '/driver/leaves', crew.hendra.token, { reason: 'SAKIT', start_date: businessDate(), days: 2, note: 'Demam sejak semalam', photos: [card('SURAT KETERANGAN SAKIT', 'Hendra Kurnia', '#fdfcf7')] }));

await optional('pemasukan', async () => {
  const last = new Date(); last.setUTCDate(18); last.setUTCMonth(last.getUTCMonth() - 1);
  for (const [amount, income_date, description] of [[12_000_000, last.toISOString().slice(0, 10), 'Kerja sama antar barang bulan lalu'], [9_500_000, businessDate(), 'Kerja sama antar barang']]) await call('POST', '/admin/incomes', finance.token, { kind: 'LAIN', amount, income_date, description });
});

// Uang.
for (const [who, amount] of [['andi', 50_000], ['joko', 100_000], ['yusuf', 30_000]]) await optional('top up ' + who, () => call('POST', '/driver/deposits', crew[who].token, { amount, proof: slip('Rp ' + amount.toLocaleString('id-ID'), 'CAK ED DELIVERY') }));
await optional('klaim', async () => {
  const mine = finished.filter((row) => row.assignedDriverId === crew.andi.driverId).slice(0, 2);
  await db.update(t.orders).set({ paymentMethod: 'BANK_TRANSFER', paymentStatus: 'VERIFIED' }).where(inArray(t.orders.id, mine.map((row) => row.id)));
  await db.update(t.payments).set({ method: 'BANK_TRANSFER', claimStatus: 'NOT_CLAIMED' }).where(inArray(t.payments.orderId, mine.map((row) => row.id)));
  await call('POST', '/driver/claims', crew.andi.token, { order_ids: mine.map((row) => row.id) });
});
await optional('refund', () => call('POST', '/driver/refund-requests', crew.yusuf.token, { reason: 'Pindah kerja ke luar kota' }));
await optional('biaya', () => db.insert(t.operatingExpenses).values([{ category: 'Internet', amount: 15_000, expenseDate: businessDate(), description: 'Internet kantor' }, { category: 'Listrik & Air', amount: 12_000, expenseDate: businessDate(), description: 'Listrik kantor' }]));

// Gacor, collector, outlet, merchant.
await db.update(t.drivers).set({ gacorSince: ago(60 * 24 * 20) }).where(inArray(t.drivers.id, [crew.budi.driverId, crew.eko.driverId]));
await optional('collector', async () => {
  await db.update(t.drivers).set({ dataCollector: true, collectorFeeAmount: 5_000 }).where(eq(t.drivers.id, crew.slamet.driverId));
  for (const [name, address, region, roof, wall] of [['Warung Bu Ani', 'Jl. Lamongrejo 12, Lamongan', 'Tumenggungan', '#a8492f', '#f7efe0'], ['Soto Lamongan Pak Min', 'Jl. Veteran 30, Lamongan', 'Banjarmendalan', '#1B7A4C', '#fff6dd'], ['Bakso Mbak Yuni', 'Jl. Sunan Giri 18, Lamongan', 'Jetis', '#51159B', '#f3eafd']]) {
    const sent = await call('POST', '/driver/collector/outlets', crew.slamet.token, { name, service_family: 'FOOD', address, region_name: region, latitude: -7.12, longitude: 112.41, open_time: '08:00', close_time: '21:00', front_photo: warung(roof, wall) });
    if (name !== 'Bakso Mbak Yuni') await call('POST', '/admin/outlet-submissions/' + sent.id + '/review', ops.token, { decision: 'APPROVE' });
  }
});
await optional('merchant', async () => {
  const [category] = await db.select().from(t.merchantCategories).limit(1);
  const categoryId = category?.id ?? (await db.insert(t.merchantCategories).values({ name: 'Makanan' }).returning())[0].id;
  const send = (outlet_name, owner_name, roof) => call('POST', '/public/merchant-applications', undefined, { owner_name, whatsapp_number: uniquePhone(), email: owner_name.toLowerCase().replace(/\W+/g, '') + '@contoh.id', outlet_name, merchant_type: 'FOOD', address_text: 'Jl. Pahlawan 9, Lamongan', region_name: 'Sidokumpul', consent: true, no_markup_pledge: true, category_id: categoryId, logo: draw('400x400', 'xc:' + roof, [['#ffffff', 'circle 200,200 200,90'], [roof, 'circle 200,200 200,130']]), front_photo: warung(roof, '#fff6dd') });
  await send('Ayam Bakar Pak Kumis', 'Pak Kumis', '#c0563a'); await send('Es Teler Mbak Lia', 'Mbak Lia', '#2c8f7b');
});

// Bantuan, pesan, informasi.
await optional('bantuan', async () => {
  for (const [index, category, message] of [[0, 'KETERLAMBATAN', 'Pesanan saya sampai lebih lama dari biasanya, mohon dicek ya.'], [2, 'BARANG', 'Es tehnya kurang satu, tadi pesan dua.']]) {
    const token = await customerTokenForOrder(db, finished[index].id);
    const link = await call('POST', '/customer/orders/' + finished[index].id + '/portal-link', token, {});
    await call('POST', '/public/orders/' + String(link.portal_url ?? link.url).split('/').pop() + '/support', token, { category, message });
  }
});
await db.insert(t.notificationOutbox).values([['FAILED', 'Halo Bu Sari, ini invoice pesanan Anda.', 'Perangkat Fonnte terputus'], ['SENT', 'Halo Pak Hadi, driver sedang menuju alamat Anda.', null], ['SENT', 'Halo Mbak Rini, ini invoice pesanan Anda.', null]].map(([status, body, lastError], n) => ({ kind: 'ORDER_ASSIGNED', recipient: uniquePhone(), body, dedupeKey: 'contoh-' + n, status, attempts: status === 'FAILED' ? 5 : 1, expiresAt: new Date(Date.now() + 86_400_000), ...(status === 'SENT' ? { sentAt: ago(12 + n) } : { lastError }) }))).catch((error) => console.error('pesan', error.message));
await optional('informasi', () => call('POST', '/admin/announcements', ops.token, { title: 'Jaket Wajib Dipakai Saat Absen', body: 'Pastikan jaket Cak Ed terlihat jelas di foto absen.' }));
await optional('klasemen', async () => { const now = new Date(); const month = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 15)).toISOString().slice(0, 7); await db.insert(t.driverMonthlyRewards).values([{ month, category: 'ORDERS', driverId: crew.andi.driverId, value: 214, prizeAmount: 150_000, status: 'CLAIMED', claimMethod: 'SALDO', claimedAt: ago(90), claimExpiresAt: new Date(Date.now() + 5 * 86_400_000) }, { month, category: 'FEE', driverId: crew.budi.driverId, value: 2_350_000, prizeAmount: 150_000, status: 'PENDING_CLAIM', claimExpiresAt: new Date(Date.now() + 5 * 86_400_000) }]); });
await db.update(t.notificationOutbox).set({ status: 'SENT', sentAt: new Date() }).where(eq(t.notificationOutbox.status, 'PENDING'));
await app.close(); await client.end();
console.info('Database contoh Admin siap.');
process.exit(0);
