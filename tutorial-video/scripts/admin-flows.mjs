/** Alur yang direkam untuk tiap video Admin. `as` = akun contoh; nama shot sama untuk desktop dan HP supaya satu naskah berlaku untuk keduanya. */
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const slip = (amount, to) => { const file = join(mkdtempSync(join(tmpdir(), 'slip-')), 'bukti.jpg'); execFileSync('convert', ['-size', '720x900', 'xc:#ffffff', '-fill', '#1B7A4C', '-draw', 'circle 360,190 360,120', '-fill', '#1F1530', '-font', 'DejaVu-Sans-Bold', '-gravity', 'north', '-pointsize', '40', '-annotate', '+0+300', 'Transfer Berhasil', '-pointsize', '54', '-annotate', '+0+380', amount, '-pointsize', '26', '-annotate', '+0+490', 'Ke: ' + to, '-fill', '#8a2036', '-pointsize', '30', '-annotate', '+0+600', 'CONTOH', file]); return file; };
const card = (m, title) => m.page.locator('.ce-card:visible', { hasText: title }).last();
const openOrder = async (m, customer, shot) => {
  await m.go('/order');
  const detail = m.row(customer).getByRole('button', { name: 'Detail' });
  if (shot) await m.shot(shot, detail);
  await detail.click(); await m.dialog.waitFor(); await m.calm(900);
};
/** Pindah bagian di halaman hub: pil di desktop, daftar pilihan di HP. */
const section = async (m, label, shot) => {
  if (m.hp) { await m.page.locator('.ce-hub-trigger').click(); await m.page.waitForTimeout(500); }
  const target = m.page.locator('.ce-hub-item:visible', { hasText: label }).first();
  if (shot) await m.shot(shot, target, { scroll: false });
  await target.click(); await m.calm();
};

