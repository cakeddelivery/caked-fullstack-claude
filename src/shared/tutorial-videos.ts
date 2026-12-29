/** Video tutorial (Cak Ed, 22 Des 2026): daftar video yang tampil di dalam bab Panduan Dan FAQ tiap portal.
 * Berkas MP4 tidak ada di kode: Owner mengunggahnya, lalu disimpan di penyimpanan media (R2). Daftar ini dipakai server
 * (siapa boleh melihat apa) dan tampilan (judul dan urutan). Kelompok `pelanggan` boleh ditonton siapa pun tanpa masuk (Cak Ed, 28 Des 2026). */
export type VideoGroup = 'pelanggan' | 'driver' | 'merchant' | 'admin' | 'hrd' | 'keuangan';
export type VideoMode = 'hp' | 'desktop';
export type TutorialVideo = {
  id: string;
  group: VideoGroup;
  title: string;
  summary: string;
  /** Versi yang dibuat: Driver dan Merchant hanya HP, video Admin punya versi HP dan laptop. */
  modes: readonly VideoMode[];
  /** Ditahan: tidak tampil dan tidak bisa diunggah sampai Owner merilisnya. */
  hold?: boolean;
};

const phone: readonly VideoMode[] = ['hp'];
const both: readonly VideoMode[] = ['hp', 'desktop'];
const video = (group: VideoGroup, id: string, title: string, summary: string, modes: readonly VideoMode[], hold?: boolean): TutorialVideo => ({ id, group, title, summary, modes, ...(hold ? { hold } : {}) });

