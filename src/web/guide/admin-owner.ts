import type { Chapter } from './types.js';

/** Bab Owner dan Master Data. Teks disalin dari layar asli (src/web/views/owner-people.ts, rbac.ts, admin-monitoring.ts, admin-audit.ts, owner-api-keys.ts,
 * owner-ai-actions.ts, admin-master.ts, admin-settings.ts, admin-connections.ts, admin-order-parser-settings.ts, admin-import.ts, admin-catalog.ts, admin-banners.ts).
 * `permission` mengikuti izin menu di src/web/shell/admin.ts; HRD hanya melihat bab Tarif Dan Layanan serta Aturan Dan Program; Admin Operasional hanya bab Katalog. */
export const adminOwnerChapters: readonly Chapter[] = [
  {
    id: 'game-balap', title: 'Game Balap Motor', summary: 'Ranking bulanan, skor pemain, hadiah voucher, dan pengaturan game saat pelanggan menunggu driver.', routes: ['/game'], checked: '2026-12-27', permission: 'game.manage',
    features: ['Tab Ringkasan, Skor Pemain, Hadiah, Pengaturan', 'Pilih Bulan', 'Peringkat skor terbaik tiap pelanggan', 'Filter skor dicurigai', 'Diskualifikasi dan Pulihkan skor', 'Batalkan hadiah', 'Pengaturan hadiah, poin, dan biaya Garasi'],
    blocks: [
      { kind: 'list', title: 'Isi halaman', items: [
        'Ringkasan: jumlah pemain, total permainan, skor tertinggi, dan peringkat sepuluh besar bulan yang dipilih.',
        'Skor Pemain: semua skor yang masuk. Skor yang janggal hanya diberi tanda Dicurigai beserta alasannya; keputusan ada di Owner dan Admin OPS.',
        'Hadiah: tiga juara tiap bulan dan status voucher potongan ongkir (belum diklaim, sudah diklaim, sudah dipakai, hangus).',
        'Pengaturan: nominal hadiah juara 1 sampai 3, batas klaim, poin Garasi, dan biaya upgrade.',
      ] },
      { kind: 'steps', title: 'Mendiskualifikasi skor', items: [
        'Buka tab Skor Pemain, pilih bulan, lalu pilih Hanya Yang Dicurigai bila perlu.',
        'Ketuk Diskualifikasi pada skor yang tidak wajar dan tulis alasannya.',
        'Skor itu tidak dihitung lagi di ranking. Salah menilai? Ketuk Pulihkan.',
      ] },
      { kind: 'note', tone: 'info', title: 'Hadiah ditanggung perusahaan', text: 'Juara ditetapkan otomatis tiap tanggal 1 pukul 00.05 WIB. Voucher memotong ongkir pesanan berikutnya dan harus diklaim pelanggan dalam batas hari yang diatur.' },
    ],
    faq: [
      { q: 'Skor memakai apa sebagai dasar ranking?', a: 'Skor terbaik tiap pelanggan dalam satu bulan kalender.' },
      { q: 'Siapa yang boleh mengubah hadiah atau mendiskualifikasi?', a: 'Diskualifikasi oleh Owner, HRD, dan Admin OPS. Nominal hadiah dan pengaturan game hanya oleh Owner dan HRD; Admin OPS hanya melihat.' },
    ],
  },
  {
    id: 'voucher-ongkir', title: 'Voucher Potongan Ongkir', summary: 'Kartu voucher ber-QR dan kode promo potongan ongkir untuk pelanggan: buat batch, unduh JPG, pantau pemakaian.', routes: ['/voucher'], checked: '2026-12-20', permission: 'vouchers.manage',
    features: ['Buat Batch: Kode Pribadi atau Kode Promo Umum', 'Jumlah Kartu atau Daftar Penerima (Nama, WhatsApp)', 'Masa Berlaku 7/14/30/60/90 hari, tanggal tetap, atau isi sendiri', 'Pilih layanan: semua atau sebagian', 'Ajukan Ke Owner bila voucher Admin Keuangan hari itu melewati Rp500.000', 'Lihat Kode, Unduh JPG per kode, Unduh Semua JPG (ZIP), Salin Semua Link', 'Matikan dan Nyalakan batch'],
    blocks: [
      { kind: 'list', title: 'Dua jenis kode', items: [
        'Kode Pribadi: tiap kartu punya kode unik 6 karakter (contoh 7K4M9Q) dan hanya bisa dipakai satu orang sekali. Cocok untuk kartu cetak atau JPG yang dikirim ke WhatsApp penerima.',
        'Kode Promo Umum: satu kode pendek pilihan admin (contoh BARU5K) untuk banyak orang, dengan kuota total dan sekali per akun. Bisa dibatasi untuk pelanggan baru.',
      ] },
      { kind: 'steps', title: 'Membuat dan membagikan voucher', items: [
        'Ketuk Buat Batch, pilih jenis kode, isi nama batch dan nominal potongan.',
        'Untuk Kode Pribadi isi Jumlah Kartu, atau Daftar Penerima satu orang per baris. Bila WhatsApp penerima diisi, hanya nomor itu yang bisa menyimpan voucher.',
        'Pilih masa berlaku dan layanan, lalu ketuk Buat Batch.',
        'Ketuk Lihat Kode untuk mengunduh JPG tiap kode atau semua sekaligus (ZIP), lalu kirim ke penerima. QR dan link membuka app.caked.id/v/kode.',
      ] },
      { kind: 'note', tone: 'info', title: 'Cara kerja di sisi pelanggan', text: 'Pelanggan membuka link atau memindai QR, masuk atau daftar dengan WhatsApp, lalu menyimpan voucher. Potongan dipakai otomatis pada pesanan berikutnya sesuai layanan, sekali pakai, dan sisa nilai hangus. Pesanan ber-voucher tetap dihitung untuk progres Gratis Ongkir. Driver tidak dirugikan: potongannya masuk ke saldo driver saat order selesai dan tercatat sebagai beban promosi perusahaan.' },
    ],
    faq: [
      { q: 'Siapa yang bisa membuat voucher?', a: 'Owner dan Admin Keuangan. Admin Keuangan bisa mengaktifkan sendiri sampai total Rp500.000 per hari; selebihnya menunggu persetujuan Owner.' },
      { q: 'Apa yang terjadi bila batch dimatikan?', a: 'Kode yang belum disimpan tidak bisa disimpan lagi. Voucher yang sudah tersimpan di akun pelanggan tetap berlaku sampai masa berlakunya habis.' },
    ],
  },
  {
    id: 'data-pengguna', title: 'Data Pengguna Dan Akses Owner', summary: 'Akun semua peran, status akun, peran admin, dan persetujuan perubahan akses.', routes: ['/akses-owner'], checked: '2026-12-23', permission: 'owner.users.manage',
    features: ['Daftar Data Pengguna dengan Cari Nama dan saringan peran serta status', 'Ubah data pengguna dan Simpan Perubahan', 'Akun HP Cak Ed: Buat Akun, Ganti Kata Sandi, dan Nonaktifkan', 'Akses Owner: Status Akun beserta alasan', 'Peran Admin: Tambahkan dan Cabut Peran', 'Tambah Akun Admin OPS atau Admin Keuangan langsung', 'Usulan Assignment Role dan Usulan Perubahan Nama Role', 'Tinjau Persetujuan: Setujui & Jalankan dan Tolak dengan bukti'],
    blocks: [
      { kind: 'p', text: 'Menu Data Pengguna ada di grup Akun Dan Keamanan dan hanya terbuka untuk Owner. Di sini Owner melihat seluruh akun (Driver, Owner, Admin OPS, Admin Keuangan, Merchant, dan Pelanggan), mengubah datanya, mengatur status akun, dan mengelola peran staf.' },
      { kind: 'steps', title: 'Mencari dan mengubah data pengguna', items: [
        'Ketik di Cari Nama, lalu saring dengan peran (Driver, Owner, Admin OPS, Admin Keuangan, Merchant, Pelanggan) dan status Aktif atau Nonaktif.',
        'Ketuk sebuah akun untuk membuka datanya: Nama Lengkap, Nomor WhatsApp, Email, NIK (16 digit), Username, dan Area Driver. Untuk driver tampil juga data kendaraan.',
        'Ubah isian yang perlu lalu ketuk Simpan Perubahan. Perubahan tercatat di Log Audit.',
      ] },
      { kind: 'steps', title: 'Menyiapkan HP Cak Ed', items: [
        'Buka Data Pengguna, bagian Akun HP Cak Ed, lalu ketuk Buat Akun. Tentukan kata sandinya; username-nya selalu hpcaked.',
        'Di HP Cak Ed buka alamat admin, lalu masuk dengan username hpcaked dan kata sandi itu. Akun ini hanya berisi Top-up dan Laporan Shift.',
        'Sejak akun aktif, laporan shift diisi di HP Cak Ed dan Absen Pulang admin menunggu laporan itu.',
        'HP hilang atau rusak? Ketuk Nonaktifkan: HP langsung keluar dan laporan shift kembali diisi di akun pribadi. Ganti Kata Sandi juga membuat HP keluar.',
      ] },
      { kind: 'steps', title: 'Mengatur status akun dan peran admin', items: [
        'Di bagian Akses Owner, pilih akun lalu ubah Status Akun. Alasan wajib diisi supaya ada catatan siapa menonaktifkan siapa dan mengapa.',
        'Peran Admin: ketuk Tambahkan Peran untuk memberi akun peran staf, atau Cabut Peran untuk mencabutnya.',
        'Tambah Akun Admin OPS atau Admin Keuangan langsung dari halaman ini bila staf baru belum punya akun.',
      ] },
      { kind: 'steps', title: 'Menyetujui usulan akses', items: [
        'Usulan Assignment Role (Berikan atau Cabut) dan Usulan Perubahan Nama Role tidak langsung berlaku. Semuanya menunggu persetujuan.',
        'Di Tinjau Persetujuan, masukkan Action Request ID dari usulan, baca rinciannya, lalu pilih Setujui & Jalankan atau Tolak.',
        'Keputusan membutuhkan bukti berupa UUID bukti. Isi bukti lalu kirim; tanpa bukti keputusan tidak diterima.',
      ] },
      { kind: 'note', tone: 'warn', title: 'Verifikasi Tambahan', text: 'Perubahan akses termasuk tindakan sensitif dan meminta PIN 6 digit saat dikirim. Masukkan PIN dan perubahan tadi langsung dikirim. PIN cukup sekali untuk 12 jam.' },
    ],
    faq: [
      { q: 'Kenapa alasan wajib diisi saat mengubah status akun?', a: 'Supaya riwayat akun menjelaskan siapa menonaktifkan atau mengaktifkan akun dan mengapa. Alasan tercatat juga di Log Audit.' },
      { q: 'Apakah usulan perubahan peran langsung berlaku setelah dikirim?', a: 'Tidak. Usulan menunggu Tinjau Persetujuan. Perubahan baru berjalan setelah Owner memilih Setujui & Jalankan dengan bukti.' },
      { q: 'Staf baru belum punya akun, bagaimana membuatnya?', a: 'Gunakan Tambah Akun Admin OPS atau Admin Keuangan di halaman Akses Owner, lalu atur perannya di Peran Admin.' },
      { q: 'Apakah Admin OPS bisa membuka halaman ini?', a: 'Tidak. Data Pengguna hanya muncul untuk akun dengan izin pengelolaan pengguna Owner.' },
    ],
  },
  {
    id: 'monitoring', title: 'Monitoring Sistem', summary: 'Kesehatan server, database, cadangan, Cloudflare, WhatsApp, dan tanggal berakhir langganan.', routes: ['/monitoring'], checked: '2026-11-16', permission: 'owner.users.manage',
    features: ['Server, database, disk, dan beban', 'Grafik request dan error', 'Antrean WhatsApp', 'Tutup Buku Harian', 'Riwayat Cadangan R2 dan arsip WAL', 'Cloudflare: zona dan DNS', 'Fonnte dan pemakaian KelontongAI', 'SSL dan Docker', 'Langganan dengan tanggal berakhir dan pengingat WhatsApp', 'Muat ulang otomatis tiap 15 detik'],
    blocks: [
      { kind: 'p', text: 'Monitoring Sistem menampilkan kondisi layanan Cak Ed dalam satu halaman dan diperbarui sendiri tiap 15 detik. Buka bila ada keluhan aplikasi lambat, pesan WhatsApp tidak sampai, atau sebelum perpanjangan langganan.' },
      { kind: 'list', title: 'Isi halaman', items: [
        'Server dan Database: status, versi, waktu respons, ukuran data, ruang disk, dan beban server.',
        'Grafik request dan error: lonjakan error terlihat di sini lebih awal daripada keluhan pengguna.',
        'Antrean WhatsApp: pesan yang menunggu dikirim dan yang gagal.',
        'Tutup Buku Harian: apakah penutupan harian terakhir sudah berjalan.',
        'Riwayat Cadangan R2 dan status arsip WAL: bukti cadangan database terenkripsi tersimpan.',
        'Cloudflare: zona dan catatan DNS. Fonnte: status perangkat WhatsApp. Pemakaian KelontongAI. SSL dan Docker.',
        'Langganan: layanan berlangganan beserta tanggal berakhir. Pengingat WhatsApp dikirim H-7, H-3, H-1, dan hari H.',
      ] },
      { kind: 'note', tone: 'info', title: 'Halaman ini hanya membaca', text: 'Monitoring tidak mengubah apa pun. Perbaikan dilakukan di layanan yang bersangkutan, misalnya menyambungkan ulang perangkat di dasbor Fonnte.' },
    ],
    faq: [
      { q: 'Status Fonnte bukan Terhubung, apa dampaknya?', a: 'Pesan WhatsApp dan kode OTP tidak sampai ke penerima. Sambungkan ulang perangkat di dasbor Fonnte lalu cek lagi di sini.' },
      { q: 'Bagaimana tahu cadangan database aman?', a: 'Lihat Riwayat Cadangan R2 dan status arsip WAL. Cadangan terbaru harus berstatus berhasil dan tanggalnya baru.' },
      { q: 'Kapan pengingat langganan dikirim?', a: 'Lewat WhatsApp pada H-7, H-3, H-1, dan hari berakhirnya, berdasarkan tanggal berakhir yang tercatat di bagian Langganan.' },
    ],
  },
  {
    id: 'pantau-rilis', title: 'Pantau Rilis', summary: 'Memantau tes, pemasangan Staging, dan aplikasi asli, lalu memutuskan Deploy Production.', routes: ['/pantau-rilis', '/uji-staging'], checked: '2026-12-22', permission: 'owner.users.manage',
    features: ['Kartu proses yang sedang berjalan dengan waktu berjalan dan sisa waktu', 'Menunggu Keputusan: Deploy Production dan Coba Ulang', 'Posisi Antre Dites, Staging, dan Produksi', 'Antrean perubahan, kejadian terbaru, dan arti istilah', 'Uji Staging: empat aplikasi staging dalam satu layar, layar penuh, daftar cek, dan keputusan', 'Terbarui langsung tanpa memuat ulang'],
    blocks: [
      { kind: 'p', text: 'Pantau Rilis menjawab satu pertanyaan: perubahan aplikasi sedang sampai di mana. Halaman terbarui sendiri, jadi cukup dibiarkan terbuka.' },
      { kind: 'list', title: 'Isi halaman', items: [
        'Kartu ungu di atas: proses yang sedang berjalan, sudah berapa lama, dan perkiraan sisanya.',
        'Menunggu Keputusan: tombol Deploy Production muncul hanya bila Staging sudah memakai versi terbaru dan aplikasi asli masih tertinggal. Tombol Coba Ulang muncul bila pemasangan Staging gagal.',
        'Posisi Aplikasi: Antre Dites, Staging (uji coba), dan Produksi (aplikasi asli) beserta versinya.',
        'Lihat rincian: antrean perubahan, kejadian terbaru, dan arti istilah.',
        'Uji Staging: aplikasi Pelanggan, Merchant, Driver, dan Admin staging tampil berdampingan dan sudah login sebagai akun uji. Tiap kotak bisa dibuat layar penuh. Daftar Cek di kanan diambil dari deskripsi tiap perubahan; tandai ✓ atau ✗, lalu putuskan di bagian bawah.',
      ] },
      { kind: 'note', tone: 'info', title: 'Deploy Production meminta verifikasi', text: 'Menekan Deploy Production atau Coba Ulang meminta konfirmasi dan PIN Verifikasi Tambahan (bila belum dimasukkan dalam 12 jam terakhir), lalu tercatat di Log Audit. Semua perubahan yang sudah ada di Staging ikut terpasang bersamaan.' },
    ],
    faq: [
      { q: 'Halaman bertuliskan Pantau Rilis Belum Aktif, kenapa?', a: 'Token GitHub belum dipasang di server. Langkahnya ada di docs/PANTAU_RILIS.md.' },
      { q: 'Tombol Deploy Production tidak muncul, kenapa?', a: 'Staging belum memakai versi terbaru, pemasangan sedang berjalan, atau aplikasi asli sudah sama dengan Staging. Alasannya tertulis di bagian Posisi Aplikasi.' },
    ],
  },
  {
    id: 'log-audit', title: 'Log Audit', summary: 'Riwayat siapa mengubah apa dan kapan, lengkap dengan data sebelum dan sesudah.', routes: ['/log-audit'], checked: '2026-11-16', permission: 'owner.users.manage',
    features: ['Saringan Pengguna atau Sistem', 'Saringan Tindakan, Jenis Data, Nama Pengguna, ID atau kode permintaan, dan tanggal', 'Detail dengan Sebelum dan Sesudah', 'Data rahasia disamarkan', 'Membuka detail ikut tercatat'],
    blocks: [
      { kind: 'steps', title: 'Menelusuri sebuah perubahan', items: [
        'Pilih pelaku: Pengguna atau Sistem (proses otomatis seperti tutup hari).',
        'Persempit dengan Tindakan, Jenis Data, Nama Pengguna, ID atau kode permintaan, dan rentang tanggal.',
        'Ketuk baris untuk membuka Detail. Bagian Sebelum dan Sesudah menunjukkan isi data sebelum dan sesudah perubahan.',
      ] },
      { kind: 'note', tone: 'info', title: 'Data rahasia', text: 'Kata sandi, token, dan kunci disamarkan di Detail. Membuka sebuah detail juga dicatat di log, jadi akses ke log ikut terawasi.' },
    ],
    faq: [
      { q: 'Bagaimana mencari siapa yang mengubah ongkir suatu wilayah?', a: 'Saring Jenis Data ke tarif dan pilih tanggalnya. Buka Detail untuk melihat nilai Sebelum dan Sesudah beserta nama pengguna.' },
      { q: 'Apa beda baris Pengguna dan Sistem?', a: 'Pengguna adalah tindakan oleh akun yang login. Sistem adalah proses otomatis, misalnya penutupan harian, tagihan mingguan, atau penarikan cuaca.' },
      { q: 'Apakah log bisa dihapus atau diubah?', a: 'Tidak ada tombol hapus atau ubah di halaman ini. Log hanya dibaca, dan membuka detailnya pun tercatat.' },
    ],
  },
  {
    id: 'saran-alamat', title: 'Saran Alamat', summary: 'Memantau pemakaian kuota Google Places per kunci dan cadangan Photon.', routes: ['/saran-alamat'], checked: '2026-12-08', permission: 'owner.users.manage',
    features: ['Progres pengambilan titik per kunci bulan ini', 'Kunci aktif minggu ini dan jadwal pergantian', 'Status kunci: Aktif, Cadangan, Kuota Habis, Ditolak Google', 'Pemakaian Photon sebagai cadangan'],
    blocks: [
      { kind: 'steps', title: 'Membaca pemakaian', items: [
        'Buka Saran Alamat di menu Pengaturan.',
        'Lihat batang progres tiap kunci: angka di kanan adalah pengambilan titik bulan ini dari batas bulanannya.',
        'Kunci yang berlabel Aktif Minggu Ini dipakai lebih dulu; kunci berganti otomatis tiap Senin 00.00 WIB.',
      ] },
      { kind: 'note', tone: 'warn', title: 'Bila kuota habis', text: 'Kunci yang kuotanya habis atau ditolak Google dilewati. Bila semua kunci habis, saran alamat memakai Photon sampai bulan berganti.' },
    ],
    faq: [
      { q: 'Mengapa angka pemakaian kunci tidak naik?', a: 'Angka naik hanya saat pelanggan atau driver memilih satu tempat dari saran. Mengetik tanpa memilih belum dihitung sebagai pengambilan titik.' },
      { q: 'Apakah saya bisa melihat kunci lengkapnya di sini?', a: 'Tidak. Layar hanya menampilkan empat karakter terakhir demi keamanan.' },
    ],
  },
  {
    id: 'akses-api', title: 'Akses API Hermes', summary: 'Membuat, menyalin, dan mencabut kunci akses API untuk laporan harian.', routes: ['/akses-api'], checked: '2026-11-16', permission: 'owner.users.manage',
    features: ['Buat Key dengan Nama Key, Masa Berlaku, dan Kuota Per Hari', 'Key tampil sekali dan Salin Key', 'Cabut key', 'Akses hanya baca untuk laporan harian'],
    blocks: [
      { kind: 'steps', title: 'Membuat kunci baru', items: [
        'Ketuk Buat Key.',
        'Isi Nama Key (penanda pemakainya), Masa Berlaku (bawaan 90 hari), dan Kuota Per Hari.',
        'Simpan. Key tampil satu kali saja: ketuk Salin Key lalu simpan di tempat aman. Setelah ditutup, key tidak dapat ditampilkan lagi.',
      ] },
      { kind: 'steps', title: 'Mencabut kunci', items: [
        'Pada daftar key, ketuk Cabut di baris key yang tidak dipakai atau bocor.',
        'Key yang dicabut langsung berhenti bekerja. Buat key baru bila masih dibutuhkan.',
      ] },
      { kind: 'note', tone: 'warn', title: 'Hanya baca', text: 'Key ini hanya dapat membaca laporan harian. Key tidak bisa mengubah data apa pun.' },
    ],
    faq: [
      { q: 'Key hilang sebelum saya salin, bagaimana?', a: 'Key tidak dapat ditampilkan lagi. Cabut key tersebut lalu buat yang baru.' },
      { q: 'Apa yang terjadi bila masa berlaku habis atau kuota harian terlampaui?', a: 'Permintaan memakai key itu ditolak sampai masa berlaku diperbarui dengan key baru atau kuota hari berikutnya.' },
    ],
  },
  {
    id: 'aksi-ai', title: 'Antrean Aksi AI', summary: 'Menyetujui atau menolak aksi AI berisiko tinggi sebelum dijalankan.', routes: ['/aksi-ai'], checked: '2026-11-16', permission: 'owner.ai_actions.approve',
    features: ['Tab Menunggu Keputusan, Disetujui, dan Ditolak', 'Catatan Keputusan wajib minimal 3 karakter', 'Setujui dan Tolak'],
    blocks: [
      { kind: 'p', text: 'Aksi AI yang berisiko tinggi berhenti di antrean ini sampai Owner memutuskan. Selama belum disetujui, aksi itu tidak dijalankan.' },
      { kind: 'steps', title: 'Memutuskan sebuah aksi', items: [
        'Buka tab Menunggu Keputusan dan ketuk aksi yang ingin ditinjau. Baca rincian aksinya dengan teliti.',
        'Tulis Catatan Keputusan (minimal 3 karakter) sebagai alasan.',
        'Ketuk Setujui untuk menjalankan atau Tolak untuk membatalkan. Aksi pindah ke tab Disetujui atau Ditolak.',
      ] },
    ],
    faq: [
      { q: 'Apa yang terjadi bila antrean dibiarkan?', a: 'Aksi berisiko tinggi tetap menunggu dan tidak berjalan sampai ada keputusan. Tidak ada aksi yang jalan sendiri.' },
      { q: 'Kenapa tombol Setujui atau Tolak tidak bisa ditekan?', a: 'Catatan Keputusan belum diisi atau kurang dari 3 karakter. Lengkapi catatannya lebih dulu.' },
    ],
  },
  {
    id: 'master-tarif', title: 'Master Data: Tarif Dan Layanan', summary: 'Ongkir per wilayah, layanan dan komisi, biaya tambahan, satuan, jam operasional, area, dan biaya merchant.', routes: ['/master', '/master/ongkir'], checked: '2026-12-27', permission: 'settings.tariff.read',
    features: ['Ongkir Per Wilayah: tambah, ubah, nonaktifkan, tipe LAMKOT atau NO LAMKOT', 'Layanan Dan Komisi: Pengali Tarif, Ongkir Minimum, Tambahan SEJALAN, Komisi Driver (%)', 'Biaya Tambahan', 'Satuan Dan Tarif Jumlah', 'Biaya Jumlah Item dan validasi barang Ed Send', 'Jam Dan Geofence', 'Area', 'Biaya Merchant'],
    blocks: [
      { kind: 'p', text: 'Master Data adalah pusat data dasar Cak Ed. Di layar lebar tiap bagian punya menu di sidebar; di HP buka Menu lalu Master Data dan pilih bagiannya. HRD dan Admin Keuangan dapat melihat data ini, tetapi mengubah tarif, layanan, dan komisi hanya oleh Owner ("Anda Dapat Melihat Data Ini. Perubahan Tarif, Layanan, Dan Komisi Hanya Oleh Owner").' },
      { kind: 'steps', title: 'Ongkir Per Wilayah', items: [
        'Buka Ongkir Per Wilayah. Cari wilayah lewat Cari Region atau lihat Status Tarif Aktif dan Nonaktif.',
        'Ketuk Tambah Tarif Ongkir, isi Nama Region Tujuan (huruf besar kecil dan tanda baca tidak membedakan region), pilih Tipe Tarif, dan isi Ongkir Dasar (Rp).',
        'Untuk mengubah, ketuk Ubah pada baris wilayah lalu Simpan. Nonaktifkan menghentikan wilayah itu dari pilihan order; Aktifkan mengembalikannya.',
        'Tanpa tarif aktif, driver tidak bisa membuat order ke wilayah itu.',
      ] },
      { kind: 'list', title: 'Layanan Dan Komisi', items: [
        'Layanan dibuat oleh sistem saat pertama kali dijalankan. Yang dapat diubah: Pengali Tarif (ongkir = tarif dasar x pengali, 1 berarti tanpa perubahan), Ongkir Minimum (Rp), Tambahan Rute SEJALAN (Rp, khusus tarif NO LAMKOT rute SEJALAN), dan Komisi Driver (%).',
        'Perubahan berlaku untuk order baru dan dicatat sebagai versi baru. Order lama tidak berubah.',
      ] },
      { kind: 'list', title: 'Biaya Tambahan, Satuan, Dan Jumlah Item', items: [
        'Biaya Tambahan: biaya berbentuk Nominal Tetap atau Persentase Dari Ongkir, dengan Minimum dan syarat Berlaku Jika Ongkir Minimal.',
        'Satuan Dan Tarif Jumlah: tiap satuan (Porsi, Pcs, Box, Karton) punya tingkatan Qty. Biaya tambahan = rasio x ongkir, dibulatkan ke atas kelipatan Rp1.000. Tingkatan Semua Satuan dipakai bila satuan tidak punya tingkatan sendiri.',
        'Biaya Jumlah Item (Ed Shop): mulai item ke-N tiap item dikenai charge tetap. Contoh mulai item ke-6 Rp1.000: 8 item = Rp3.000.',
        'Validasi Barang Ed Send: driver mengisi panjang, lebar, tinggi, dan berat. Charge diambil dari tingkatan dimensi atau berat, yang terbesar berlaku. Nilai di atas batas tertinggi ditolak. Bila salah satu sisi (panjang, lebar, atau tinggi) mencapai angka "dari" terendah tingkatan Panjang Sisi (misalnya 121 cm), charge dari tingkatan Panjang Sisi (dalam cm, menurut sisi terpanjang) ikut dibandingkan dengan charge dimensi dan berat, dan yang terbesar berlaku.',
      ] },
      { kind: 'list', title: 'Jam, Geofence, Area, Dan Biaya Merchant', items: [
        'Jam Dan Geofence: atur Jam Buka, Jam Tutup, Malam Mulai, dan Malam Selesai (dipakai sebagai saran charge malam), lalu Simpan Jam Operasional. Geofence Absensi: Nama Titik Pusat, Lintang, Bujur, Radius (Meter), dan Penegakan (Wajib Di Dalam Radius Untuk Absensi atau Hanya Tampilkan Jarak). Simpan Geofence.',
        'Area: Area Operasional berisi Kode Area (huruf besar, angka, - atau _, 2 sampai 12 karakter) dan Nama Area. Gunakan Tambah Area atau Ubah.',
        'Biaya Merchant: Biaya Admin Per Transaksi (Rp) dipotong dari pendapatan merchant, tidak ditambahkan ke tagihan customer. Berlaku untuk order baru dan riwayat perubahan tersimpan di Riwayat Perubahan.',
      ] },
      { kind: 'note', tone: 'warn', title: 'Perubahan tarif memengaruhi order baru', text: 'Tarif, komisi, dan biaya yang diubah berlaku untuk order berikutnya. Order yang sudah dibuat tidak berubah. Pastikan angka benar sebelum Simpan.' },
    ],
    faq: [
      { q: 'Kenapa driver tidak bisa membuat order ke sebuah desa?', a: 'Wilayah itu belum punya tarif aktif. Tambahkan atau aktifkan di Ongkir Per Wilayah.' },
      { q: 'Apakah mengubah komisi driver mengubah order yang berjalan?', a: 'Tidak. Perubahan dicatat sebagai versi baru dan hanya berlaku untuk order baru.' },
      { q: 'Apa beda tipe LAMKOT dan NO LAMKOT?', a: 'LAMKOT adalah tarif dalam kota dan NO LAMKOT tarif luar kota. Keduanya memakai aturan hitung rute yang berbeda saat order memiliki lebih dari satu tempat.' },
      { q: 'Kenapa menu tarif tidak ada di akun Admin OPS?', a: 'Pengaturan umum tidak dibuka untuk Admin OPS. HRD dan Admin Keuangan hanya melihat, dan mengubah tarif, layanan, serta komisi hanya Owner.' },
    ],
  },
  {
    id: 'master-aturan', title: 'Master Data: Aturan Dan Program', summary: 'Saldo minimal ON BID, dispatch ke driver, pengaturan rating, dan program loyalty pelanggan.', routes: ['/pengaturan', '/pelanggan/loyalty'], checked: '2026-12-27', permission: 'settings.tariff.read',
    features: ['Saldo Minimal ON BID', 'Dispatch Order Ke Driver (waktu tawar dan jumlah driver)', 'Pengaturan Rating (porsi, target, periode)', 'Loyalty Pelanggan (Gratis Ongkir)', 'Perubahan hanya oleh Owner'],
    blocks: [
      { kind: 'list', title: 'Saldo Minimal ON BID', items: [
        'Batas saldo terendah agar driver boleh ON BID. Driver yang sedang ON BID otomatis BREAK bila saldo turun di bawah batas ini.',
        'Ubah nominal lalu simpan; berlaku untuk seluruh driver.',
      ] },
      { kind: 'list', title: 'Dispatch Order Ke Driver', items: [
        'Saat Aktif, order dari pelanggan dan order manual admin ditawarkan otomatis ke driver Antrean Stay satu per satu, mulai dari yang paling lama menunggu. Bila tidak ada yang mengambil, Admin OPS mendapat popup untuk menugaskan.',
        'Saat Tidak Aktif, order menunggu ditugaskan admin seperti biasa. Order yang dibuat driver sendiri tidak terpengaruh. Ketuk Matikan Dispatch atau Aktifkan Dispatch untuk mengganti.',
        'Atur waktu tawar per driver (detik, bawaan 30) dan jumlah driver yang ditawari (bawaan 3), lalu Simpan Waktu Dan Jumlah Driver.',
        'Driver yang menolak atau mengabaikan penawaran sebanyak batas harian turun ke urutan paling bawah Antrean Stay.',
      ] },
      { kind: 'list', title: 'Pengaturan Rating', items: [
        'Rating Driver (3 Faktor) adalah Skor Gabungan 0 sampai 5 yang dilihat driver dan Admin: Penilaian Pelanggan, Performa (ON BID 40%, order selesai 35%, hari reward 25%), dan Profesionalitas (jaket 50%, absensi lengkap 25%, order tidak dibatalkan 25%).',
        'Atur porsi tiap faktor, Target Hari ON BID, Target Order Selesai, dan Periode Penilaian. Total Porsi harus 100%, bila tidak pengaturan ditolak.',
        'Target berlaku untuk satu periode penuh. Driver yang baru mulai ditarget sesuai jumlah hari yang sudah berjalan, dan skornya tampil setelah 50 order selesai dan tujuh hari berjalan.',
        'Simpan Pengaturan Rating menyimpan semuanya. Skor Mutu untuk dispatch dan urutan Pilih Driver dihitung terpisah dan tidak diatur di sini.',
      ] },
      { kind: 'list', title: 'Loyalty Pelanggan (Gratis Ongkir)', items: [
        'Pelanggan yang menyelesaikan order sesuai target mendapat reward gratis ongkir. Reward diklaim lewat link invoice dan dipakai otomatis di order berikutnya.',
        'Isian: Nama Program, Minimal Order Selesai, Rentang Hari, Persen Reward Dari Total Ongkir, Pembulatan Ke Atas (Rp), Masa Berlaku Reward (Hari, kosong bila tidak kedaluwarsa), dan Status.',
        'Simpan Program Loyalty menyimpan perubahan.',
      ] },
      { kind: 'note', tone: 'info', title: 'Hanya Owner yang menyimpan', text: 'HRD dan Admin Keuangan dapat melihat halaman ini. Tombol simpan hanya tersedia untuk Owner ("Perubahan Pengaturan Hanya Oleh Owner").' },
    ],
    faq: [
      { q: 'Driver sering tidak sempat menjawab penawaran, apa yang diatur?', a: 'Naikkan waktu tawar per driver di Dispatch Order Ke Driver. Bila terlalu panjang order menunggu lama, jadi ubah bertahap.' },
      { q: 'Apakah mengubah porsi rating mengubah rating bintang yang dilihat pelanggan?', a: 'Tidak. Porsi hanya memengaruhi Skor Gabungan yang dilihat driver dan Admin. Pelanggan melihat rating dari penilaian pelanggan saja.' },
      { q: 'Kapan reward loyalty dipakai?', a: 'Otomatis di order pelanggan berikutnya setelah reward diklaim lewat link invoice, selama masih dalam masa berlaku.' },
    ],
  },
  {
    id: 'master-sistem', title: 'Master Data: Sistem Dan Tampilan', summary: 'Branding invoice, logo aplikasi, sound, situs company profile, WhatsApp, parser order, dan status sistem.', routes: [], checked: '2026-12-27', permission: 'settings.system.read',
    features: ['Branding invoice dan QRIS top-up driver', 'Logo Aplikasi per peran', 'Sound Notifikasi', 'Situs Company Profile', 'WhatsApp: Fonnte dan Meta, Tes Koneksi, Hapus Pengaturan Tersimpan', 'Login WhatsApp Terbalik', 'Kode OTP WhatsApp dan Notifikasi Pelanggan', 'Parser Order dan log evaluasi', 'Sistem'],
    blocks: [
      { kind: 'list', title: 'Branding', items: [
        'Nama Usaha Di Invoice, tagline, Alamat Perusahaan, Telepon/WhatsApp Perusahaan, Catatan Kaki Invoice, dan daftar rekening (bank, nomor, nama pemilik).',
        'Unggah QRIS top-up driver dengan Pilih Gambar. Gambar baru langsung dipakai di halaman top-up driver.',
      ] },
      { kind: 'list', title: 'Logo Aplikasi, Sound, Dan Situs', items: [
        'Logo Aplikasi: ganti logo untuk peran Admin, Driver, dan Merchant lewat Pilih Gambar. Pakai PNG persegi.',
        'Sound Notifikasi: pilih nada atau dibacakan untuk tiap kejadian dan tiap peran, dengan tahap progress.',
        'Situs Company Profile: hero banner, teks, dan tombol untuk situs perusahaan.',
      ] },
      { kind: 'steps', title: 'Menyambungkan WhatsApp', items: [
        'Buka WhatsApp. Pilih penyedia: Fonnte atau WhatsApp Resmi (Meta).',
        'Fonnte: tempel Token Perangkat dari dasbor Fonnte lalu Simpan. Token diperiksa ke Fonnte dulu, disimpan terenkripsi, dan tidak pernah ditampilkan lagi.',
        'Meta: isi Access Token (System User, permanen) dan Phone Number ID, lalu Simpan.',
        'Isi Nomor WhatsApp Tujuan Tes lalu Tes Koneksi Sekarang untuk mengirim satu pesan tes. Kosongkan untuk hanya memeriksa koneksi.',
        'Hapus Pengaturan Tersimpan mengembalikan ke token di file konfigurasi server bila ada; bila tidak ada, notifikasi berhenti terkirim.',
      ] },
      { kind: 'steps', title: 'Menyalakan Login WhatsApp Terbalik', items: [
        'Di tab Koneksi, kartu Login WhatsApp Terbalik: tempel token perangkat penerima (sebaiknya nomor khusus) lalu ketuk Hubungkan Nomor.',
        'Salin Alamat Webhook dan tempel di dasbor Fonnte pada perangkat itu. Alamat ini rahasia.',
        'Kirim satu pesan bebas ke nomor penerima, lalu ketuk Periksa Lagi sampai Pesan Masuk Terakhir terisi.',
        'Lengkapi akun admin dan driver yang disebut belum punya kata sandi maupun email, lalu ketuk Nyalakan.',
      ] },
      { kind: 'note', tone: 'info', title: 'Apa yang berubah saat menyala', text: 'Pelanggan dan merchant mengirim kode dari WhatsApp mereka, jadi tidak ada kode yang dikirim dari nomor Cak Ed. Admin dan driver masuk dengan Google atau kata sandi. Bila nomor penerima terputus, tombolnya hilang sendiri dari halaman login. Bila alamat webhook bocor, ketuk Ganti Kunci Webhook.' },
      { kind: 'list', title: 'Saklar WhatsApp', items: [
        'Notifikasi Pelanggan: Matikan atau Nyalakan pesan otomatis berisi link invoice. Saat mati, notifikasi admin dan driver serta kode OTP tidak terpengaruh.',
        'Kode OTP WhatsApp: saat menyala, pelanggan marketplace memverifikasi nomor dengan kode saat daftar, dan admin, driver aktif, serta merchant terdaftar bisa masuk dengan kode. Saat mati, kode berhenti dikirim dan diperiksa. Tidak dipakai selama Login WhatsApp Terbalik menyala.',
      ] },
      { kind: 'note', tone: 'warn', title: 'Fonnte memakai WhatsApp tidak resmi', text: 'Gunakan nomor khusus (bukan nomor pribadi Owner), jangan kirim massal, dan siapkan cadangan bila nomor dibatasi.' },
      { kind: 'list', title: 'Parser Order Dan Sistem', items: [
        'Parser Order: pilih mode Legacy atau Eksperimen, isi API base KelontongAI dan key (tampil disamarkan), dan lihat log evaluasi.',
        'Sistem: status database dan versi, waktu respons, ukuran data, serta migrasi yang sudah berjalan.',
      ] },
    ],
    faq: [
      { q: 'Pelanggan tidak menerima kode OTP, apa yang dicek?', a: 'Buka WhatsApp di Master Data dan lihat status Fonnte. Bila bukan Terhubung, sambungkan ulang perangkat di dasbor Fonnte, lalu cek bahwa Kode OTP WhatsApp menyala. Bila Login WhatsApp Terbalik menyala, pelanggan tidak menerima kode: mereka yang mengirim pesan.' },
      { q: 'Aman menyimpan token di sini?', a: 'Token diperiksa dulu, disimpan terenkripsi, dan tidak pernah ditampilkan lagi. Untuk mengganti, tempel token baru.' },
      { q: 'Logo aplikasi tidak berubah, kenapa?', a: 'Pastikan gambar PNG persegi dan sudah tersimpan. Muat ulang halaman aplikasi di perangkat yang bersangkutan.' },
      { q: 'Apakah mematikan Notifikasi Pelanggan memengaruhi driver?', a: 'Tidak. Hanya pesan otomatis ke pelanggan yang berhenti. Tombol Kirim Invoice manual oleh driver tetap ada.' },
    ],
  },
  {
    id: 'master-impor', title: 'Master Data: Impor Massal', summary: 'Mengisi atau memperbarui banyak data sekaligus lewat file CSV dengan pratinjau.', routes: ['/master/impor'], checked: '2026-11-16', permission: 'masterdata.manage',
    features: ['Unduh Template', 'Unggah CSV maksimal 2 MB', 'Pratinjau', 'Terapkan', 'Tercatat di Log Audit'],
    blocks: [
      { kind: 'steps', title: 'Mengimpor data', items: [
        'Buka Impor Massal dan pilih jenis data yang tersedia. Ketuk Unduh Template untuk mendapat format kolom yang benar.',
        'Isi template lalu unggah file CSV (maksimal 2 MB).',
        'Periksa Pratinjau: tiap baris berstatus Baru, Ubah, Sama, Error, atau Dilewati. Bila ada baris bermasalah, perbaiki file lalu unggah lagi; tidak ada data yang disimpan sebelum semua baris benar.',
        'Ketuk Terapkan bila sudah sesuai. Impor tercatat di Log Audit.',
      ] },
    ],
    faq: [
      { q: 'File saya ditolak, kenapa?', a: 'Kemungkinan ukurannya lebih dari 2 MB atau kolomnya tidak sesuai template. Unduh template terbaru lalu isi ulang.' },
      { q: 'Apakah pratinjau sudah mengubah data?', a: 'Belum. Data baru berubah setelah Anda mengetuk Terapkan.' },
    ],
  },
  {
    id: 'master-merchant', title: 'Master Data: Katalog Dan Banner', summary: 'Outlet, produk, cabang merchant, kategori, serta opsi dan pengajuan banner.', routes: ['/master/katalog', '/master/banner'], checked: '2026-12-27', permission: 'catalog.manage',
    features: ['Outlet Dan Toko', 'Produk dan harga', 'Cabang Merchant: region dan jenis tarif', 'Pendaftaran Merchant dan Kategori Merchant', 'Opsi Penempatan banner (hanya Owner)', 'Pengajuan Merchant: Setujui dan Tolak banner'],
    blocks: [
      { kind: 'list', title: 'Outlet Dan Produk', items: [
        'Outlet Dan Toko: outlet langganan dipakai driver untuk mengisi alamat jemput dengan cepat. Isi Nama Outlet, Jenis Usaha, Alamat, Region Ongkir (ketik huruf pertama lalu pilih dari daftar), koordinat atau Link Google Maps, dan Status.',
        'Produk: katalog yang dipilih driver saat membuat order; harga dihitung server. Isi Nama Produk, Jenis, Kategori, Satuan, Harga (Rp), Deskripsi, dan Urutan Tampil. Perubahan harga tidak mengubah order yang sudah dibuat.',
      ] },
      { kind: 'steps', title: 'Mengatur region cabang merchant', items: [
        'Buka Cabang Merchant. Cabang tanpa region muncul di filter Perlu Region.',
        'Ketuk Atur Region pada cabang, pilih Region Ongkir dari daftar dan Jenis Tarif (LAMKOT atau NO LAMKOT), lalu simpan.',
        'Region dipakai sebagai asal saat menghitung ongkir order marketplace dari cabang ini. Merchant tidak bisa mengubahnya sendiri.',
      ] },
      { kind: 'list', title: 'Pendaftaran Dan Kategori Merchant', items: [
        'Pendaftaran Merchant dan Kategori Merchant mengatur data merchant baru dan pengelompokannya di marketplace.',
      ] },
      { kind: 'steps', title: 'Banner merchant', items: [
        'Opsi Penempatan (hanya Owner): tambah pilihan tempat dan durasi banner (Nama Penempatan, Deskripsi, Harga, Durasi Tayang dalam hari, Status).',
        'Pengajuan Merchant: tinjau Gambar Banner dan Bukti Transfer dari merchant yang menunggu verifikasi.',
        'Setujui setelah bukti transfer dicek, banner langsung tayang di marketplace. Tolak dengan Alasan Penolakan (minimal 3 karakter); merchant diminta mengunggah ulang bukti transfer.',
      ] },
    ],
    faq: [
      { q: 'Merchant baru belum muncul di marketplace tarifnya, kenapa?', a: 'Cabangnya belum punya region ongkir. Buka Cabang Merchant, saring Perlu Region, lalu Atur Region.' },
      { q: 'Bolehkah menolak banner tanpa alasan?', a: 'Tidak. Alasan Penolakan wajib diisi minimal 3 karakter dan ditampilkan ke merchant.' },
      { q: 'Apakah ubah harga produk mengubah order yang sudah dibuat?', a: 'Tidak. Harga baru hanya berlaku untuk order berikutnya.' },
    ],
  },
];