export const flows = {
  dashboard: { as: 'rina', async run(m) {
    await m.shot('angka', m.page.locator('.ce-kpi-grid, .ce-kpis, [class*="kpi"]').first());
    await m.shot('perhatian', card(m, 'Perlu Perhatian'));
    const waiting = card(m, 'Order Terbaru').getByRole('button', { name: 'Menunggu Admin', exact: true });
    await m.shot('terbaru', waiting); await waiting.click();
    await m.page.evaluate(() => scrollTo(0, 0));
    await section(m, 'Peta Live', 'tab-peta'); await m.page.waitForTimeout(5000);
    await m.shot('peta', m.page.locator('.ce-livemap-stage, .ce-livemap-canvas, .ce-map').filter({ visible: true }).first());
    await m.shot('antrean', card(m, 'Antrean STAY'));
    await m.page.evaluate(() => scrollTo(0, 0));
    const bell = m.page.locator('.ce-admin-top button[aria-label*="otifikasi"]').first();
    await m.shot('lonceng', bell, { scroll: false });
    await bell.click(); await m.page.waitForTimeout(800);
    await m.shot('kabar', undefined);
  } },
  'order-manual': { as: 'rina', async run(m) {
    const plus = m.page.getByRole('button', { name: 'Order manual' }).or(m.page.getByRole('button', { name: 'Order Manual' })).first();
    await m.shot('tombol', plus, { scroll: false }); await plus.click(); await m.calm();
    await m.shot('layanan', card(m, '1. Layanan'));
    await m.field('customer_whatsapp').fill('081234567890'); await m.field('customer_name').fill('Rina Amelia');
    await m.shot('pelanggan', card(m, '2. Pelanggan'));
    await m.field('pickup.address').fill('Warung Bu Ani, Jl. Lamongrejo 12'); await m.page.keyboard.press('Escape');
    await m.field('destination.address').fill('Jl. Kusuma Bangsa 12'); await m.page.keyboard.press('Escape');
    if (!(await m.field('destination.region_name').isVisible().catch(() => false))) await m.page.locator('dialog[open]').getByRole('button', { name: 'Pilih Wilayah Sendiri' }).last().click();
    await m.region('destination.region_name', 'Tumenggungan'); await m.field('purchase_amount').fill('35000'); await m.field('destination.address').fill('Jl. Kusuma Bangsa 12'); await m.page.keyboard.press('Tab'); await m.page.waitForTimeout(1200);
    await m.shot('tujuan', m.field('destination.region_name').locator('xpath=ancestor::*[contains(@class,"ce-field")][1]'));
    await m.shot('bayar', card(m, '4. Khusus Admin'));
    const go = m.button('PROSES ORDER');
    await m.shot('proses', go); await go.click(); await m.page.getByText('Order Dibuat').first().waitFor(); await m.calm(900);
    await m.shot('dibuat', m.page.locator('dialog[open]').getByText('Kirim Via WhatsApp').last());
    await m.go('/dashboard'); await m.menu('menu-cek', 'Order', 'Cek Ongkir');
    await m.region('destination_region', 'Sukomulyo');
    await m.page.waitForTimeout(1500);
    await m.shot('hasil-cek', card(m, 'Total Tagihan'));
  } },
  tugaskan: { as: 'rina', async run(m) {
    await openOrder(m, 'Rina Amelia', 'daftar');
    const assign = m.inDialog('Tugaskan Driver'); await m.shot('tombol', assign); await assign.click(); await m.calm(900);
    await m.shot('pilih', m.dialog.locator('[name=driver_id]:visible, .ce-field').first());
    console.info('tugaskan:', (await m.dialog.innerText()).replace(/\s*\n+\s*/g, ' | ').slice(0, 600));
    const select = m.dialog.locator('select[name=driver_id]');
    if (await select.count()) { const value = await select.locator('option', { hasText: 'Andi' }).first().getAttribute('value'); await select.selectOption(value); } else await m.dialog.getByText(/andi/i).first().click();
    const ok = m.inDialog('Tugaskan'); await m.shot('kirim', ok); await ok.click(); await m.page.waitForTimeout(900);
    await m.shot('berhasil'); await m.noToast();
    await openOrder(m, 'Rina Amelia'); await m.shot('detail', card(m, 'Driver')).catch(() => m.shot('detail'));
    await m.shot('riwayat', card(m, 'Riwayat'));
    await m.go('/live'); await m.page.waitForTimeout(3000); await m.shot('antrean', card(m, 'Antrean STAY'));
  } },
  'ubah-batal': { as: 'rina', async run(m) {
    await openOrder(m, 'Pak Doni', 'daftar');
    const fix = m.inDialog('Koreksi Data Order'); await m.shot('koreksi', fix); await fix.click(); await m.calm(700);
    await m.field('destination_address').fill('Jl. Veteran 18, Depan Masjid');
    await m.shot('isi', m.field('destination_address'));
    await m.field('reason').fill('Pelanggan memperbaiki alamat');
    await m.shot('alasan', m.field('reason'));
    const save = m.dialog.locator('button[type=submit]').last(); await m.shot('simpan', save); await save.click(); await m.page.waitForTimeout(1200);
    await m.shot('tersimpan'); await m.noToast();
    await openOrder(m, 'Pak Doni');
    const cancel = m.inDialog('Batalkan Order'); await m.shot('batal', cancel); await cancel.click(); await m.calm(700);
    console.info('batal:', (await m.dialog.innerText()).replace(/\s*\n+\s*/g, ' | ').slice(0, 700));
    const reason = m.dialog.locator('select[name=reason_code]');
    if (await reason.count()) await reason.selectOption({ label: 'Customer membatalkan pesanan' }); else await m.dialog.locator('[name=reason_code]').nth(1).check({ force: true });
    await m.shot('alasan-batal', m.dialog.locator('.ce-field').first());
    if (await m.dialog.locator('[name=note]').count()) await m.dialog.locator('[name=note]').fill('Pelanggan membatalkan lewat WhatsApp');
    const ok = m.dialog.locator('button[type=submit]').last(); await m.shot('batalkan', ok); await ok.click(); await m.page.waitForTimeout(900);
    await m.shot('dibatalkan'); await m.noToast();
    const tab = m.page.locator('.ce-tab:visible', { hasText: 'Dibatalkan' }).first(); await tab.click(); await m.calm();
    await m.shot('tab-batal', tab);
  } },
  'verifikasi-driver': { as: 'rina', async run(m) {
    await m.menu('menu', 'Driver', 'Verifikasi Pendaftaran');
    const open = async (name) => { await m.row(name).getByRole('button', { name: 'Tinjau' }).click(); await m.dialog.waitFor(); await m.calm(1200); };
    await m.shot('daftar', m.row('Rizky Ramadhan').getByRole('button', { name: 'Tinjau' })); await open('Rizky Ramadhan');
    await m.shot('dokumen', card(m, 'Dokumen'));
    console.info('tinjau:', (await m.dialog.innerText()).replace(/\s*\n+\s*/g, ' | ').slice(0, 1500));
    await m.shot('jadwal', m.field('interview_date').locator('xpath=ancestor::*[contains(@class,"ce-field")][1]'));
    const date = new Date(Date.now() + 26 * 3_600_000).toISOString().slice(0, 10);
    await m.field('interview_date').fill(date); await m.field('interview_time').fill('10:00');
    const send = m.dialog.getByRole('button', { name: /Kirim.*Undangan/ }).first(); await m.shot('undang', send); await send.click(); await m.page.waitForTimeout(1200);
    if (await m.page.locator('dialog[open]').count() > 1) { await m.dialog.getByRole('button').last().click(); await m.page.waitForTimeout(1000); }
    await m.shot('terkirim'); await m.noToast(); await m.go('/interview');
    await m.shot('konfirmasi', m.row('Rizky Ramadhan')); await open('Rizky Ramadhan');
    const area = m.field('area_id'); if (await area.count()) await area.selectOption({ index: 1 }).catch(() => undefined);
    await m.field('username').fill('rizky'); await m.shot('nama-stay', m.field('username'));
    const start = m.dialog.locator('[name=initial_status]').first(); await m.shot('mulai', start.locator('xpath=ancestor::*[contains(@class,"ce-field")][1]'));
    const ok = m.inDialog('Setujui Dan Buat Akun Driver'); await m.shot('setujui', ok); await ok.click(); await m.page.waitForTimeout(700);
    if (await m.page.locator('dialog[open]').count() > 1) await m.dialog.getByRole('button', { name: 'Setujui' }).last().click();
    await m.page.waitForTimeout(1300); await m.shot('selesai');
  } },
  'data-driver': { as: 'owner', async run(m) {
    // Di HP, Data Driver ada di menu bawah, bukan di laci.
    if (m.hp) { const tab = m.page.locator('.ce-bottom-nav a:visible, nav a:visible, nav button:visible', { hasText: 'Driver' }).last(); await m.shot('menu', tab, { scroll: false }); await tab.click(); await m.calm(); } else await m.menu('menu', 'Driver', 'Data Driver');
    await m.shot('daftar', m.row('Andi Wijaya'));
    await m.row('Andi Wijaya').getByRole('button', { name: 'Detail' }).click(); await m.dialog.waitFor(); await m.calm(1200);
    console.info('driver:', (await m.dialog.innerText()).replace(/\s*\n+\s*/g, ' | ').slice(0, 900));
    await m.shot('detail');
    await m.go('/driver/absensi'); await m.shot('absensi', m.row('Fajar Hidayat'));
    await m.go('/driver/izin'); const check = m.button('Verifikasi'); await m.shot('izin', check); await check.click(); await m.dialog.waitFor(); await m.calm(800);
    console.info('izin:', (await m.dialog.innerText()).replace(/\s*\n+\s*/g, ' | ').slice(0, 900));
    await m.shot('potongan', m.dialog.locator('fieldset, .ce-field, .ce-check').filter({ hasText: 'Iuran' }).last());
    const ok = m.inDialog('Setujui Izin'); await m.shot('setujui', ok); await ok.click(); await m.page.waitForTimeout(1000); await m.shot('selesai');
  } },
  performa: { as: 'owner', async run(m) {
    await m.menu('menu', 'Driver', 'Rating Driver');
    await m.shot('rating', m.row('Andi Wijaya'));
    const reviews = m.page.locator('.ce-tab:visible', { hasText: 'Ulasan Pelanggan' }).first(); await m.shot('tab-ulasan', reviews); await reviews.click(); await m.calm(); await m.shot('ulasan', m.page.locator('tbody tr:visible, .ce-list-item:visible').first());
    await m.go('/driver/gacor'); await m.shot('gacor', m.row('Budi Santoso'));
    const rec = m.page.locator('.ce-tab:visible', { hasText: 'Rekomendasi' }).first(); await rec.click(); await m.calm();
    const take = m.button('Terima'); await m.shot('rekomendasi', take);
    await m.go('/driver/klasemen'); await m.shot('klasemen', card(m, 'Order Terbanyak'));
    const claims = m.page.locator('.ce-tab:visible', { hasText: 'Klaim Hadiah' }).first(); await m.page.evaluate(() => scrollTo(0, 0)); await m.shot('tab-klaim', claims); await claims.click(); await m.calm();
    const verify = m.button('Verifikasi'); await m.shot('klaim', verify); await verify.click(); await m.calm(800);
    console.info('klaim:', (await m.dialog.innerText()).replace(/\s*\n+\s*/g, ' | ').slice(0, 500));
    await m.shot('bayar', m.dialog.locator('button[type=submit], .ce-btn-primary').last());
  } },
  'uang-masuk': { as: 'dewi', async run(m) {
    await m.menu('menu', 'Keuangan', 'Top-up Saldo');
    const look = m.row('Andi Wijaya').getByRole('button', { name: 'Tinjau' }); await m.shot('topup', look); await look.click(); await m.dialog.waitFor(); await m.calm(1200);
    await m.shot('bukti', m.dialog.locator('img').first());
    const ok = m.dialog.getByRole('button', { name: /^Verifikasi/ }).last(); await m.shot('verifikasi', ok); await ok.click(); await m.page.waitForTimeout(700); const sure = m.inDialog('Verifikasi'); await m.shot('yakin', sure, { scroll: false }); await sure.click(); await m.page.waitForTimeout(1200); await m.shot('masuk'); await m.noToast();
    await m.go('/keuangan?tab=claims'); const claim = m.button('Proses'); await m.shot('klaim', claim); await claim.click(); await m.dialog.waitFor(); await m.calm(1200);
    console.info('klaim:', (await m.dialog.innerText()).replace(/\s*\n+\s*/g, ' | ').slice(0, 900));
    await m.shot('tujuan', card(m, 'Tujuan Pembayaran'));
    const account = m.field('account_id'); if (await account.count()) await account.selectOption({ index: 1 }).catch(() => undefined);
    await m.dialog.locator('input[type=file]').first().setInputFiles(slip('Rp 97.000', 'ANDI WIJAYA')); await m.page.waitForTimeout(1200);
    const paid = m.inDialog('Tandai Sudah Dibayar'); await m.shot('dibayar', paid); await paid.click(); await m.page.waitForTimeout(700); const sent = m.inDialog('Sudah Dibayar'); await m.shot('sudah', sent, { scroll: false }); await sent.click(); await m.page.waitForTimeout(1200); await m.shot('klaim-ok'); await m.noToast();
    await m.go('/keuangan?tab=refunds'); const refund = m.button('Proses'); await m.shot('refund', refund); await refund.click(); await m.dialog.waitFor(); await m.calm(1000);
    await m.shot('refund-setuju', m.inDialog('Setujui Dan Nonaktifkan Akun'));
  } },
  'tutup-hari': { as: 'dewi', async run(m) {
    await m.menu('menu', 'Keuangan', 'Riwayat Saldo Driver');
    await m.shot('mutasi', m.page.locator('tbody tr:visible, .ce-list-item:visible').first());
    await m.go('/keuangan?tab=balances'); const row = m.row('Andi Wijaya').getByRole('button', { name: 'Mutasi' }); await m.shot('saldo', row); await row.click(); await m.dialog.waitFor(); await m.calm(900);
    await m.shot('penyesuaian', m.inDialog('Penyesuaian Saldo'));
    await m.go('/keuangan?tab=close'); await m.shot('tutup', m.button('Jalankan Penutupan Hari Ini Sekarang'));
    await m.go('/laporan?tab=omset'); await m.shot('omset', m.page.locator('[class*="kpi"]:visible').first());
    await m.go('/laporan?tab=ringkasan'); await m.shot('ringkasan', card(m, 'Periode'));
    await m.go('/laporan?tab=laba-rugi'); await m.shot('laba', m.button('Unduh Excel'));
  } },
  outlet: { as: 'rina', async run(m) {
    await m.menu('menu', 'Mitra', 'Collector Outlet');
    await m.shot('collector', m.button('Tambah Collector'));
    await m.shot('data-masuk', card(m, 'Bakso Mbak Yuni'));
    const ok = m.button('Setujui'); await m.shot('setujui', ok); await ok.click(); await m.page.waitForTimeout(700);
    if (await m.page.locator('dialog[open]').count()) await m.dialog.getByRole('button', { name: 'Setujui' }).last().click();
    await m.page.waitForTimeout(1200); await m.noToast();
    await m.go('/merchant'); await m.shot('outlet', m.page.getByText('Bakso Mbak Yuni').first().locator('xpath=ancestor::*[self::article or contains(@class,"ce-card") or contains(@class,"ce-list-item")][1]'));
    await m.go('/merchant/pendaftaran'); const look = m.row('Ayam Bakar').getByRole('button', { name: 'Tinjau' }); await m.shot('pendaftaran', look); await look.click(); await m.dialog.waitFor(); await m.calm(1200);
    console.info('merchant:', (await m.dialog.innerText()).replace(/\s*\n+\s*/g, ' | ').slice(0, 1200));
    await m.shot('data-usaha');
    const area = m.field('area_id'); if (await area.count()) await area.selectOption({ index: 1 }).catch(() => undefined);
    await m.region('region_name', 'Sidokumpul').catch(() => undefined);
    await m.shot('region', m.field('region_name'));
    const yes = m.inDialog('Setujui Dan Buat Akun Merchant'); await m.shot('buat-akun', yes); await yes.click(); await m.page.waitForTimeout(800);
    if (await m.page.locator('dialog[open]').count() > 1) await m.dialog.getByRole('button', { name: 'Setujui' }).last().click();
    await m.page.waitForTimeout(1200); await m.shot('selesai');
  } },
  bantuan: { as: 'rina', async run(m) {
    await m.menu('menu', 'Order', 'Bantuan Pelanggan');
    const open = m.row('Keterlambatan').getByRole('button', { name: 'Buka' }); await m.shot('keluhan', open); await open.click(); await m.dialog.waitFor(); await m.calm(900);
    await m.field('body').fill('Mohon maaf atas keterlambatannya, Kak. Kami sudah menegur driver dan akan lebih cepat.');
    await m.shot('balas', m.field('body')); const send = m.inDialog('Kirim Balasan'); await m.shot('kirim', send); await send.click(); await m.page.waitForTimeout(1200); await m.noToast();
    await m.field('note').fill('Sudah dijelaskan ke pelanggan.'); await m.shot('selesai', m.inDialog('Tandai Selesai'));
    await m.go('/pesan'); const again = m.button('Kirim Ulang'); await m.shot('pesan', again); await again.click(); await m.page.waitForTimeout(800); await m.noToast();
    await m.go('/informasi'); const add = m.button('Kirim Informasi'); await m.shot('informasi', add); await add.click(); await m.dialog.waitFor(); await m.calm(600);
    await m.field('title').fill('Rapat Driver Sabtu Malam'); await m.field('body').fill('Kumpul di kantor jam 20.00 WIB. Mohon datang tepat waktu.');
    await m.shot('isi', m.field('title')); await m.shot('kirim-info', m.inDialog('Kirim Ke Semua Driver'));
  } },
  pengaturan: { as: 'owner', async run(m) {
    await m.menu('menu', 'Pengaturan', 'Ongkir Per Wilayah');
    const edit = m.row('Sukomulyo').getByRole('button', { name: 'Ubah' }); await m.shot('ongkir', edit); await edit.click(); await m.dialog.waitFor(); await m.calm(600);
    await m.shot('ubah-ongkir', m.dialog.locator('input[type=number]:visible, input[inputmode=numeric]:visible').first());
    await m.go('/master?tab=layanan'); await m.shot('komisi', m.row('Ed Food').getByRole('button', { name: 'Ubah' }));
    await m.go('/master?tab=dispatch'); await m.shot('dispatch', m.button('Aktifkan Dispatch'));
    await m.go('/akses-owner'); await m.shot('pengguna', m.row('Dewi Keuangan'));
    await m.page.evaluate(() => scrollTo(0, 0)); await section(m, 'Peran Dan Persetujuan Akses', 'tab-peran'); await m.page.waitForTimeout(900);
    console.info('peran:', (await m.page.locator('.ce-admin-body').innerText()).replace(/\s*\n+\s*/g, ' | ').slice(0, 1500)); await m.shot('peran', m.page.locator('.ce-admin-body form:visible, .ce-admin-body fieldset:visible').first());
    await m.go('/log-audit'); await m.shot('audit', m.page.locator('tbody tr:visible, .ce-list-item:visible').first());
  } },
  interview: { as: 'maya', async run(m) {
    if (m.hp) { const tab = m.page.locator('nav a:visible, nav button:visible', { hasText: 'Interview' }).last(); await m.shot('menu', tab, { scroll: false }); await tab.click(); await m.calm(); } else await m.menu('menu', 'Driver', 'Jadwal Interview');
    const open = async (name, shot) => { const target = m.row(name).getByRole('button', { name: 'Tinjau' }); if (shot) await m.shot(shot, target); await target.click(); await m.dialog.waitFor(); await m.calm(1200); };
    await m.shot('jawaban', m.page.getByText('Minta Jadwal Lain').filter({ visible: true }).first());
    await open('Wahyu Firmansyah', 'buka');
    const change = m.inDialog('Ubah Jadwal Atau Kirim Ulang Undangan'); await m.shot('ubah', change); await change.click(); await m.page.waitForTimeout(400);
    await m.field('interview_time').fill('13:00');
    await m.shot('jadwal', m.field('interview_time'));
    const send = m.inDialog('Kirim Ulang Undangan'); await m.shot('kirim', send); await send.click(); await m.page.waitForTimeout(700);
    await m.dialog.getByRole('button', { name: 'Kirim Ulang', exact: true }).last().click(); await m.page.waitForTimeout(1300); await m.shot('terkirim'); await m.noToast();
    await open('Ilham Saputra'); const came = m.inDialog('Tandai Datang'); await m.shot('datang', came); await came.click(); await m.page.waitForTimeout(1200); await m.shot('tercatat'); await m.noToast();
    await open('Ilham Saputra'); await m.shot('keputusan', m.inDialog('Setujui Dan Buat Akun Driver'));
  } },
  'staf-baru': { as: 'maya', async run(m) {
    await m.menu('menu', 'Driver', 'Pendaftaran Staf');
    await m.shot('salin', m.button('Salin Link'));
    const look = m.row('Nadia Putri').getByRole('button', { name: 'Verifikasi' }); await m.shot('pelamar', look); await look.click(); await m.dialog.waitFor(); await m.calm(1200);
    await m.shot('sim', card(m, 'Masa Berlaku'));
    console.info('staf:', (await m.dialog.innerText()).replace(/\s*\n+\s*/g, ' | ').slice(0, 900));
    await m.shot('posisi', m.dialog.locator('.ce-field:visible').first());
    const ok = m.inDialog('Setujui'); await m.shot('setujui', ok); await ok.click(); await m.dialog.getByText('Kata Sandi Awal Hanya').waitFor(); await m.page.waitForTimeout(500); await m.noToast();
    await m.page.evaluate(() => { for (const cell of document.querySelectorAll('dialog[open] dd, dialog[open] strong, dialog[open] span')) if (!cell.children.length && /^Ed\w{9}$/.test(cell.textContent.trim())) cell.textContent = 'ContohSandi1'; });
    await m.shot('akun', m.inDialog('Salin Data Masuk')); await m.inDialog('Selesai').click(); await m.page.waitForTimeout(400);
    const done = m.button('Sudah Diterima'); await done.click(); await m.calm(); await m.shot('ubah-posisi', m.row('Bella Oktavia').getByRole('button', { name: 'Ubah Posisi' }));
  } },
  absensi: { as: 'maya', async run(m) {
    // Untuk HRD grup Tim hanya berisi Absensi Saya, jadi di desktop ikonnya langsung membuka halaman itu.
    if (m.hp) await m.menu('menu', 'Tim', 'Absensi Saya'); else { const team = m.page.locator('.ce-rail-item[aria-label="Tim"]'); await m.shot('menu', team, { scroll: false }); await team.click(); await m.calm(); }
    const come = m.button('Absen Masuk'); await m.shot('masuk', come); await come.click(); await m.page.waitForTimeout(1300); await m.shot('tercatat'); await m.noToast();
    const leave = m.button('Absen Pulang'); await m.shot('pulang', leave); await leave.click(); await m.dialog.waitFor(); await m.calm(900);
    await m.field('saved_contact_count').fill('6'); await m.shot('kontak', m.field('saved_contact_count').locator('xpath=ancestor::*[contains(@class,"ce-field")][1]'));
    await m.dialog.getByRole('button', { name: '+ Customer Batal' }).click(); await m.dialog.getByRole('spinbutton', { name: 'Jumlah Cancel Customer Batal' }).fill('1');
    await m.shot('cancel', m.dialog.locator('.ce-cancel-row').first());
    await m.shot('komplain', m.inDialog('+ Tambah Komplain'));
    const save = m.dialog.locator('button[type=submit]').last(); await m.shot('simpan', save); await save.click(); await m.inDialog('Salin Laporan WhatsApp').waitFor(); await m.noToast();
    await m.shot('laporan', m.inDialog('Salin Laporan WhatsApp'));
  } },
  gaji: { as: 'dewi', async run(m) {
    await m.menu('menu', 'Tim', 'Rekap Gaji');
    await m.shot('rekap', m.page.locator('[class*="kpi"]:visible').first());
    await m.shot('bpjstk', m.button('Bayar BPJSTK'));
    await m.go('/absensi-gaji?tab=payroll'); const make = m.button('Buat Slip Gaji'); await m.shot('buat', make); await make.click(); await m.dialog.waitFor(); await m.calm(500);
    await m.field('user_id').selectOption({ label: 'Rina Admin' }); const past = new Date(); past.setUTCDate(1); past.setUTCMonth(past.getUTCMonth() - 1); await m.field('period_month').fill(past.toISOString().slice(0, 7)); await m.field('incentive_amount').fill('100000');
    await m.shot('isi', m.field('incentive_amount').locator('xpath=ancestor::*[contains(@class,"ce-field")][1]'));
    const draft = m.dialog.locator('button[type=submit]').last(); await m.shot('draf', draft); await draft.click(); await m.page.waitForTimeout(1300); await m.noToast();
    const pay = m.button('Bayar'); await m.shot('bayar', pay); await pay.click(); await m.dialog.waitFor(); await m.calm(600);
    await m.dialog.locator('input[type=file]').first().setInputFiles(slip('Gaji', 'RINA ADMIN')); await m.page.waitForTimeout(1200);
    const paid = m.inDialog('Tandai Dibayar'); await m.shot('dibayar', paid); await paid.click(); await m.page.waitForTimeout(1300); await m.shot('selesai');
  } },
  transaksi: { as: 'dewi', async run(m) {
    await m.menu('menu', 'Keuangan', 'Transaksi');
    const add = m.button('Catat Pengeluaran'); await m.shot('catat', add); await add.click(); await m.dialog.waitFor(); await m.calm(500);
    await m.field('category').selectOption({ label: 'Internet' }).catch(() => m.dialog.getByText('Internet', { exact: true }).click()); await m.field('amount').fill('350000'); await m.field('description').fill('Internet kantor bulan ini');
    await m.shot('isi', m.field('amount').locator('xpath=ancestor::*[contains(@class,"ce-field")][1]'));
    const save = m.dialog.locator('button[type=submit]').last(); await m.shot('simpan', save); await save.click(); await m.page.waitForTimeout(1300); await m.shot('tersimpan'); await m.noToast();
    const income = m.page.locator('.ce-tab:visible', { hasText: 'Pemasukan' }).first(); await m.page.evaluate(() => scrollTo(0, 0)); await m.shot('pemasukan', income);
    await m.go('/keuangan?tab=accounts'); const check = m.button('Crosscheck').or(m.button('Catat Saldo Riil Bank')).first(); await m.shot('rekening', check); await check.click(); await m.dialog.waitFor(); await m.calm(600);
    const balance = (await m.dialog.locator('.ce-money').first().innerText()).replace(/\D/g, ''); await m.field('actual_balance').fill(balance);
    await m.shot('riil', m.field('actual_balance').locator('xpath=ancestor::*[contains(@class,"ce-field")][1]'));
    await m.shot('crosscheck', m.inDialog('Simpan Crosscheck'));
  } },
  'saldo-aturan': { as: 'dewi', async run(m) {
    await m.menu('menu', 'Keuangan', 'Saldo Driver');
    const open = async (name) => { await m.row(name).getByRole('button', { name: 'Mutasi' }).click(); await m.dialog.waitFor(); await m.calm(900); };
    await open('Budi Santoso'); const fix = m.inDialog('Penyesuaian Saldo'); await m.shot('tombol', fix); await fix.click(); await m.calm(600);
    await m.field('kind').selectOption('KOREKSI_POTONGAN').catch(() => undefined); await m.field('amount').fill('5000'); await m.field('reason').fill('Iuran terpotong dua kali');
    await m.shot('jenis', m.field('kind').locator('xpath=ancestor::*[contains(@class,"ce-field")][1]'));
    await m.shot('nominal', m.field('amount').locator('xpath=ancestor::*[contains(@class,"ce-field")][1]'));
    const save = m.dialog.locator('button[type=submit]').last(); await m.shot('simpan', save); await save.click(); await m.page.waitForTimeout(1300); await m.shot('tercatat'); await m.noToast();
    await m.go('/keuangan?tab=balances'); await open('Budi Santoso'); await m.shot('status', card(m, 'Status Driver'));
    await m.go('/keuangan?tab=rules'); await m.shot('aturan', card(m, 'Potongan Harian').getByRole('button', { name: 'Ubah' }).first());
    await m.shot('reward', m.button('Tambah Level'));
  } },
  pembukuan: { as: 'dewi', async run(m) {
    await m.menu('menu', 'Laporan', 'Laba Rugi');
    await m.shot('laba', m.page.locator('.ce-admin-body [class*="kpi"]:visible, .ce-admin-body .ce-card:visible').first());
    await m.shot('unduh', m.button('Unduh Excel'));
    await m.go('/laporan?tab=arus-kas'); await m.shot('arus', m.page.locator('.ce-admin-body .ce-card:visible').first());
    await m.go('/laporan?tab=neraca'); console.info('neraca:', (await m.page.locator('.ce-admin-body').innerText()).replace(/\s*\n+\s*/g, ' | ').slice(0, 900)); await m.shot('neraca', m.page.locator('.ce-admin-body .ce-card:visible').first());
    await m.go('/laporan?tab=jurnal'); console.info('jurnal:', (await m.page.locator('.ce-admin-body').innerText()).replace(/\s*\n+\s*/g, ' | ').slice(0, 900)); await m.shot('jurnal', m.page.locator('.ce-admin-body tbody tr:visible, .ce-admin-body .ce-list-item:visible').first());
    await m.go('/keuangan?tab=transactions'); await m.shot('kunci', m.page.locator('.ce-admin-body').getByText(/Tutup Buku/).first());
  } },
  pajak: { as: 'dewi', async run(m) {
    await m.menu('menu', 'Laporan', 'Pajak');
    const profile = card(m, 'Profil Wajib Pajak'); await profile.locator('input').nth(1).fill('00.000.000.0-000.000'); await m.shot('profil', profile);
    await m.shot('skema', card(m, 'Skema Pajak'));
    console.info('pajak:', (await m.page.locator('.ce-admin-body').innerText()).replace(/\s*\n+\s*/g, ' | ').slice(0, 2600));
    const rows = card(m, 'Rekap Per Masa Pajak'); const record = rows.getByRole('button', { name: 'Catat Setoran' }).first(); await m.shot('rekap', record);
    await record.click(); await m.dialog.waitFor(); await m.calm(600);
    await m.field('tax_ntpn').fill('CONTOH1234567890'); await m.shot('ntpn', m.field('tax_ntpn').locator('xpath=ancestor::*[contains(@class,"ce-field")][1]'));
    const save = m.dialog.locator('button[type=submit]').last(); await m.shot('simpan', save); await save.click(); await m.page.waitForTimeout(1300); await m.shot('tersimpan'); await m.noToast();
    await m.page.evaluate(() => scrollTo(0, 0)); await m.shot('unduh', m.button('Unduh Excel'));
  } },
};
