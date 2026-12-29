import { kit as k, type DemoSpec } from './mockup.js';

/** Mockups of the driver app (data on screen is example data). Texts are copied from the real screens. */
const driverNav = (active: 'b' | 's' | 'r' | 'p' | '', ids: Record<string, string> = {}) => k.nav([
  { label: 'Beranda', mark: '⌂', active: active === 'b', ...(ids.b ? { id: ids.b } : {}) },
  { label: 'Riwayat', mark: '◷', active: active === 'r' },
  { label: '', mark: '', fab: true, ...(ids.fab ? { id: ids.fab } : {}) },
  { label: 'Saldo', mark: '◈', active: active === 's', ...(ids.s ? { id: ids.s } : {}) },
  { label: 'Profil', mark: '☺', active: active === 'p' },
]);

const home = (on: boolean) => k.page(
  k.bar(),
  k.hero(
    k.row(k.strong('Andi Wijaya'), k.small('CE-017 · Lamongan Kota')),
    k.row(k.chip('▣ Rp 85.000', 'saldo'), k.chip('★ 4,8'))),
  k.body(
    k.card(k.row(k.small('Status'), k.toggle(on, 'sw')), k.strong(on ? 'ON BID' : 'OFF BID'), k.small(on ? 'Siap Menerima Order' : 'Belum Menerima Order')),
    k.card(k.row(k.strong('Order Aktif'), k.pill(on ? 'Menunggu Order' : 'Tidak Ada', on ? '' : 'warn')), k.small(on ? 'Belum Ada Order Aktif.' : 'Aktifkan ON BID Untuk Mulai Menerima Order.')),
    k.row(k.card(k.small('Order Selesai Hari Ini'), k.strong('3')), k.card(k.small('Omset Hari Ini'), k.strong('Rp 54.000'))),
    k.card(k.strong('Antrian Stay'), k.row('1  Budi', ''), k.row('2  Andi Wijaya', k.pill('Anda')), k.small('2 Driver Menunggu Di Area Anda.'))),
  driverNav('b', { s: 'saldo-nav' }));

const attendance = (photo: boolean) => [
  home(false),
  k.overlay(
    k.strong('Absen Masuk'),
    k.box(photo ? '✓ Foto sudah diambil' : 'Paskan Wajah Dan Jaket Ke Garis, Lalu Ambil Foto.', undefined, photo),
    photo ? k.notice('Jaket Terdeteksi. Hari Ini Dihitung Memakai Jaket.') : null,
    k.small('Dalam Jangkauan Kantor Cak Ed · Akurasi ±12 m'),
    photo ? k.row(k.button('Foto Ulang', undefined, 'ghost'), k.button('Kirim Absen', 'kirim')) : k.button('📷 Ambil Foto', 'foto')),
];
const withLayers = (layers: HTMLElement[]) => { const wrap = document.createElement('div'); wrap.className = 'ce-gm-layers'; wrap.append(...layers); return wrap; };

export const onBidDemo: DemoSpec = {
  id: 'on-bid', title: 'Menyalakan ON BID', summary: 'Saklar di Beranda. Belum absen: lembar Absen Masuk muncul dulu. Data contoh.',
  screens: {
    off: () => home(false),
    absen: () => withLayers(attendance(false)),
    foto: () => withLayers(attendance(true)),
    on: () => withLayers([home(true), k.toast('Status ON BID Aktif. Semoga Dalam Setiap Sentimeter Bergeraknya Roda, Ada Rezeki Yang Barokah Untuk Kita Semua. Semangat Ya Buat Hari Ini, Bismillah!!!')]),
  },
  steps: [
    { screen: 'off', target: 'sw', title: 'Ketuk saklar ON BID', text: 'Saklar abu-abu di kartu Status berarti OFF BID.' },
    { screen: 'absen', target: 'foto', title: 'Ambil foto berjaket', text: 'Belum absen hari ini, jadi lembar Absen Masuk terbuka. Ketuk Ambil Foto.' },
    { screen: 'foto', target: 'kirim', title: 'Kirim absen masuk', text: 'Foto selfie berjaket terbaca. Ketuk Kirim Absen.' },
    { screen: 'on', title: 'ON BID aktif', text: 'Saklar oranye, status ON BID, dan muncul pesan sukses. Order mulai berdatangan.', hold: 2400 },
  ],
};

const offerScreen = () => withLayers([
  home(true),
  k.overlay(
    k.row(k.strong('Order Masuk!'), k.pill('42 detik', 'warn')),
    k.card(k.small('Ongkir'), k.strong('Rp 12.000'), k.small('Setoran Rp 2.000 · Bersih Rp 10.000')),
    k.row(k.small('Layanan'), k.strong('Ed Food')),
    k.row(k.small('Alamat Ambil / Jemput'), k.strong('Warung Bu Tini · 0,8 km')),
    k.row(k.small('Alamat Tujuan / Pengantaran'), k.strong('Jl. Kusuma Bangsa 12')),
    k.row(k.small('Pembayaran'), k.strong('Tunai (COD)')),
    k.button('Terima Order', 'terima'),
    k.button('Tolak', undefined, 'ghost')),
]);

