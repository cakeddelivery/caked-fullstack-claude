import { kit as k, type DemoSpec } from './mockup.js';

/** Mockups of the Admin portal on a phone (data on screen is example data). Texts are copied from the real screens (src/web/views/admin-*.ts, staff-attendance.ts). */
const adminNav = (active: 'd' | 'o' | 'a' | 'l' | 'm') => k.nav([
  { label: 'Dashboard', mark: '▦', active: active === 'd' },
  { label: 'Order', mark: '✉', active: active === 'o' },
  { label: 'Absensi', mark: '◷', active: active === 'a' },
  { label: 'Live', mark: '◉', active: active === 'l' },
  { label: 'Menu', mark: '☰', active: active === 'm' },
]);
const withLayers = (layers: HTMLElement[]) => { const wrap = document.createElement('div'); wrap.className = 'ce-gm-layers'; wrap.append(...layers); return wrap; };

const ordersPage = (assigned: boolean) => k.page(
  k.bar(),
  k.body(
    k.row(k.strong('Order Dan Invoice'), k.chip('+ Order Manual', 'manual')),
    k.row(k.chip('Aktif', undefined, true), k.chip('Selesai'), k.chip('Dibatalkan'), k.chip('Semua')),
    k.card(k.row(k.strong('CED-0143'), k.pill(assigned ? 'Order Diterima' : 'Menunggu Admin', assigned ? 'info' : 'warn')), k.small('Rina → Jl. Kusuma Bangsa 12'), k.row(k.small(assigned ? 'Driver: Budi' : 'Tanpa Driver'), k.chip('Detail', 'detail'))),
    k.card(k.row(k.strong('CED-0141'), k.pill('Dalam Perjalanan', 'info')), k.small('Doni → Jl. Veteran 8'))),
  adminNav('o'));

const manualForm = (filled: boolean) => k.overlay(
  k.strong('Order Manual'),
  k.row(k.chip('Ed Food'), k.chip('Ed Bike'), k.chip('Ed Send', 'layanan', filled), k.chip('Ed Shop')),
  k.field('Nomor WhatsApp Pelanggan', filled ? '081234567890' : ''),
  k.field('Nama Pelanggan', filled ? 'Rina' : ''),
  k.field('Alamat Tujuan', filled ? 'Jl. Kusuma Bangsa 12' : ''),
  k.field('Region Tujuan', filled ? 'Lamongan Kota' : ''),
  k.button('Buat Order', filled ? 'buat' : undefined, filled ? '' : 'ghost'));

export const manualOrderDemo: DemoSpec = {
  id: 'order-manual', title: 'Membuat order manual', summary: 'Untuk order yang masuk lewat WhatsApp atau telepon. Data contoh.',
  screens: {
    list: () => ordersPage(false),
    kosong: () => withLayers([ordersPage(false), manualForm(false)]),
    isi: () => withLayers([ordersPage(false), manualForm(true)]),
    done: () => withLayers([ordersPage(false), k.overlay(k.strong('Order Dibuat'), k.pill('Menunggu Admin', 'warn'), k.small('Tugaskan Driver Dari Daftar Order. Kirim Invoice Ke Pelanggan:'), k.button('Buka Di Daftar Order'), k.button('Buat Order Lagi', undefined, 'ghost'))]),
  },
  steps: [
    { screen: 'list', target: 'manual', title: 'Ketuk Order Manual', text: 'Tombol ada di halaman Order, atau di bilah atas versi layar lebar.' },
    { screen: 'kosong', title: 'Isi data pelanggan', text: 'Pilih layanan, isi Nomor WhatsApp, Nama, Alamat Tujuan, dan Region Tujuan. Ongkir dihitung dari region tujuan.', hold: 1800 },
    { screen: 'isi', target: 'buat', title: 'Ketuk Buat Order', text: 'Tagihan terlihat sebelum Anda membuat order. Kolom bertanda merah wajib diperbaiki dulu.' },
    { screen: 'done', title: 'Order dibuat', text: 'Status Menunggu Admin. Berikutnya tugaskan driver dan kirim link invoice ke pelanggan.', hold: 2600 },
  ],
};

const detailSheet = (picked: boolean) => k.overlay(
  k.strong('CED-0143'),
  k.card(k.strong('Ringkasan'), k.row(k.small('Pelanggan'), k.strong('Rina')), k.row(k.small('Tujuan'), k.strong('Jl. Kusuma Bangsa 12'))),
  k.card(k.strong('Tindakan Admin'), k.button('Tugaskan Driver', 'tugas'), k.button('Koreksi Data Order', undefined, 'ghost'), k.button('Batalkan Order', undefined, 'ghost')),
  picked ? null : null);
const assignSheet = (picked: boolean) => k.overlay(
  k.strong('Tugaskan Driver Untuk CED-0143'),
  k.row(k.chip('Budi · STAY 1', 'drv', picked), k.chip('Andi · STAY 2')),
  k.small('Order Akan Berpindah Ke Status "Order Diterima" Atas Nama Driver Yang Dipilih.'),
  k.button('Tugaskan', picked ? 'ok' : undefined, picked ? '' : 'ghost'));

