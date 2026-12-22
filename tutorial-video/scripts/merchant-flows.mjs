/** Alur yang direkam untuk tiap video Merchant (akun contoh Warung Bu Ani dari seed-merchant.mjs). `guest`: belum masuk. */
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const asset = (name) => join('public/brand/generik', name + '.jpg');
const slip = () => { const file = join(mkdtempSync(join(tmpdir(), 'slip-')), 'bukti.jpg'); execFileSync('convert', ['-size', '720x900', 'xc:#ffffff', '-fill', '#1B7A4C', '-draw', 'circle 360,190 360,120', '-fill', '#1F1530', '-font', 'DejaVu-Sans-Bold', '-gravity', 'north', '-pointsize', '40', '-annotate', '+0+300', 'Transfer Berhasil', '-pointsize', '54', '-annotate', '+0+380', 'Rp 100.000', '-pointsize', '26', '-annotate', '+0+490', 'Ke: CAK ED DELIVERY', '-fill', '#8a2036', '-pointsize', '30', '-annotate', '+0+600', 'CONTOH', file]); return file; };
const card = (m, title) => m.page.locator('.ce-card:visible', { hasText: title }).last();
const nav = (m, label) => m.page.locator('.ce-bottom-nav button', { hasText: label });
const row = (m, label) => m.page.locator('.ce-mh-row', { hasText: label }).first();
const box = (m, name) => m.field(name).locator('xpath=ancestor::*[contains(@class,"ce-field")][1]');
const choice = (m, label) => m.page.getByRole('radio', { name: label }).or(m.page.getByRole('button', { name: label, exact: true })).filter({ visible: true }).last();
const tap = async (m, shot, target, wait = 500) => { await m.shot(shot, target); await target.click(); await m.calm(wait); };
const openOrder = async (m, customer, shot) => { const target = m.page.locator('.ce-tappable-row', { hasText: customer }).first(); if (shot) await m.shot(shot, target); await target.click(); await m.dialog.waitFor(); await m.calm(700); };

