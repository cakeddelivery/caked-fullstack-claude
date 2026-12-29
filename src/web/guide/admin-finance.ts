import type { Chapter } from './types.js';

/** Bab Admin Finance (juga Owner). Teks tombol dan pesan disalin dari layar asli (src/web/views/admin-finance.ts, admin-accounts.ts, admin-expenses.ts,
 * admin-incomes.ts, admin-reports.ts, admin-journal.ts, admin-staff.ts). `permission` mengikuti izin menu di src/web/shell/admin.ts. */
export const adminFinanceChapters: readonly Chapter[] = [
  {
    id: 'verifikasi-uang', title: 'Top-up, Klaim Transfer, Dan Refund', summary: 'Memverifikasi top-up saldo, membayar klaim transfer ke driver, dan memproses refund resign.', routes: ['/keuangan'], checked: '2026-12-23', permission: 'settlements.read.all',
    features: ['Halaman Keuangan dan bagian di dalamnya', 'Ringkasan (6 kartu: Top-up Menunggu, Klaim Transfer Menunggu, Refund Resign Menunggu, Driver Saldo Minim, Omset Hari Ini, Saldo Kas Rekening; grafik Laba Bersih 6 Bulan, Uang Di Rekening, Pengeluaran Bulan Ini, Antrean Verifikasi)', 'Tiga kartu mini di tiap bagian', 'Verifikasi Tambahan (PIN)', 'Top-up Saldo: Verifikasi dan Tolak', 'Klaim Transfer: Tandai Sudah Dibayar dan Tolak Klaim', 'Refund Resign Driver: Setujui dan Tolak'],
    blocks: [
      { kind: 'p', text: 'Halaman Keuangan memuat Ringkasan, Top-up Saldo, Klaim Transfer, Refund Resign Driver, Saldo Driver, Riwayat Saldo Driver, Saldo Merchant, Transaksi, Rekening, Aturan Iuran Dan Reward, dan Tutup Hari. Di layar lebar tiap bagian punya menu sendiri di grup Finance; di HP ketuk barisnya untuk membuka. Judul halaman selalu sama dengan bagian yang sedang dibuka (misalnya Top-up Saldo atau Transaksi), dan di bilah bawah HP tab ini bernama Verifikasi. Halaman pertama, Ringkasan, memuat enam kartu (Top-up Menunggu, Klaim Transfer Menunggu, Refund Resign Menunggu, Driver Saldo Minim, Omset Hari Ini, dan Saldo Kas Rekening), grafik Laba Bersih 6 Bulan Terakhir, pembagian Uang Di Rekening, Pengeluaran Bulan Ini, dan lima antrean verifikasi tertua; ketuk salah satunya untuk membuka bagian terkait. Bagian lain hanya menampilkan tiga kartu mini di atas tabelnya, misalnya Menunggu, Total Nominal, dan Terlama di Top-up Saldo.' },
      { kind: 'note', tone: 'warn', title: 'Verifikasi Tambahan', text: 'Menyetujui atau menolak top-up, klaim, dan refund, serta koreksi saldo, meminta PIN 6 digit. PIN baru diminta saat tombolnya ditekan; begitu PIN benar, aksi tadi langsung dijalankan. Cukup sekali untuk 12 jam, jadi aksi berikutnya hari itu tidak meminta PIN lagi.' },
      { kind: 'steps', title: 'Memverifikasi top-up saldo driver', items: [
        'Buka Top-up Saldo dan pilih status Menunggu (default).',
        'Ketuk Tinjau pada sebuah top-up. Periksa Driver, Nominal, Kode Unik (tiga angka terakhir nominal, ikut jadi saldo), waktu Diajukan, Catatan Driver, dan foto Bukti Transfer.',
        'Tanda Perlu Dicek berarti nominal di bukti terbaca berbeda atau tidak terbaca oleh HP driver. Pembaca otomatis bisa salah, jadi lihat fotonya dan tetap cocokkan dengan mutasi, juga saat tertulis Nominal Cocok.',
        'Cocokkan dengan mutasi bank. Bila cocok ketuk Verifikasi: muncul "Top-up Terverifikasi. Saldo Driver Bertambah."',
        'Bila uang yang masuk berbeda, misalnya driver lupa kode uniknya, ubah Uang Masuk sesuai mutasi lalu verifikasi. Saldo bertambah sebesar uang yang masuk.',
        'Bila uangnya tidak ada, isi Catatan (alasan, minimal 3 karakter) lalu ketuk Tolak: "Top-up Ditolak Dan Saldo Tidak Berubah."',
        'Admin OPS yang bertugas juga bisa memproses top-up dari HP Cak Ed. Di tab Terverifikasi dan Ditolak, kolom Diverifikasi Oleh atau Ditolak Oleh menampilkan namanya, misalnya "Rina (HP Cak Ed)".',
      ] },
      { kind: 'steps', title: 'Membayar klaim transfer ke driver', items: [
        'Klaim Transfer adalah pembayaran pelanggan lewat transfer yang diteruskan ke driver. Buka Klaim Transfer lalu Tinjau klaim berstatus Menunggu Diproses.',
        'Nominal klaim sama dengan uang yang ditransfer pelanggan. Potongan voucher tidak ikut, karena sudah masuk ke saldo driver saat order selesai.',
        'Periksa daftar order, Bukti Transfer Pelanggan, dan Tujuan Pembayaran (bank dan nomor rekening driver, total dibayar). Bila rekening driver belum diisi, minta driver melengkapinya lewat Ajukan Perubahan Data di Profil.',
        'Pilih Rekening Penerima Transfer Pelanggan sesuai mutasi bank, unggah Bukti Pembayaran Ke Driver, lalu ketuk Tandai Sudah Dibayar.',
        'Untuk menolak, isi alasan lalu ketuk Tolak Klaim: order dikembalikan ke driver dan dapat diklaim ulang.',
      ] },
      { kind: 'note', tone: 'info', title: 'Belum ada rekening Klaim TF?', text: 'Tambahkan dulu rekening bertipe "Klaim TF (Pass-through)" di bagian Rekening. Tanpa itu klaim tidak bisa ditandai sudah dibayar.' },
      { kind: 'steps', title: 'Memproses refund resign driver', items: [
        'Driver yang resign mengajukan pencairan saldo. Buka Refund Resign Driver lalu Tinjau pengajuan Menunggu.',
        'Periksa nama, Saldo Saat Diajukan, dan alasan. Transfer saldo ke rekening driver, unggah Bukti Transfer Ke Driver.',
        'Bila muncul kotak kuning "Selesaikan Dulu Sebelum Akun Dinonaktifkan", driver masih punya transfer yang belum diklaim, Klaim TF, atau top-up yang menunggu. Selesaikan dulu; setelah akun nonaktif uang itu tidak bisa diklaim lagi. Tombol Tetap Setujui melanjutkan tanpa menunggu.',
        'Ketuk Setujui Dan Nonaktifkan Akun: "Refund Disetujui, Akun Driver Dinonaktifkan." Menyetujui langsung menonaktifkan akun driver.',
        'Atau ketuk Tolak Pengajuan: driver tetap aktif dan bisa ON BID lagi seperti biasa.',
      ] },
    ],
    faq: [
      { q: 'Top-up sudah saya verifikasi tapi nominalnya salah, bagaimana?', a: 'Setelah terverifikasi saldo sudah bertambah. Koreksi lewat Penyesuaian Saldo di bagian Saldo Driver; koreksi tercatat sebagai mutasi baru dan tidak dapat dihapus.' },
      { q: 'Kapan PIN diminta?', a: 'Saat Anda menekan Verifikasi, Tandai Sudah Dibayar, Setujui, Tolak, atau menyimpan koreksi saldo, dan belum memasukkan PIN dalam 12 jam terakhir. Bila jendela PIN ditutup, aksinya belum dijalankan; tekan tombolnya sekali lagi.' },
      { q: 'Apa beda rekening Saldo dan rekening Klaim TF?', a: 'Rekening Saldo adalah kas perusahaan (top-up masuk, biaya keluar). Rekening Klaim TF hanya tempat lewat uang pelanggan sebelum diteruskan ke driver, bukan uang perusahaan.' },
      { q: 'Apa yang terjadi bila klaim ditolak?', a: 'Order dikembalikan ke driver dan dapat diklaim ulang setelah driver memperbaiki bukti atau datanya.' },
    ],
  },
  {
    id: 'saldo-driver', title: 'Saldo Driver Dan Merchant', summary: 'Saldo prabayar driver, riwayat mutasi, penyesuaian, driver berhenti, dan tagihan mingguan merchant.', routes: [], checked: '2026-12-22', permission: 'settlements.read.all',
    features: ['Saldo Driver dengan pencarian dan Saldo Minus Saja', 'Penyesuaian Saldo (Koreksi Potongan, Denda Manual, Bonus / Kompensasi, Salah Catat)', 'Resign Driver dan Tidak Ada Kabar / Kabur: Hapus Tunggakan Dan Blacklist', 'Riwayat Saldo Driver dengan saringan tanggal dan jenis', 'Saldo Merchant dan riwayat tagihan', 'Jalankan Tagihan Mingguan', 'Koreksi Saldo merchant'],
    blocks: [
      { kind: 'list', title: 'Saldo Driver', items: [
        'Daftar saldo prabayar tiap driver. Saldo minim menahan driver dari ON BID dan driver yang sedang ON BID otomatis BREAK bila saldo turun di bawah batas minimal.',
        'Cari nama atau kode driver, atau centang Saldo Minus Saja untuk melihat yang berutang.',
        'Ketuk driver untuk melihat mutasi. Setiap transaksi (top-up, komisi, iuran, denda, reward, penyesuaian, klaim transfer) tercatat dengan Saldo Setelah.',
      ] },
      { kind: 'steps', title: 'Penyesuaian saldo', items: [
        'Buka driver lalu pilih Penyesuaian Saldo.',
        'Pilih Jenis Penyesuaian: Koreksi Potongan (kembalikan potongan yang salah), Denda Manual (mengurangi saldo, jadi pendapatan), Bonus / Kompensasi (menambah saldo, jadi biaya), atau Salah Catat (bukan pendapatan atau biaya).',
        'Isi Nominal (Rp): positif menambah saldo, negatif mengurangi. Saldo tidak boleh minus lebih dari Rp50.000.',
        'Isi Alasan Penyesuaian lalu Simpan Penyesuaian. Koreksi dicatat sebagai mutasi baru dan tidak dapat dihapus; butuh PIN Verifikasi Tambahan.',
      ] },
      { kind: 'steps', title: 'Driver berhenti atau tidak ada kabar', items: [
        'Buka driver lalu pilih Status Driver: Resign atau Tidak Ada Kabar / Kabur. Isi catatan (terakhir dihubungi, upaya penagihan).',
        'Resign Driver menonaktifkan akun dan membuat driver OFF BID serta menghentikan potongan. Saldo harus tidak minus (lunasi lewat top-up dulu); saldo positif tetap untuk refund.',
        'Hapus Tunggakan Dan Blacklist: tunggakan (saldo minus) dihapus lewat penyesuaian bertanda hapus, driver berstatus Blacklist dan OFF BID. Tidak dapat dibatalkan dan butuh PIN Verifikasi Tambahan.',
      ] },
      { kind: 'list', title: 'Riwayat Saldo Driver', items: [
        'Semua transaksi saldo semua driver dalam satu tempat. Atur Dari Tanggal dan Sampai Tanggal, ketuk Terapkan, atau Hapus Filter.',
        'Kolom: Tanggal, Driver, Jenis, Nominal, dan Saldo Setelah.',
      ] },
      { kind: 'list', title: 'Saldo Merchant', items: [
        'Cari nama usaha. Ketuk merchant untuk melihat Riwayat tagihan dan koreksi.',
        'Tagihan mingguan berjalan otomatis setiap Senin dini hari: penjualan minggu sebelumnya dikurangi biaya admin lalu menambah saldo merchant. Ketuk Jalankan Tagihan Minggu Lalu Sekarang untuk memicu lebih awal atau menyusulkan yang terlewat.',
        'Koreksi Saldo merchant: isi nominal (positif menambah, negatif mengurangi) dan alasan; butuh PIN Verifikasi Tambahan.',
      ] },
    ],
    faq: [
      { q: 'Driver komplain saldo salah potong, apa yang saya lakukan?', a: 'Lihat Riwayat Saldo Driver untuk memastikan potongannya, lalu buat Penyesuaian Saldo jenis Koreksi Potongan dengan nominal positif dan alasan yang jelas.' },
      { q: 'Apa bedanya Resign dan Tidak Ada Kabar / Kabur?', a: 'Resign untuk driver yang berhenti baik-baik dan bisa mengajukan refund saldo positif. Kabur menghapus tunggakan dan memasukkan driver ke Blacklist; tidak bisa dibatalkan.' },
      { q: 'Kenapa penyesuaian saya ditolak?', a: 'Hasilnya akan membuat saldo minus lebih dari Rp50.000, jadi perbaiki nominalnya. Bila jendela PIN ditutup sebelum PIN dimasukkan, koreksinya belum tersimpan; tekan Simpan sekali lagi.' },
      { q: 'Tagihan mingguan merchant sudah jalan otomatis, kapan saya perlu menjalankan manual?', a: 'Hanya bila ada minggu yang terlewat, atau Anda perlu memposting lebih awal. Tagihan minggu yang baru saja berakhir diposting sekarang untuk setiap merchant yang punya order selesai pada minggu itu.' },
    ],
  },
  {
    id: 'aturan-tutup-hari', title: 'Aturan Iuran Dan Tutup Hari', summary: 'Iuran, denda, BPJSTK, level reward, dan penutupan harian serta mingguan pukul 23:59.', routes: [], checked: '2026-11-16', permission: 'settlements.read.all',
    features: ['Aturan Iuran Dan Reward (Iuran Operasional, Denda Target Harian, BPJS Ketenagakerjaan, Denda Bolos)', 'Level Reward Harian (tambah dan ubah)', 'Tutup Hari otomatis 23:59 dan Jalankan Penutupan Hari Ini', 'Denda Bolos Mingguan dan Jalankan Penutupan Mingguan', 'Hanya Admin Keuangan dan Owner dapat mengubah aturan'],
    blocks: [
      { kind: 'list', title: 'Potongan harian (pukul 23:59 WIB)', items: [
        'Iuran Operasional Per Hari (Rp), Denda Target Harian (denda hanya bila order DAN omset sama-sama di bawah target), dan Iuran BPJS Ketenagakerjaan Per Hari (hanya driver yang terdaftar BPJSTK).',
        'Dipotong dari saldo hanya untuk driver yang ON BID hari itu. Komisi order dipotong saat order selesai sesuai persentase tiap layanan.',
        'Target BPJSTK Per Bulan: setelah total potongan bulan ini mencapai target, potongan berhenti mulai hari berikutnya sampai bulan depan. Potongan terakhir hanya sebesar sisa tagihan.',
        'Driver training bebas dari iuran, denda, BPJSTK, dan reward.',
      ] },
      { kind: 'list', title: 'Denda Bolos (mingguan)', items: [
        'Driver mendapat 1x OFF BID gratis per minggu (Senin–Sabtu bebas syarat; Minggu boleh asal Senin–Sabtu lain ON BID dan minimal 1 order selesai).',
        'OFF BID lebih dari 1x dalam seminggu kena Nominal Denda Bolos, flat per minggu, dipotong otomatis Minggu pukul 23:59 WIB.',
      ] },
      { kind: 'steps', title: 'Mengubah aturan', items: [
        'Ketuk Ubah pada aturan yang ingin diganti, isi nilai baru, lalu Simpan.',
        'Level Reward Harian: ketuk Tambah Level atau Ubah Level Reward. Isi Nama Level, Minimal Order Per Hari, Minimal Omset Per Hari (cukup salah satu target tercapai), dan Persen Reward Dari Omset.',
        'Reward masuk otomatis ke saldo driver pukul 23:59 WIB bila target tercapai; level dengan reward tertinggi yang dipakai.',
      ] },
      { kind: 'note', tone: 'warn', title: 'Hanya Admin Keuangan dan Owner', text: 'Perubahan aturan hanya untuk Admin Keuangan dan Owner. Perubahan berlaku untuk perhitungan berikutnya.' },
      { kind: 'list', title: 'Tutup Hari dan penutupan mingguan', items: [
        'Setiap pukul 23:59 WIB sistem memotong iuran, denda, dan BPJSTK, menambah reward, lalu mengubah driver ON BID menjadi OFF BID. Riwayat penutupan tampil dengan pemicu Otomatis atau Manual dan status Selesai, Gagal, atau Berjalan.',
        'Jalankan Penutupan Hari Ini bila perlu memajukan: potongan dan reward hari ini diposting sekarang, semua driver ON BID menjadi OFF BID, dan penutupan otomatis 23:59 tidak berjalan lagi untuk hari ini. Bila sudah pernah dijalankan, muncul "Penutupan Hari Ini Sudah Pernah Dijalankan."',
        'Penutupan mingguan berjalan otomatis setiap minggu 23:59 WIB. Jalankan Penutupan Minggu Lalu Sekarang bila ada yang terlewat: ringkasan menampilkan Driver Diproses, Driver Kena Denda, dan Total Denda.',
      ] },
    ],
    faq: [
      { q: 'Apakah menjalankan Tutup Hari manual berbahaya?', a: 'Semua driver ON BID langsung menjadi OFF BID dan penutupan otomatis hari itu tidak berjalan lagi. Lakukan hanya saat benar-benar perlu.' },
      { q: 'Driver baru dipotong iuran di hari pertama?', a: 'Driver baru tidak kena potongan OFF sebelum top-up pertama terverifikasi, dan driver training bebas iuran, denda, BPJSTK, dan reward.' },
      { q: 'Berapa lama OFF BID berturut-turut sebelum potongan berhenti?', a: 'Setelah 7 hari OFF berturut-turut potongan berhenti sampai driver ON BID lagi atau resign. Saldo minus tetap harus dilunasi sebelum resign atau diaktifkan kembali.' },
      { q: 'Perubahan aturan berlaku untuk bulan ini juga?', a: 'Berlaku untuk perhitungan berikutnya sesudah disimpan; potongan yang sudah diposting tidak berubah.' },
    ],
  },
  {
    id: 'transaksi-rekening', title: 'Transaksi Dan Rekening', summary: 'Mencatat pengeluaran dan pemasukan, tutup buku, rekening kas, crosscheck bank, dan peta uang.', routes: ['/keuangan/biaya', '/keuangan/rekening'], checked: '2026-11-16', permission: 'settlements.read.all',
    features: ['Transaksi: Pengeluaran (kategori, nominal, tanggal) dan Pemasukan (Modal, Bunga Bank, Pendapatan Lain, Iklan Banner)', 'Batalkan (VOID) dengan alasan', 'Tutup Buku (hanya Owner)', 'Rekening: tambah dan ubah (Saldo atau Klaim TF)', 'Mutasi rekening', 'Koreksi Manual', 'Crosscheck saldo bank', 'Peta Uang Di Rekening'],
    blocks: [
      { kind: 'steps', title: 'Mencatat pengeluaran', items: [
        'Buka Transaksi lalu Catat Pengeluaran.',
        'Pilih Kategori (Gaji, BPJSTK Staf, Setoran BPJS Driver, Sewa, Listrik & Air, Internet, Server & Aplikasi, Marketing, Perlengkapan, Transportasi, Biaya Bank, atau Lainnya; Setoran Pajak dicatat lewat Laporan > Pajak), isi Nominal (Rp), Tanggal, dan Deskripsi (opsional).',
        'Ketuk Simpan Pengeluaran: "Pengeluaran Tersimpan." Saldo rekening berkurang dan laporan laba rugi, arus kas, dan neraca ikut.',
      ] },
      { kind: 'note', tone: 'info', title: 'Setoran BPJS Driver', text: 'Setoran BPJS Driver bukan biaya: ia mengurangi utang BPJS Driver yang dikumpulkan dari potongan harian.' },
      { kind: 'steps', title: 'Mencatat pemasukan', items: [
        'Pada Transaksi ketuk Catat Pemasukan.',
        'Pilih Jenis Pemasukan: Modal (masuk ekuitas, bukan laba), Bunga Bank, Pendapatan Lain, atau Iklan Banner (masuk laba rugi). Isi Nominal (Rp), Tanggal, dan Deskripsi.',
        'Ketuk Simpan Pemasukan: "Pemasukan Tersimpan." Saldo rekening bertambah.',
      ] },
      { kind: 'list', title: 'Membatalkan dan tutup buku', items: [
        'Batalkan pada baris transaksi: isi Alasan Pembatalan. Transaksi menjadi Dibatalkan (VOID), tercatat permanen di riwayat, dan saldo rekening dikembalikan otomatis.',
        'Tutup Buku: Owner mengatur Tutup Buku Sampai Tanggal (biasanya akhir bulan lalu setelah laporan dicek). Transaksi pada atau sebelum tanggal itu tidak bisa diubah. Kosongkan untuk membuka kembali.',
      ] },
      { kind: 'list', title: 'Rekening', items: [
        'Tambah Rekening: isi Nama Rekening, Tipe (Saldo atau Klaim TF), Nama Bank, Nomor Rekening, dan Saldo Awal (Rp). Rekening Saldo hanya boleh satu yang aktif; rekening Klaim TF bisa lebih dari satu.',
        'Ubah mengganti nama, bank, nomor, saldo awal, atau status Aktif dan Nonaktif. Saldo Awal terkunci setelah tanggalnya masuk Tutup Buku; Owner bisa membukanya dengan memundurkan atau mengosongkan Tutup Buku. Riwayat menampilkan mutasi otomatis (top-up, biaya, klaim TF, pemasukan, koreksi).',
        'Koreksi Manual: pilih Jenis Koreksi (Pendapatan Lain, Setoran Modal, Biaya Admin Bank, Biaya Lain, Prive / Ambil Pribadi Owner, Selisih / Salah Catat Masuk atau Keluar), isi Nominal dan Alasan. Pendapatan dan biaya otomatis tercatat di Pemasukan/Pengeluaran dan Laba Rugi.',
        'Crosscheck: lihat saldo riil dari aplikasi atau mutasi bank, masukkan di Saldo Riil Di Rekening Bank (Rp), isi Tanggal Potong Saldo Bank (hari ini atau akhir bulan), lalu Simpan Crosscheck. Bila saldo berbeda, Catatan Penjelasan Selisih wajib diisi, kecuali selisih itu sepenuhnya karena top-up driver yang belum diverifikasi. Riwayat menampilkan Ledger, Riil, Selisih, dan bagian yang Belum Dijelaskan.',
        'Peta Uang Di Rekening membagi uang rekening menurut pemiliknya (titipan driver, BPJS, gaji, pajak; penjualan Merchant hanya catatan karena uangnya tidak masuk rekening CV) dan menunjukkan Uang Bebas Milik Perusahaan. Bila tertulis "Uang Rekening KURANG", kewajiban lebih besar dari saldo rekening. Dana Denda (kartu di bawahnya) menghitung semua denda driver sebagai dana santunan: denda tetap pendapatan di Laba Rugi, tetapi uangnya disisihkan dan tidak ikut Uang Bebas. Santunan Driver dicatat lewat Pengeluaran kategori Santunan Driver (Sumber Dana otomatis Dana Denda); bila melebihi saldo Dana Denda aplikasi hanya memperingatkan. Tutup Buku sebaiknya didahului Crosscheck dengan Tanggal Potong yang sama dengan tanggal tutup buku; bila belum ada, Owner diperingatkan dan boleh melanjutkan. Di Saldo Driver ada ringkasan pembuktian: total saldo plus (titipan driver), saldo minus (piutang), dan apakah cocok dengan Utang Saldo Driver di Neraca. Saat mencatat Pengeluaran yang lebih besar dari Uang Bebas, aplikasi memperingatkan lebih dulu; Finance tetap bisa melanjutkan setelah membaca peringatan.',
      ] },
    ],
    faq: [
      { q: 'Salah mencatat pengeluaran, bagaimana?', a: 'Ketuk Batalkan pada baris itu dan isi alasan; transaksi menjadi VOID dan saldo dikembalikan. Lalu catat ulang yang benar. Transaksi pada periode yang sudah tutup buku tidak bisa dibatalkan.' },
      { q: 'Selisih crosscheck tidak nol, apa artinya?', a: 'Saldo catatan aplikasi berbeda dengan saldo bank. Lihat dulu apakah ada top-up driver yang menunggu verifikasi (uangnya sudah masuk bank, aplikasi menandainya sebagai bagian yang sudah dijelaskan). Sisanya cari mutasi yang belum tercatat (biaya bank, bunga) dan catat lewat Koreksi Manual dengan alasan jelas.' },
      { q: 'Kenapa tidak bisa menambah rekening Saldo kedua?', a: 'Rekening Saldo hanya boleh satu yang aktif. Nonaktifkan yang lama dulu bila perlu mengganti.' },
      { q: 'Siapa yang bisa tutup buku?', a: 'Hanya Owner. Setelah laporan bulan itu dicek, Owner mengatur tanggal tutup buku.' },
    ],
  },
  {
    id: 'laporan', title: 'Laporan Bisnis', summary: 'Omset, performa driver, ringkasan harian sampai tahunan, kepadatan order, setoran, dan Advisor AI.', routes: ['/laporan'], checked: '2026-12-21', permission: 'settlements.read.all',
    features: ['Periode Laporan (Bulan Ini, Bulan Lalu, Tahun Ini, Tahun Lalu, rentang tanggal)', 'Omset Dan Pendapatan', 'Performa Driver', 'Ringkasan (Hari Ini, Mingguan, Bulanan, Tahunan)', 'Statistik Reward Gratis Ongkir', 'Kepadatan Order', 'Setoran Dan Saldo Driver', 'Top-up Dan Klaim Transfer', 'Advisor AI'],
    blocks: [
      { kind: 'p', text: 'Buka Laporan lalu pilih laporan lewat kartu atau menu Laporan. Laporan berperiode memakai Periode Laporan di bagian atas: pilih Bulan Ini, Bulan Lalu, Tahun Ini, Tahun Lalu, atau isi Dari Tanggal dan Sampai Tanggal lalu ketuk Terapkan Rentang (tanggal dari harus sebelum atau sama dengan tanggal sampai).' },
      { kind: 'list', title: 'Isi tiap laporan', items: [
        'Omset Dan Pendapatan: order selesai, Omset (Ongkir + Charge), Komisi, total nilai order, omset per kategori (Driver dan Marketplace), komposisi cara bayar (Tunai COD dan Transfer), tren, dan rincian per hari.',
        'Performa Driver: peringkat, rating, jumlah order, dan perbandingan dengan driver teratas.',
        'Ringkasan: pilih Hari Ini, Mingguan (7 hari), Bulanan, atau Tahunan. Untuk Hari Ini dan Mingguan, pilih juga tanggal berakhir. Bandingkan dengan periode sebelumnya: order masuk, dibatalkan, tingkat batal, rata-rata omset per order, driver yang menyelesaikan order, pelanggan baru, keluhan, potongan reward gratis ongkir, rating, serta layanan dan driver teratas.',
        'Statistik Reward Gratis Ongkir: invoice dibuka, reward didapat, diklaim, potongan terpakai, kewajiban saat ini, dan pelanggan yang tinggal 2 order lagi menuju reward (cocok untuk diingatkan lewat promo).',
        'Ringkasan Bulanan: laba bersih dan pendapatan bulan ini dibanding bulan lalu, tren 12 bulan terakhir. Ringkasan Tahunan: laba bersih per bulan, pendapatan dibanding biaya, dan rincian per bulan.',
        'Kepadatan Order: total order masuk, jam, hari, dan wilayah tersibuk, serta peta panas wilayah dan jam (dikelompokkan per 3 jam WIB; makin pekat makin banyak order).',
        'Setoran Dan Saldo Driver: iuran, denda, reward, dan net per driver, serta daftar driver bersaldo minus (risiko).',
        'Top-up Dan Klaim Transfer: jumlah dan nominal per status (Menunggu Verifikasi, Terverifikasi, Ditolak, Diajukan, Dibayar).',
      ] },
      { kind: 'note', tone: 'warn', title: 'Advisor AI', text: 'Ketik pertanyaan (misalnya kenapa laba bulan ini turun) lalu ketuk Tanya. Jawaban dihasilkan AI dari data laporan bulan berjalan, bukan nasihat keuangan atau pajak resmi. Selalu verifikasi angka penting sebelum dipakai untuk keputusan.' },
    ],
    faq: [
      { q: 'Angka omset di laporan berbeda dengan Dashboard, kenapa?', a: 'Dashboard menampilkan hari ini saja, sedangkan Laporan mengikuti Periode Laporan yang Anda pilih. Pastikan periodenya sama.' },
      { q: 'Laporan kosong, "Belum Ada Order Selesai Pada Periode Ini"?', a: 'Tidak ada order selesai pada rentang itu. Ubah periode atau cek tanggalnya.' },
      { q: 'Bisakah laporan diandalkan untuk pembukuan resmi?', a: 'Laporan adalah model akuntansi sederhana dari data sistem, bukan pembukuan bersertifikat akuntan. Konsultasikan dengan akuntan untuk laporan resmi.' },
    ],
  },
  {
    id: 'akuntansi', title: 'Akuntansi: Laba Rugi, Arus Kas, Neraca, Jurnal, Pajak', summary: 'Laporan keuangan dari semua transaksi aplikasi, jurnal berimbang, dan estimasi pajak.', routes: [], checked: '2026-11-16', permission: 'settlements.read.all',
    features: ['Laba Rugi (pendapatan driver, marketplace, reward dan promo, biaya operasional per kategori)', 'Arus Kas (kas masuk, kas keluar, kas awal dan akhir)', 'Neraca (aset, kewajiban, ekuitas, selisih)', 'Jurnal Dan Buku Besar (neraca saldo, jurnal umum, status seimbang)', 'Pajak PPh Final UMKM (profil wajib pajak, unduh CSV Coretax)'],
    blocks: [
      { kind: 'list', title: 'Laba Rugi', items: [
        'Pendapatan Driver (komisi + iuran + denda), Pendapatan Marketplace (biaya admin merchant), Reward Dan Promo, Biaya Operasional per kategori, dan Laba Bersih.',
        'Promosi ongkir: potongan voucher, hadiah game, dan Gratis Ongkir ditambahkan ke saldo driver saat order selesai, lalu tercatat sebagai Beban Promosi Ongkir perusahaan.',
        'Ketuk satu baris Rincian Per Komponen (Lihat Transaksi) untuk melihat transaksi di baliknya.',
      ] },
      { kind: 'list', title: 'Arus Kas', items: [
        'Kas Masuk (top-up driver + bunga atau pendapatan lain), Kas Keluar, Modal Masuk, dan Arus Kas Bersih.',
        'Kas Akhir = Kas Awal + Arus Kas Bersih + Koreksi Manual dan lainnya. Cocokkan dengan mutasi bank pada tanggal yang sama.',
        'Reward dan biaya collector menambah saldo driver: uangnya belum keluar dari rekening tetapi sudah menjadi hak driver. Klaim TF tidak masuk karena lewat rekening terpisah.',
      ] },
      { kind: 'list', title: 'Neraca', items: [
        'Aset: Kas Rekening Saldo, Kas Rekening Penampung, uang klaim TF belum dibayar, Piutang Driver (saldo minus), Piutang Merchant.',
        'Kewajiban: Utang Saldo Driver, Utang Klaim TF, Utang BPJS Driver (belum disetor), Utang Gaji, Utang Pajak. Ekuitas: modal disetor, prive, laba ditahan.',
        'Status "Sudah Cocok" atau "Perlu Dicek" menunjukkan selisih yang belum terekonsiliasi.',
      ] },
      { kind: 'list', title: 'Jurnal Dan Buku Besar', items: [
        'Jurnal dibuat otomatis dari semua transaksi aplikasi, jadi total debit dan kredit selalu sama (status Seimbang). Atur Periode lalu Terapkan Rentang.',
        'Ketuk satu akun (Aset, Kewajiban, Ekuitas, Pendapatan, Beban) untuk membuka Buku Besar-nya.',
      ] },
      { kind: 'steps', title: 'Pajak', items: [
        'Buka Laporan > Pajak, pilih Tahun Pajak. Isi Profil Wajib Pajak (Nama dan NPWP) lalu Simpan Profil.',
        'Cek kartu Skema Pajak: pilih tahun terakhir CV boleh PPh Final 0,5% (lihat Coretax atau tanya KPP), lalu Simpan Skema. Tahun sesudahnya otomatis memakai estimasi PPh Badan tarif umum (hanya Owner dan Finance).',
        'Lihat Rekap Per Masa Pajak: peredaran bruto, PPh terutang, sudah disetor, sisa, jatuh tempo (tanggal 15 bulan berikutnya), dan status (Lunas, Belum Disetor, Telat).',
        'Buat kode billing di Coretax (Pembayaran > Mandiri Kode Billing, KAP 411128, KJS 420) sebesar PPh terutang, lalu bayar.',
        'Kembali ke aplikasi, ketuk Catat Setoran, pilih Masa Pajak, isi nominal, tanggal setor, dan NTPN, lalu Simpan Setoran.',
        'Akhir tahun, ketuk Unduh Excel atau Unduh JPG pada halaman Pajak sebagai rekap dasar SPT Tahunan Badan.',
      ] },
      { kind: 'note', tone: 'warn', title: 'Rekap internal, bukan formulir DJP', text: 'Angka dihitung dari pembukuan aplikasi. Untuk tarif umum, PPh Badan adalah estimasi dari laba pembukuan tanpa koreksi fiskal (tarif 22% dengan fasilitas Pasal 31E). Tarif PPh Final 0,5% hanya berlaku selama CV masih dalam masa fasilitas PP 55/2022; PP 20/2026 mencabutnya untuk CV baru. Cocokkan dengan konsultan pajak atau KPP sebelum setor dan melapor.' },
    ],
    faq: [
      { q: 'Kenapa Neraca bertanda "Perlu Dicek"?', a: 'Ada selisih belum terekonsiliasi antara kas di jurnal dan kas rekening. Cek crosscheck bank dan transaksi yang belum tercatat.' },
      { q: 'Jurnal "Tidak Seimbang", apa yang saya lakukan?', a: 'Seharusnya tidak terjadi karena jurnal otomatis. Catat periodenya dan laporkan ke Owner.' },
      { q: 'Kapan pajak dicatat?', a: 'Beban pajak tercatat otomatis tiap bulan di Laba Rugi mulai 1 Nov 2026. Setoran pajak dicatat lewat Laporan > Pajak > Catat Setoran (Masa Pajak dan NTPN).' },
    ],
  },
  {
    id: 'absensi-gaji', title: 'Absensi Dan Gaji Karyawan', summary: 'Data karyawan, laporan shift, rekap gaji, slip gaji, dan BPJSTK staf.', routes: ['/absensi-gaji'], checked: '2026-11-16', permission: 'staff.attendance.read.all',
    features: ['Data Karyawan (Admin OPS, HRD, Admin Keuangan, Owner)', 'Atur gaji (gaji per hari, gaji pokok, insentif, BPJSTK)', 'Laporan Shift dan Komplain Diproses', 'Rekap Gaji (kuota, pengambilan, BPJSTK)', 'Slip Gaji: Buat / Perbarui Draf, Tandai Dibayar, Batalkan'],
    blocks: [
      { kind: 'p', text: 'Halaman ini punya empat bagian: Karyawan, Laporan Shift, Rekap Gaji, dan Slip Gaji. Tanggal gajian adalah tanggal 2.' },
      { kind: 'list', title: 'Karyawan', items: [
        'Daftar Admin OPS, HRD, Admin Keuangan, dan Owner beserta peran, status, gaji, dan BPJSTK per bulan. Akun dibuat lewat Data Pengguna.',
        'Ubah Gaji: untuk Admin OPS isi Gaji Per Hari (Rp). Untuk HRD isi Gaji Pokok Per Bulan, Insentif Dari Komisi Driver (%) (standar 3% dari total komisi order semua driver dikurangi reward driver dalam sebulan), Total Iuran BPJSTK Per Bulan, dan Ditanggung Perusahaan (%); sisanya dipotong dari gaji. BPJSTK Owner ditanggung penuh perusahaan.',
      ] },
      { kind: 'list', title: 'Laporan Shift', items: [
        'Laporan akhir shift Admin OPS: pending, save contact, cancel, order ditolak, komplain, dan data website.',
        'Komplain terbuka perlu ditindaklanjuti: ketuk Tandai Komplain Selesai, unggah Bukti Penyelesaian, lalu Simpan.',
      ] },
      { kind: 'steps', title: 'Membuat dan membayar slip gaji', items: [
        'Buka Slip Gaji, pilih Karyawan dan Periode (Bulan). Insentif (Rp) diisi manual untuk Admin OPS; untuk HRD diabaikan karena insentif dihitung otomatis dari komisi driver.',
        'Ketuk Buat / Perbarui Draf. Hari kehadiran dan gaji dihitung otomatis dari absensi bulan itu x gaji per hari. Untuk Admin OPS, potongan telat (lebih 10 menit: 50% gaji harian; lebih 30 menit: dipotong satu hari gaji), lembur (per 30 menit penuh sesudah jam shift, gaji harian / 7,5 jam) dan insentif order ikut dihitung; kolom Lembur boleh diisi untuk mengoreksi, misalnya bila Absen Pulang terlambat ditekan. Membuat ulang untuk periode yang sama sebelum dibayar memperbarui draf, bukan menggandakan.',
        'Setelah transfer gaji, unggah Bukti Transfer Gaji lalu ketuk Tandai Dibayar. Total Dibayarkan tercatat sebagai biaya Gaji dan mengurangi saldo perusahaan.',
        'Slip salah? Ketuk Batalkan Slip Gaji; pembayaran yang sudah tercatat di rekening dibalik (reversal).',
      ] },
      { kind: 'list', title: 'Rekap Gaji: kuota dan BPJSTK', items: [
        'Kuota Gaji Per Bulan: diatur lewat Atur Kuota, bisa diambil bertahap dengan Catat Pengambilan. Jumlah tidak boleh melebihi sisa kuota; sisa kuota tidak dibawa ke bulan depan dan harus dibayarkan.',
        'Pengambilan salah bisa dibatalkan: jumlahnya kembali ke saldo perusahaan dan sisa kuota.',
        'BPJSTK Staf Belum Disetor: ketuk Bayar BPJSTK untuk mencatat pembayaran, atau Batalkan BPJSTK untuk membaliknya.',
      ] },
    ],
    faq: [
      { q: 'Slip gaji sudah dibayar tapi nominalnya salah, bagaimana?', a: 'Batalkan slip (pembayaran dibalik), perbaiki gaji atau insentif, lalu buat slip baru untuk periode yang sama.' },
      { q: 'Berapa gaji HRD dihitung?', a: 'Gaji pokok ditambah insentif persen dari total komisi driver sebulan dikurangi reward driver. BPJSTK sebagian ditanggung perusahaan, sisanya dipotong dari gaji.' },
      { q: 'Hari kehadiran admin kosong, kenapa?', a: 'Admin belum absen masuk di menu Absensi pada bulan itu. Gaji Admin OPS dihitung dari jumlah hari kehadiran x gaji per hari.' },
    ],
  },
];