export const assignDemo: DemoSpec = {
  id: 'tugaskan-driver', title: 'Menugaskan driver ke order', summary: 'Untuk order yang belum punya driver. Data contoh.',
  screens: {
    list: () => ordersPage(false),
    detail: () => withLayers([ordersPage(false), detailSheet(false)]),
    pilih: () => withLayers([ordersPage(false), assignSheet(false)]),
    dipilih: () => withLayers([ordersPage(false), assignSheet(true)]),
    done: () => withLayers([ordersPage(true), k.toast('Driver Berhasil Ditugaskan.')]),
  },
  steps: [
    { screen: 'list', target: 'detail', title: 'Buka detail order', text: 'Order bertanda Tanpa Driver dan status Menunggu Admin perlu ditugaskan.' },
    { screen: 'detail', target: 'tugas', title: 'Ketuk Tugaskan Driver', text: 'Ada di kartu Tindakan Admin.' },
    { screen: 'pilih', target: 'drv', title: 'Pilih driver', text: 'Pilih driver yang tersedia, biasanya yang antriannya paling depan.' },
    { screen: 'dipilih', target: 'ok', title: 'Ketuk Tugaskan', text: 'Order pindah ke status Order Diterima atas nama driver itu.' },
    { screen: 'done', title: 'Driver ditugaskan', text: 'Muncul pesan sukses dan nama driver tampil di kartu order.', hold: 2400 },
  ],
};

const applicantsPage = (done: boolean) => k.page(
  k.bar(),
  k.body(
    k.strong('Verifikasi Pendaftaran Driver'),
    k.row(k.chip('Perlu Diverifikasi', undefined, true), k.chip('Interview'), k.chip('Disetujui')),
    done ? k.small('Tidak Ada Pendaftaran') : k.card(k.row(k.strong('Joko Santoso'), k.pill('Perlu Diverifikasi', 'warn')), k.small('Motor · Lamongan Kota'), k.row(k.small('15 Nov 2026'), k.chip('Tinjau', 'tinjau')))),
  adminNav('m'));
const reviewSheet = (filled: boolean) => k.overlay(
  k.strong('Tinjau Pendaftaran'),
  k.small('Data Diri, Kendaraan, Dan Dokumen Pendaftar Tampil Di Atas Bagian Keputusan.'),
  k.field('Area Operasional', filled ? 'Lamongan Kota' : ''),
  k.field('Nama Stay', filled ? 'joko.s' : ''),
  k.row(k.chip('Training (Tahap Awal)', 'mulai', filled), k.chip('Aktif Langsung')),
  k.button('Setujui Dan Buat Akun Driver', filled ? 'setuju' : undefined, filled ? '' : 'ghost'),
  k.button('Tolak Pendaftaran', undefined, 'ghost'));

export const approveDriverDemo: DemoSpec = {
  id: 'verifikasi-driver', title: 'Menyetujui pendaftaran driver', summary: 'Dari daftar pendaftar sampai akun driver dibuat. Data contoh.',
  screens: {
    list: () => applicantsPage(false),
    kosong: () => withLayers([applicantsPage(false), reviewSheet(false)]),
    isi: () => withLayers([applicantsPage(false), reviewSheet(true)]),
    done: () => withLayers([applicantsPage(true), k.toast('Akun Driver Dibuat Untuk Joko Santoso')]),
  },
  steps: [
    { screen: 'list', target: 'tinjau', title: 'Ketuk Tinjau', text: 'Pendaftar baru berstatus Perlu Diverifikasi. Idealnya sudah melewati interview.' },
    { screen: 'kosong', title: 'Periksa data lalu isi keputusan', text: 'Cek data diri, kendaraan, dan foto dokumen. Isi Area Operasional dan Nama Stay (3–30 karakter).', hold: 1800 },
    { screen: 'isi', target: 'setuju', title: 'Ketuk Setujui Dan Buat Akun Driver', text: 'Kata sandi awal dibuat otomatis dan dikirim lewat WhatsApp ke pendaftar.' },
    { screen: 'done', title: 'Akun dibuat', text: 'Pendaftar hilang dari antrian dan muncul di Data Driver.', hold: 2400 },
  ],
};

const attendancePage = (stage: 'out' | 'in') => k.page(
  k.bar(),
  k.body(
    k.strong('Absensi'),
    k.card(k.strong('Absensi Langsung'), k.row(k.small('Jam Kerja'), k.strong('07.00 - 14.30')),
      k.row(k.small('Masuk'), k.strong(stage === 'in' ? '07.02' : 'Belum Absen')),
      stage === 'in' ? k.button('Absen Pulang', undefined, 'ghost') : k.button('Absen Masuk', 'masuk', 'accent')),
    k.card(k.strong('Riwayat Absensi'), k.small('Riwayat Absen Masuk Dan Pulang Anda Akan Muncul Di Sini.'))),
  adminNav('a'));

export const staffAttendanceDemo: DemoSpec = {
  id: 'absen-staf', title: 'Absen masuk Admin', summary: 'Absen harian staf di menu Absensi. Data contoh.',
  screens: {
    belum: () => attendancePage('out'),
    sudah: () => withLayers([attendancePage('in'), k.toast('Absen Masuk Tercatat.')]),
  },
  steps: [
    { screen: 'belum', target: 'masuk', title: 'Ketuk Absen Masuk', text: 'Titik oranye pada ikon Absensi di bilah bawah berarti Anda belum absen hari ini.' },
    { screen: 'sudah', title: 'Absen tercatat', text: 'Jam masuk tampil dan tombol berganti menjadi Absen Pulang. Sebelum pulang, kirim laporan shift dari HP Cak Ed.', hold: 2600 },
  ],
};

export const adminDemos: Record<string, DemoSpec> = {
  [manualOrderDemo.id]: manualOrderDemo, [assignDemo.id]: assignDemo, [approveDriverDemo.id]: approveDriverDemo, [staffAttendanceDemo.id]: staffAttendanceDemo,
};