export const offerDemo: DemoSpec = {
  id: 'penawaran', title: 'Menerima penawaran order', summary: 'Penawaran memenuhi layar dengan bunyi dan getar. Data contoh.',
  screens: {
    offer: offerScreen,
    done: () => withLayers([k.page(k.bar(), k.hero(k.strong('Order CED-0142'), k.small('Order Diterima')), k.body(
      k.card(k.row(k.strong('Order Aktif'), k.pill('Order Diterima', 'info')), k.small('Warung Bu Tini → Jl. Kusuma Bangsa 12'), k.button('Mulai Menuju Alamat Outlet'))), driverNav('r')), k.toast('Order diterima. Selamat bekerja!')]),
  },
  steps: [
    { screen: 'offer', target: 'terima', title: 'Ketuk Terima Order', text: 'Waktu terbatas. Rincian ongkir, setoran, alamat, dan pembayaran terlihat sebelum Anda memutuskan.' },
    { screen: 'done', title: 'Order menjadi milik Anda', text: 'Anda langsung dibawa ke detail order. Lanjutkan dengan tombol progres.', hold: 2400 },
  ],
};

const saldoPage = (pending: boolean) => k.page(k.bar(), k.body(
  k.strong('Saldo'),
  k.hero(k.row(k.small('Saldo Aktif'), k.button('⬆ Top Up', 'topup', 'accent')), k.strong('Rp 85.000')),
  pending ? k.notice('1 Top-up (Rp 50.000) Menunggu Verifikasi Admin Keuangan.') : null,
  k.card(k.strong('Aturan Potongan Saldo'), k.small('Ketuk untuk membuka')),
  k.row(k.chip('Mutasi', undefined, true), k.chip('Top-up'), k.chip('Klaim TF'), k.chip('Simulasi')),
  k.row(k.small('Setoran Order · 15 Nov'), k.strong('+Rp 12.000')),
  k.row(k.small('Iuran Operasional · 14 Nov'), k.strong('−Rp 3.000'))), driverNav('s'));

const topupSheet = (selected: boolean, proof: boolean) => k.overlay(
  k.strong('Top-up Saldo'),
  k.field('Nominal Top-up', selected ? 'Rp. 50.000' : 'Rp.'),
  k.row(k.chip('Rp 20.000'), k.chip('Rp 50.000', 'n50', selected), k.chip('Rp 75.000'), k.chip('Rp 100.000')),
  selected ? k.notice('Bayar Tepat Sebesar Rp 50.236 · Salin. 236 kode unik, ikut jadi saldo.') : null,
  k.box(proof ? '✓ bukti-transfer.jpg' : 'Bukti Transfer · ketuk untuk memilih foto', proof ? undefined : 'bukti', proof),
  k.button('Kirim Untuk Diverifikasi', proof ? 'kirim' : undefined, proof ? '' : 'ghost'));

export const topupDemo: DemoSpec = {
  id: 'topup', title: 'Top-up saldo', summary: 'Dari Beranda ke Saldo, lalu kirim bukti transfer. Data contoh.',
  screens: {
    home: () => home(true),
    saldo: () => saldoPage(false),
    sheet: () => withLayers([saldoPage(false), topupSheet(false, false)]),
    nominal: () => withLayers([saldoPage(false), topupSheet(true, false)]),
    bukti: () => withLayers([saldoPage(false), topupSheet(true, true)]),
    sent: () => withLayers([saldoPage(true), k.toast('Top-up Terkirim. Saldo Bertambah Setelah Admin Keuangan Memverifikasi.')]),
  },
  steps: [
    { screen: 'home', target: 'saldo', title: 'Ketuk chip Saldo', text: 'Chip dompet di kanan atas Beranda membuka halaman Saldo.' },
    { screen: 'saldo', target: 'topup', title: 'Ketuk Top Up', text: 'Tombol oranye di kartu Saldo Aktif.' },
    { screen: 'sheet', target: 'n50', title: 'Pilih nominal', text: 'Pilih nominal cepat, atau ketik sendiri (minimal Rp 10.000).' },
    { screen: 'nominal', target: 'bukti', title: 'Unggah bukti transfer', text: 'Bayar persis Rp 50.236 lewat QRIS di lembar yang sama (kode unik ikut jadi saldo), lalu unggah buktinya.' },
    { screen: 'bukti', target: 'kirim', title: 'Kirim untuk diverifikasi', text: 'Ketuk Kirim Untuk Diverifikasi.' },
    { screen: 'sent', title: 'Menunggu verifikasi', text: 'Muncul pemberitahuan top-up menunggu. Saldo naik setelah Admin Keuangan menyetujui.', hold: 2400 },
  ],
};

export const driverDemos: Record<string, DemoSpec> = { [onBidDemo.id]: onBidDemo, [offerDemo.id]: offerDemo, [topupDemo.id]: topupDemo };
