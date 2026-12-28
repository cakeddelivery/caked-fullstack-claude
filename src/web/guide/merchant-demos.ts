import { kit as k, type DemoSpec } from './mockup.js';

/** Mockups of the Merchant portal (data on screen is example data). Texts are copied from the real screens (src/web/views/merchant-*.ts). */
const merchantNav = (active: 'b' | 'o' | 'p' | 'r' | 's') => k.nav([
  { label: 'Beranda', mark: '⌂', active: active === 'b' },
  { label: 'Order', mark: '✉', active: active === 'o' },
  { label: 'Produk', mark: '▣', active: active === 'p' },
  { label: 'Promosi', mark: '★', active: active === 'r' },
  { label: 'Saya', mark: '☺', active: active === 's' },
]);
const withLayers = (layers: HTMLElement[]) => { const wrap = document.createElement('div'); wrap.className = 'ce-gm-layers'; wrap.append(...layers); return wrap; };

const home = (open: boolean) => k.page(
  k.bar(),
  k.hero(
    k.row(k.strong('Warung Bu Tini'), k.pill('Terverifikasi', 'ok')),
    k.small('Cabang Lamongan Kota'),
    k.row(k.small('Status Toko: ' + (open ? 'Buka' : 'Tutup Sementara')), k.toggle(open, 'sw'))),
  k.body(
    k.row(k.card(k.strong('2'), k.small('Order Baru')), k.card(k.strong('1'), k.small('Diproses')), k.card(k.strong('0'), k.small('Siap Diambil'))),
    k.card(k.strong('Ringkasan Penjualan'), k.small('30 Hari Terakhir'), k.row(k.small('Order Selesai'), k.strong('48')), k.row(k.small('Total Penjualan'), k.strong('Rp 1.920.000')), k.row(k.small('Saldo Berjalan'), k.strong('Rp 1.728.000')))),
  merchantNav('b'));

export const storeDemo: DemoSpec = {
  id: 'toko', title: 'Buka dan tutup toko', summary: 'Saklar Status Toko di Beranda. Data contoh.',
  screens: {
    closed: () => home(false),
    open: () => withLayers([home(true), k.toast('Toko Dibuka.')]),
  },
  steps: [
    { screen: 'closed', target: 'sw', title: 'Ketuk saklar Status Toko', text: 'Tertulis "Tutup Sementara": toko tidak menerima pesanan baru dari Marketplace.' },
    { screen: 'open', title: 'Toko buka', text: 'Muncul pesan "Toko Dibuka." dan tulisan berubah menjadi Buka. Pesanan baru bisa masuk lagi.', hold: 2400 },
  ],
};

const ordersPage = (prep: 'NEW' | 'PREPARING' | 'READY') => k.page(
  k.bar(),
  k.body(
    k.strong('Order Masuk'),
    k.row(k.chip('Masuk 3', undefined, true), k.chip('Riwayat 12')),
    k.tapCard('order', k.row(k.strong('CED-0142'), k.pill(prep === 'NEW' ? 'Baru' : prep === 'PREPARING' ? 'Diproses' : 'Siap Diambil', prep === 'NEW' ? 'info' : prep === 'PREPARING' ? 'warn' : 'ok')), k.small('Rina · 2× Nasi Goreng, 1× Es Teh'), k.small('15 Nov 2026, 11.02')),
    k.card(k.row(k.strong('CED-0140'), k.pill('Diproses', 'warn')), k.small('Doni · 1× Mie Ayam'))),
  merchantNav('o'));
const orderSheet = (prep: 'NEW' | 'PREPARING') => k.overlay(
  k.strong('CED-0142'),
  k.card(k.strong('Pesanan'), k.row(k.small('Pelanggan'), k.strong('Rina')), k.row(k.small('Waktu Masuk'), k.strong('15 Nov 2026, 11.02')), k.row(k.small('Catatan'), k.strong('Pedas Sedang'))),
  k.card(k.strong('Item'), k.row(k.small('Nasi Goreng · 2 × Rp 18.000'), k.strong('Rp 36.000')), k.row(k.small('Es Teh · 1 × Rp 5.000'), k.strong('Rp 5.000'))),
  k.button(prep === 'NEW' ? 'Mulai Diproses' : 'Tandai Siap Diambil', prep === 'NEW' ? 'proses' : 'siap'),
  k.button('Tolak Order', undefined, 'ghost'));

export const orderDemo: DemoSpec = {
  id: 'proses-order', title: 'Memproses order masuk', summary: 'Dari order baru sampai siap diambil driver. Data contoh.',
  screens: {
    baru: () => ordersPage('NEW'),
    sheet1: () => withLayers([ordersPage('NEW'), orderSheet('NEW')]),
    sheet2: () => withLayers([ordersPage('PREPARING'), orderSheet('PREPARING')]),
    siap: () => ordersPage('READY'),
  },
  steps: [
    { screen: 'baru', target: 'order', title: 'Ketuk order yang baru masuk', text: 'Order berlencana Baru muncul di tab Masuk. Ketuk untuk membuka rinciannya.' },
    { screen: 'sheet1', target: 'proses', title: 'Ketuk Mulai Diproses', text: 'Cek item dan catatan pelanggan dulu, lalu mulai siapkan pesanan.' },
    { screen: 'sheet2', target: 'siap', title: 'Ketuk Tandai Siap Diambil', text: 'Setelah pesanan selesai dibungkus, tandai siap supaya driver tahu.' },
    { screen: 'siap', title: 'Order siap diambil', text: 'Lencana berubah menjadi Siap Diambil. Driver mengambil pesanan di toko Anda.', hold: 2400 },
  ],
};