export const TUTORIAL_VIDEOS: readonly TutorialVideo[] = [
  video('pelanggan', 'sos-website', 'Kenalan dengan Website Cak Ed', 'Pesan semua layanan dari app.caked.id.', phone),
  video('pelanggan', 'sos-fitur', 'Fitur di Website Cak Ed', 'Dari pilih layanan sampai pantau pesanan.', phone),
  video('pelanggan', 'sos-manfaat', 'Kenapa Order Lewat Website', 'Lebih jelas, tercatat, dan mudah dilacak.', phone),
  video('pelanggan', 'pesan-food', 'Cara Pesan Ed Food', 'Pilih outlet, tambah menu, lalu checkout.', phone),
  video('pelanggan', 'pesan-shop', 'Cara Pesan Ed Shop', 'Titip belanja, termasuk dari toko lain.', phone),
  video('pelanggan', 'pesan-bike', 'Cara Pesan Ed Bike', 'Isi titik jemput dan tujuan.', phone),
  video('pelanggan', 'pesan-send', 'Cara Pesan Ed Send', 'Kirim barang sampai ke penerima.', phone),
  video('pelanggan', 'pesan-car', 'Cara Pesan Ed Car', 'Pilih jumlah penumpang dan jadwal.', phone),
  video('pelanggan', 'pesan-random', 'Cara Pesan Ed Random', 'Minta bantuan kecil di rumah.', phone),
  video('pelanggan', 'pesan-tunai', 'Cara Tarik Dan Setor Tunai', 'Uang dijemput atau diantar driver.', phone),
  video('pelanggan', 'info-nota', 'Nota Diganti Link Invoice', 'Berlaku mulai 1 Januari 2027, order lama tetap tersimpan.', phone),
  video('pelanggan', 'info-invoice', 'Nota Berganti Jadi Invoice', 'Riwayat dan Gratis Ongkir kini tercatat otomatis.', phone),
  video('pelanggan', 'sos-invoice', 'Cara Pakai Link Invoice', 'Semua info pesanan ada di satu link.', phone),
  video('pelanggan', 'edu-rating', 'Cara Menilai Driver', 'Beri bintang setelah pesanan selesai.', phone),
  video('pelanggan', 'edu-bantuan', 'Cara Meminta Bantuan', 'Kirim keluhan langsung dari invoice.', phone),
  video('pelanggan', 'sos-merchant', 'Gabung Jadi Merchant', 'Jual makanan atau barang lewat Cak Ed.', phone),
  video('pelanggan', 'sos-driver', 'Gabung Jadi Mitra Driver', 'Syarat dan cara mendaftar.', phone),

  video('driver', 'masuk', 'Masuk Pertama Kali', 'Login, ganti kata sandi, dan nyalakan izin.', phone),
  video('driver', 'beranda', 'Mengenal Beranda', 'Arti setiap kartu dan tombol.', phone),
  video('driver', 'on-bid', 'Cara ON BID dan OFF BID', 'Order hanya masuk saat status kamu ON BID.', phone),
  video('driver', 'penawaran', 'Cara Menerima Order Masuk', 'Baca dulu, lalu terima sebelum waktu habis.', phone),
  video('driver', 'kerjakan', 'Proses Order Ed Food', 'Dari terima order sampai selesai.', phone),
  video('driver', 'proses-shop', 'Proses Order Ed Shop', 'Belanja di toko, lalu antar ke pelanggan.', phone),
  video('driver', 'proses-send', 'Proses Order Ed Send', 'Ambil barang, validasi, lalu antar.', phone),
  video('driver', 'proses-bike', 'Proses Order Ed Bike', 'Jemput dan antar penumpang.', phone),
  video('driver', 'proses-car', 'Proses Order Ed Car', 'Jemput dan antar pelanggan dengan mobil.', phone),
  video('driver', 'proses-random', 'Proses Order Ed-Random', 'Membantu pelanggan di satu lokasi.', phone),
  video('driver', 'order-baru', 'Membuat Order Sendiri', 'Saat pelanggan pesan langsung ke kamu.', phone),
  video('driver', 'riwayat', 'Melihat Riwayat Order', 'Cari order lama dengan cepat.', phone),
  video('driver', 'topup', 'Cara Top Up Saldo', 'Transfer, unggah bukti, tunggu verifikasi.', phone),
  video('driver', 'klaim-tf', 'Cara Klaim TF', 'Untuk order yang dibayar lewat transfer.', phone),
  video('driver', 'potongan', 'Sistem Potongan Saldo', 'Kapan saldo dipotong dan cara menghindarinya.', phone),
  video('driver', 'klasemen', 'Klasemen dan Driver Gacor', 'Kejar hadiah bulanan dan lencana emas.', phone),
  video('driver', 'izin', 'Cara Mengajukan Izin', 'Untuk sakit, musibah, atau acara keluarga.', phone),
  video('driver', 'profil', 'Ubah Data dan Resign', 'Semua ada di menu Profil.', phone),
  video('driver', 'masalah', 'Kalau Ada Masalah', 'Yang bisa dicek sendiri sebelum tanya Admin.', phone),

  video('merchant', 'merchant-daftar', 'Daftar Jadi Merchant', 'Isi data, klaim outlet, lalu tunggu Admin.', phone),
  video('merchant', 'merchant-profil', 'Atur Profil, Logo, dan Foto', 'Supaya toko Anda mudah dikenali pelanggan.', phone),
  video('merchant', 'merchant-cabang', 'Atur Jam Buka dan Cabang', 'Termasuk cara menutup toko sementara.', phone),
  video('merchant', 'merchant-produk', 'Tambah Produk dan Variasi', 'Foto, harga, ukuran, sampai pilihan tambahan.', phone),
  video('merchant', 'merchant-order', 'Terima dan Siapkan Order', 'Dari order masuk sampai siap diambil driver.', phone),
  video('merchant', 'merchant-chat', 'Chat dengan Driver', 'Kabari driver tanpa bertukar nomor.', phone),
  video('merchant', 'merchant-promo', 'Buat Promo dan Gratis Ongkir', 'Berlaku otomatis, tanpa kode.', phone),
  video('merchant', 'merchant-laporan', 'Banner Iklan dan Tagihan', 'Pasang iklan, lalu cek hasil penjualan.', phone),

  video('admin', 'admin-dashboard', 'Mengenal Dashboard dan Live Tracking', 'Pantau order dan driver dari satu halaman.', both),
  video('admin', 'admin-order-manual', 'Membuat Order Manual dan Cek Ongkir', 'Untuk pelanggan yang pesan lewat chat WhatsApp.', both),
  video('admin', 'admin-tugaskan', 'Cara Menugaskan Driver', 'Order yang menunggu, langsung dapat driver.', both),
  video('admin', 'admin-ubah-batal', 'Mengubah dan Membatalkan Order', 'Alamat salah atau pelanggan batal? Begini caranya.', both),
  video('admin', 'admin-verifikasi-driver', 'Verifikasi Pendaftaran Driver', 'Dari cek dokumen, interview, sampai akun jadi.', both),
  video('admin', 'admin-data-driver', 'Data Driver, Absensi, dan Izin', 'Cek driver, bukti absen, dan pengajuan izin.', both),
  video('admin', 'admin-performa', 'Rating, Gacor, dan Klasemen', 'Pantau kualitas driver dan hadiah bulanannya.', both),
  video('admin', 'admin-uang', 'Verifikasi Top Up, Klaim TF, dan Refund', 'Untuk Admin Operasional, Admin Keuangan, dan Owner.', both),
  video('admin', 'admin-tutup-hari', 'Tutup Hari, Mutasi, dan Laporan', 'Untuk Admin Operasional, Admin Keuangan, dan Owner.', both),
  video('admin', 'admin-merchant', 'Mengelola Outlet dan Merchant', 'Dari data outlet sampai akun Merchant jadi.', both),
  video('admin', 'admin-bantuan', 'Bantuan, Pesan, dan Informasi Driver', 'Balas keluhan dan kabari semua driver.', both),
  video('admin', 'admin-pengaturan', 'Master Data dan Hak Akses', 'Khusus Owner.', both),

  video('hrd', 'hrd-interview', 'Jadwal Interview Pelamar Driver', 'Atur jadwal dan catat siapa yang datang.', both),
  video('hrd', 'hrd-staf-baru', 'Menerima Staf Baru', 'Dari link pendaftaran sampai akunnya jadi.', both),
  video('hrd', 'hrd-absensi', 'Absensi dan Laporan Shift', 'Untuk HRD dan Admin Operasional.', both),

  video('keuangan', 'keuangan-gaji', 'Slip Gaji Karyawan', 'Hitung, bayar, dan simpan buktinya.', both),
  video('keuangan', 'keuangan-transaksi', 'Transaksi dan Rekening', 'Catat uang keluar masuk, lalu cocokkan dengan bank.', both),
  video('keuangan', 'keuangan-saldo-aturan', 'Penyesuaian Saldo dan Aturan Iuran', 'Betulkan salah potong dan atur iuran harian.', both),
  video('keuangan', 'keuangan-pembukuan', 'Membaca Pembukuan', 'Laba rugi, arus kas, neraca, dan jurnal.', both),
  video('keuangan', 'keuangan-pajak', 'Rekap dan Setoran Pajak', 'Cek yang harus disetor, lalu catat buktinya.', both),
];