export const flows = {
  daftar: { guest: true, async run(m) {
    await tap(m, 'tombol', m.page.getByRole('button', { name: 'Daftar Merchant' }).or(m.page.getByRole('link', { name: 'Daftar Merchant' })).first(), 1500);
    await m.field('owner_name').fill('Pak Min'); await m.field('whatsapp_number').fill('081234567890'); await m.field('email').fill('sotopakmin@contoh.id');
    await m.shot('pemilik', card(m, 'Data Pemilik'));
    await m.field('outlet_name').fill('Soto Lamongan Pak Min');
    const claim = m.page.getByRole('button', { name: 'Ya, Ini Outlet Saya' }).first(); await claim.waitFor();
    await tap(m, 'klaim', claim);
    await choice(m, /^Makanan Dan Minuman/).click(); await m.calm(900); await choice(m, /^Makanan Berat/).click();
    await m.field('address_text').fill('Jl. Veteran 30, Lamongan'); await m.region('region_name', 'Banjarmendalan');
    await m.shot('kategori', m.page.locator('.ce-field', { hasText: 'Kategori Usaha' }).last());
    await m.page.locator('input[name=logo]').setInputFiles(asset('makanan')); await m.page.locator('input[name=front_photo]').setInputFiles(asset('bakar')); await m.page.waitForTimeout(1200);
    await m.shot('foto', m.page.locator('input[name=logo]').locator('xpath=ancestor::*[contains(@class,"ce-field")][1]'));
    await choice(m, /^Tidak/).click().catch(() => undefined);
    for (const name of ['no_markup_pledge', 'consent']) await m.page.locator('input[name=' + name + ']').check();
    await tap(m, 'kirim', m.button('Kirim Pendaftaran'), 1500);
    await m.page.getByText('Langkah Berikutnya').waitFor(); await m.shot('terkirim');
  } },
  profil: { async run(m) {
    await tap(m, 'saya', nav(m, 'Saya'));
    await tap(m, 'usaha', row(m, 'Profil Usaha'), 700);
    await m.shot('nama', box(m, 'name'));
    await tap(m, 'simpan', m.inDialog('Simpan'), 900); await m.noToast();
    await tap(m, 'foto', row(m, 'Foto Usaha'), 700);
    const files = m.dialog.locator('input[type=file]'); await files.nth(0).setInputFiles(asset('sehat')); await files.nth(1).setInputFiles(asset('bakar')); await m.page.waitForTimeout(1200);
    await tap(m, 'simpan-foto', m.inDialog('Simpan Foto'), 1500); await m.page.evaluate(() => scrollTo(0, 0));
    await m.noToast(); await m.shot('hasil', m.page.locator('.ce-mh-profile'));
  } },
  cabang: { async run(m) {
    const status = m.page.locator('.ce-mh-status');
    await tap(m, 'status', status, 900); await m.noToast(); await m.shot('tutup', status);
    await status.click(); await m.calm(900); await m.noToast();
    await nav(m, 'Saya').click(); await m.calm();
    await tap(m, 'menu', row(m, 'Cabang Dan Jadwal'), 700);
    await tap(m, 'ubah', m.button('Ubah'), 700);
    await m.shot('jam', box(m, 'opens_at'));
    await tap(m, 'simpan', m.inDialog('Simpan'), 900); await m.noToast();
    await tap(m, 'jadwal', m.button('Jadwal'), 900);
    const day = m.dialog.locator('.ce-day-row', { hasText: 'Jumat' }); await day.locator('input[type=checkbox]').check(); await m.dialog.locator('[name=opens_5]').fill('13:00').catch(() => undefined);
    await m.shot('hari', day);
    await m.shot('simpan-jadwal', m.inDialog('Simpan Jadwal'));
  } },
  produk: { async run(m) {
    await tap(m, 'menu', nav(m, 'Produk'));
    await tap(m, 'tambah', m.button('Tambah Produk'), 700);
    await m.dialog.locator('input[type=file]').first().setInputFiles(asset('bakar')); await m.page.waitForTimeout(1200);
    await m.shot('foto', m.dialog.locator('input[type=file]').first().locator('xpath=ancestor::*[contains(@class,"ce-field")][1]'));
    await m.field('name').fill('Ayam Bakar Madu'); await m.field('price').fill('22000');
    await m.shot('isi', box(m, 'price'));
    await tap(m, 'simpan', m.inDialog('Tambah Produk'), 1500); await m.noToast();
    const group = m.dialog.locator('[name=group_name]').first(); await group.fill('Ukuran'); await m.dialog.locator('[name=group_options]').first().fill('Paha, Dada'); await m.page.keyboard.press('Tab'); await m.page.waitForTimeout(600);
    for (const [index, price] of ['22000', '25000'].entries()) await m.dialog.locator('.ce-variant-row input').nth(index).fill(price);
    await m.shot('variasi', m.dialog.locator('.ce-variant-row').first());
    await m.inDialog('Simpan Variasi & Harga').click(); await m.calm(1200); await m.noToast();
    await m.shot('tambahan', m.dialog.getByRole('button', { name: /Tambah Grup Pilihan/ }));
    await m.go('/produk'); await m.shot('hasil', m.page.locator('.ce-list-item', { hasText: 'Ayam Bakar Madu' }).first());
  } },
  order: { async run(m) {
    await m.shot('beranda', m.page.locator('.ce-mh-counts'));
    await nav(m, 'Order').click(); await m.calm(700);
    await openOrder(m, 'Rina Amelia', 'buka');
    await m.shot('rincian', m.dialog.locator('.ce-card', { hasText: 'Item' }).last());
    await tap(m, 'mulai', m.inDialog('Mulai Diproses'), 900); await m.noToast();
    await openOrder(m, 'Rina Amelia'); await tap(m, 'siap', m.inDialog('Tandai Siap Diambil'), 900); await m.noToast();
    await m.shot('status', m.page.locator('.ce-tappable-row', { hasText: 'Rina Amelia' }).first());
    await openOrder(m, 'Pak Yanto'); await tap(m, 'tolak', m.inDialog('Tolak Order'), 700);
    await m.field('reason').fill('Stok mie habis'); await m.shot('alasan', m.inDialog('Tolak Order'));
  } },
  chat: { async run(m) {
    await nav(m, 'Order').click(); await m.calm(700);
    await openOrder(m, 'Mas Fajar', 'buka');
    await tap(m, 'tombol', m.inDialog('Chat Driver'), 1000);
    await m.shot('pesan', m.dialog.getByText('Pesanan sudah siap?').first());
    await tap(m, 'cepat', m.dialog.getByRole('button', { name: 'Pesanan sedang diproses' }), 1200);
    await m.dialog.locator('textarea').fill('Sepuluh menit lagi siap, ya.'); await m.shot('tulis', m.dialog.locator('textarea'));
    await tap(m, 'kirim', m.inDialog('Kirim'), 1200);
    await m.shot('terkirim');
  } },
  promo: { async run(m) {
    await tap(m, 'menu', nav(m, 'Promosi'));
    await tap(m, 'tambah', m.button('Tambah Promo'), 700);
    await m.field('name').fill('Diskon Akhir Bulan'); await m.field('discount_percent').fill('10');
    await m.shot('jenis', m.dialog.locator('.ce-field', { hasText: 'Jenis Diskon' }).first());
    await m.shot('besar', box(m, 'discount_percent'));
    await m.field('min_subtotal_amount').fill('30000'); await m.shot('minimal', box(m, 'min_subtotal_amount'));
    await tap(m, 'simpan', m.inDialog('Simpan'), 900); await m.shot('tersimpan'); await m.noToast();
    await m.button('Tambah Promo').click(); await m.calm(700); await m.field('name').fill('Gratis Ongkir');
    await choice(m, 'Gratis Ongkir').click(); await m.calm(400); await m.page.locator('dialog[open] [name=discount_amount]:visible').last().fill('5000');
    await m.shot('ongkir', m.page.locator('dialog[open] [name=discount_amount]:visible').last().locator('xpath=ancestor::*[contains(@class,"ce-field")][1]'));
  } },
  laporan: { start: '/promosi', async run(m) {
    await tap(m, 'banner', m.page.locator('.ce-tab', { hasText: 'Banner' }), 700);
    await tap(m, 'ajukan', m.button('Ajukan Banner Baru'), 700);
    await m.field('placement_id').selectOption({ index: 1 }); await m.calm(300);
    await m.shot('penempatan', box(m, 'placement_id'));
    const files = m.dialog.locator('input[type=file]'); await files.nth(0).setInputFiles(asset('makanan')); await files.nth(1).setInputFiles(slip()); await m.page.waitForTimeout(1200);
    await m.shot('bukti', m.dialog.locator('.ce-field', { hasText: 'Bukti Transfer' }).last());
    await m.shot('kirim', m.inDialog('Kirim Pengajuan'));
    await m.go('/ringkasan'); await m.shot('ringkasan', card(m, 'Ringkasan'));
    await m.go('/tagihan'); await m.shot('tagihan', card(m, 'Tagihan'));
  } },
};