const productsPage = (added: boolean) => k.page(
  k.bar(),
  k.body(
    k.strong('Produk'),
    k.button('+ Tambah Produk', 'tambah', 'accent'),
    k.card(k.row(k.strong('Nasi Goreng'), k.strong('Rp 18.000')), k.small('Makanan')),
    added ? k.card(k.row(k.strong('Es Jeruk'), k.strong('Rp 6.000')), k.small('Minuman')) : null),
  merchantNav('p'));
const productSheet = (filled: boolean) => k.overlay(
  k.strong('Tambah Produk'),
  k.card(k.strong('Foto Produk'), k.small('Simpan Produk Dulu Untuk Menambahkan Foto (Sampai 9).')),
  k.field('Nama Produk', filled ? 'Es Jeruk' : ''),
  k.field('Kategori', filled ? 'Minuman' : ''),
  k.field('Harga (Rp)', filled ? '6000' : ''),
  k.button('Tambah Produk', filled ? 'simpan' : undefined, filled ? '' : 'ghost'));

export const productDemo: DemoSpec = {
  id: 'tambah-produk', title: 'Menambah produk', summary: 'Dari menu Produk sampai produk tampil di daftar. Data contoh.',
  screens: {
    list: () => productsPage(false),
    kosong: () => withLayers([productsPage(false), productSheet(false)]),
    isi: () => withLayers([productsPage(false), productSheet(true)]),
    done: () => withLayers([productsPage(true), k.toast('Produk Ditambahkan. Atur Foto Dan Variasinya Di Bawah.')]),
  },
  steps: [
    { screen: 'list', target: 'tambah', title: 'Ketuk Tambah Produk', text: 'Tombol di bagian atas menu Produk.' },
    { screen: 'kosong', title: 'Isi data produk', text: 'Isi Nama Produk dan Harga (wajib). Kategori dan Deskripsi boleh dikosongkan.', hold: 1600 },
    { screen: 'isi', target: 'simpan', title: 'Ketuk Tambah Produk', text: 'Foto, Variasi & Harga, dan Pilihan Tambahan baru bisa diisi setelah produk tersimpan.' },
    { screen: 'done', title: 'Produk tersimpan', text: 'Produk muncul di daftar, lalu formulir terbuka lagi supaya Anda bisa langsung menambah foto dan variasi.', hold: 2400 },
  ],
};

const promoPage = (done: boolean) => k.page(
  k.bar(),
  k.body(
    k.row(k.chip('Promo', undefined, true), k.chip('Banner Iklan')),
    k.strong('Promo'),
    k.button('+ Tambah Promo', 'tambah', 'accent'),
    done ? k.card(k.row(k.strong('Diskon Akhir Bulan'), k.pill('Aktif', 'ok')), k.small('Diskon 10% (maks Rp 15.000) · Min. Belanja Rp 30.000')) : null),
  merchantNav('r'));
const promoSheet = (percent: boolean) => k.overlay(
  k.strong('Tambah Promo'),
  k.small('Promo Berlaku Otomatis Saat Checkout Memenuhi Syarat — Pelanggan Tidak Perlu Memasukkan Kode Apa Pun.'),
  k.field('Nama Promo', percent ? 'Diskon Akhir Bulan' : ''),
  k.row(k.chip('Persen', 'persen', percent), k.chip('Nominal Tetap'), k.chip('Gratis Ongkir')),
  percent ? k.field('Besar Diskon (%)', '10') : null,
  percent ? k.field('Minimal Belanja (Rp)', '30000') : null,
  k.button('Simpan', percent ? 'simpan' : undefined, percent ? '' : 'ghost'));

export const promoDemo: DemoSpec = {
  id: 'tambah-promo', title: 'Membuat promo diskon', summary: 'Promo otomatis tanpa kode. Data contoh.',
  screens: {
    list: () => promoPage(false),
    form: () => withLayers([promoPage(false), promoSheet(false)]),
    persen: () => withLayers([promoPage(false), promoSheet(true)]),
    done: () => withLayers([promoPage(true), k.toast('Promo Disimpan.')]),
  },
  steps: [
    { screen: 'list', target: 'tambah', title: 'Ketuk Tambah Promo', text: 'Ada di tab Promo, menu Promosi.' },
    { screen: 'form', target: 'persen', title: 'Pilih Jenis Diskon', text: 'Pilih Persen, Nominal Tetap, atau Gratis Ongkir. Isian di bawahnya menyesuaikan pilihan.' },
    { screen: 'persen', target: 'simpan', title: 'Isi dan simpan', text: 'Isi nama, besar diskon, dan minimal belanja, lalu ketuk Simpan.' },
    { screen: 'done', title: 'Promo aktif', text: 'Promo tampil di daftar dengan lencana Aktif dan berlaku otomatis di checkout.', hold: 2400 },
  ],
};

export const merchantDemos: Record<string, DemoSpec> = { [storeDemo.id]: storeDemo, [orderDemo.id]: orderDemo, [productDemo.id]: productDemo, [promoDemo.id]: promoDemo };