export const GROUP_LABELS: Record<VideoGroup, string> = { pelanggan: 'Pelanggan', driver: 'Driver', merchant: 'Merchant', admin: 'Admin Operasional', hrd: 'HRD', keuangan: 'Keuangan' };

/** Bab Panduan tempat tiap video tampil (Cak Ed, 22 Des 2026: video digabung ke bab, bukan tab terpisah). Satu bab boleh punya
 * beberapa video, satu video boleh muncul di beberapa bab. Nomor bab mengikuti `id` bab di src/web/guide; tes memastikan semuanya ada. */
export const VIDEO_CHAPTERS: Readonly<Record<string, readonly string[]>> = {
  'sos-website': ['mulai'], 'sos-fitur': ['mulai', 'pesan'], 'sos-manfaat': ['mulai'], 'pesan-food': ['pesan'], 'pesan-shop': ['pesan'], 'pesan-bike': ['pesan'], 'pesan-send': ['pesan'], 'pesan-car': ['pesan'], 'pesan-random': ['pesan'], 'pesan-tunai': ['pesan'],
  'info-nota': ['invoice', 'gratis-ongkir'], 'info-invoice': ['invoice', 'gratis-ongkir'], 'sos-invoice': ['invoice'],
  'edu-rating': ['rating'], 'edu-bantuan': ['bantuan'], 'sos-merchant': ['gabung'], 'sos-driver': ['gabung'],
  masuk: ['mulai'], beranda: ['beranda'], 'on-bid': ['status-absen'], penawaran: ['penawaran'],
  kerjakan: ['kerjakan-order'], 'proses-shop': ['kerjakan-order'], 'proses-send': ['kerjakan-order'], 'proses-bike': ['kerjakan-order'], 'proses-car': ['kerjakan-order'], 'proses-random': ['kerjakan-order'],
  'order-baru': ['order-baru'], riwayat: ['riwayat'], topup: ['saldo'], 'klaim-tf': ['saldo'], potongan: ['saldo'], klasemen: ['klasemen-hadiah'], izin: ['izin'], profil: ['profil'], masalah: ['masalah'],
  'merchant-daftar': ['mulai'], 'merchant-profil': ['saya'], 'merchant-cabang': ['cabang'], 'merchant-produk': ['produk'], 'merchant-order': ['order'], 'merchant-chat': ['order'], 'merchant-promo': ['promo'], 'merchant-laporan': ['banner', 'keuangan'],
  'admin-dashboard': ['dashboard', 'live'], 'admin-order-manual': ['order', 'cek-ongkir'], 'admin-tugaskan': ['order'], 'admin-ubah-batal': ['order', 'perubahan'],
  'admin-verifikasi-driver': ['verifikasi'], 'admin-data-driver': ['driver-data', 'absensi-driver', 'izin-driver'], 'admin-performa': ['pantau-driver', 'gacor', 'klasemen'],
  'admin-uang': ['dashboard', 'verifikasi-uang'], 'admin-tutup-hari': ['aturan-tutup-hari', 'laporan'], 'admin-merchant': ['collector', 'master-merchant'], 'admin-bantuan': ['pesan', 'pelanggan'], 'admin-pengaturan': ['master-tarif', 'master-aturan', 'master-sistem'],
  'hrd-interview': ['verifikasi'], 'hrd-staf-baru': ['pendaftaran-staf'], 'hrd-absensi': ['absensi-staf', 'absensi-driver'],
  'keuangan-gaji': ['absensi-gaji'], 'keuangan-transaksi': ['transaksi-rekening'], 'keuangan-saldo-aturan': ['saldo-driver', 'aturan-tutup-hari'], 'keuangan-pembukuan': ['akuntansi', 'laporan'], 'keuangan-pajak': ['akuntansi'],
};

/** Video yang dibuka dari panduan satu portal: Pelanggan, Driver, dan Merchant punya panduan sendiri, semua video staf ada di panduan Admin. */
export const guideGroups = (guideRole: string): readonly VideoGroup[] => (guideRole === 'customer' ? ['pelanggan'] : guideRole === 'driver' ? ['driver'] : guideRole === 'merchant' ? ['merchant'] : ['admin', 'hrd', 'keuangan']);
export const videosForChapter = (guideRole: string, chapterId: string): readonly TutorialVideo[] =>
  TUTORIAL_VIDEOS.filter((item) => guideGroups(guideRole).includes(item.group) && (VIDEO_CHAPTERS[item.id] ?? []).includes(chapterId));

/** Kelompok yang boleh ditonton tanpa masuk. */
export const PUBLIC_GROUPS: readonly VideoGroup[] = ['pelanggan'];

export const STAFF_ROLES_FOR_VIDEOS = ['OWNER', 'OPS_ADMIN', 'HRD', 'FINANCE_ADMIN'] as const;

/** Kelompok video yang boleh dilihat akun dengan peran-peran ini: staf Admin melihat semuanya, Driver dan Merchant hanya miliknya. */
export function visibleGroups(roleCodes: readonly string[]): readonly VideoGroup[] {
  if (roleCodes.some((role) => (STAFF_ROLES_FOR_VIDEOS as readonly string[]).includes(role))) return ['admin', 'hrd', 'keuangan', 'driver', 'merchant', 'pelanggan'];
  const groups: VideoGroup[] = [];
  if (roleCodes.includes('DRIVER')) groups.push('driver');
  if (roleCodes.includes('MERCHANT')) groups.push('merchant');
  return groups;
}

export const findVideo = (id: string): TutorialVideo | undefined => TUTORIAL_VIDEOS.find((item) => item.id === id);
export const storageKey = (id: string, mode: VideoMode): string => 'tutorial-video/' + id + '-' + mode + '.mp4';
/** Thumbnail 1:1 berisi judul (diambil dari sampul video), berkas kecil di public/icons supaya ikut tersimpan untuk mode offline. */
export const thumbUrl = (id: string): string => '/icons/tutorial/' + id + '.webp';
export const STORAGE_KEY_PATTERN = /^tutorial-video\/[a-z0-9-]{2,60}-(hp|desktop)\.mp4$/;

/** Mencocokkan nama berkas hasil render dengan video: "T01-merchant-daftar.mp4", "A02-admin-dashboard-desktop.mp4",
 * "M02-admin-dashboard-hp.mp4", "03b-proses-shop.mp4", atau "kerjakan.mp4". Awalan kode (huruf+angka, atau angka dengan huruf opsional) dan akhiran -desktop atau -hp dibuang;
 * tanpa akhiran berarti versi HP. */
export function matchUploadName(filename: string): { id: string; mode: VideoMode } | null {
  const base = filename.replace(/^.*[\\/]/, '').replace(/\.mp4$/i, '').toLowerCase().replace(/\s+/g, '-');
  const parsed = /^(?:(?:[a-z]\d{1,3}|\d{1,3}[a-z]?)[-_])?(.+?)(?:[-_](desktop|hp))?$/.exec(base);
  if (!parsed) return null;
  const id = parsed[1]!.replace(/_/g, '-');
  const mode: VideoMode = parsed[2] === 'desktop' ? 'desktop' : 'hp';
  const known = findVideo(id);
  if (!known || !known.modes.includes(mode)) return null;
  return { id, mode };
}
