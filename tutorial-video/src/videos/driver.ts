import type { Script } from './script';
import penawaran from './penawaran.targets.json';
import topup from './topup.targets.json';
import klaim from './klaim-tf.targets.json';
import potongan from './potongan.targets.json';
import masuk from './masuk.targets.json';
import beranda from './beranda.targets.json';
import order from './order-baru.targets.json';
import riwayat from './riwayat.targets.json';
import profil from './profil.targets.json';
import klasemen from './klasemen.targets.json';
import izin from './izin.targets.json';
import masalah from './masalah.targets.json';

const closing = 'Ada yang bingung? Tanya Admin Cak Ed. Semangat narik!';

export const driverVideos: Script[] = [
  {
    id: 'penawaran', title: 'Cara Menerima Order Masuk', subtitle: 'Baca dulu, lalu terima sebelum waktu habis.',
    intro: 'Halo, Mitra Cak Ed! Ada order masuk? Yuk, kita lihat cara membaca dan menerimanya sebelum waktunya habis.',
    scenes: [
      { shot: 'siap', title: 'Pastikan ON BID', caption: 'Penawaran order datang saat status kamu ON BID.', look: penawaran.siap, say: 'Pastikan status kamu ON BID, karena penawaran datang saat kamu siap menerima order.' },
      { shot: 'masuk', title: 'Baca isi penawaran', caption: 'Cek ongkir, setoran, hasil bersih, alamat ambil, dan alamat tujuan.', look: { x: 16, y: 80, w: 358, h: 510 }, say: 'Saat order masuk, layarnya penuh dan berbunyi. Cek ongkirnya, hasil bersihnya, lalu alamat ambil dan alamat tujuan.' },
      { shot: 'masuk', title: 'Lihat hitung mundurnya', caption: 'Sisa waktu ada di pojok kanan atas.', look: { x: 282, y: 14, w: 96, h: 46 }, say: 'Sisa waktunya ada di pojok kanan atas, jadi jangan terlalu lama.' },
      { shot: 'masuk', title: 'Ketuk Terima Order', caption: 'Order langsung jadi milikmu.', tap: penawaran.masuk, say: 'Cocok? Ketuk Terima Order.' },
      { shot: 'diterima', title: 'Order sudah kamu terima', caption: 'Halaman order terbuka. Tinggal mulai menuju alamat ambil.', done: true, say: 'Order diterima! Halaman ordernya langsung terbuka dan siap kamu kerjakan.' },
      { shot: 'masuk', title: 'Tidak bisa mengambil?', caption: 'Ketuk Tolak supaya order cepat ditawarkan ke driver lain.', tap: penawaran.tolak, say: 'Kalau memang tidak bisa, ketuk Tolak supaya order cepat pindah ke driver lain.' },
      { shot: 'konfirmasi', title: 'Pikirkan dulu', caption: 'Menolak atau mengabaikan 2 kali membuat kamu turun ke urutan paling bawah antrean STAY.', look: { x: 0, y: 240, w: 390, h: 250 }, say: 'Tapi ingat, menolak atau mengabaikan dua kali membuat kamu turun ke urutan paling bawah antrean stay.' },
    ],
    recap: ['ON BID supaya dapat penawaran.', 'Baca ongkir dan alamat dulu.', 'Jangan biarkan waktunya habis.'],
    outro: ['Jadi, ingat ya.', 'ON BID supaya dapat penawaran.', 'Baca ongkir dan alamatnya dulu.', 'Dan jangan biarkan waktunya habis.', closing],
  },
  {
    id: 'topup', title: 'Cara Top Up Saldo', subtitle: 'Transfer, unggah bukti, tunggu verifikasi.',
    intro: 'Halo, Mitra Cak Ed! Saldo menipis? Ini cara top up saldo dari aplikasi driver.',
    scenes: [
      { shot: 'beranda', title: 'Ketuk saldo di Beranda', caption: 'Bisa juga lewat menu Saldo di bagian bawah.', tap: topup.beranda, say: 'Dari Beranda, ketuk angka saldo kamu.' },
      { shot: 'saldo', title: 'Ketuk Top Up', caption: 'Tombolnya ada di sebelah Saldo Aktif.', tap: topup.saldo, say: 'Lalu ketuk Top Up.' },
      { shot: 'nominal', title: 'Pilih nominal', caption: 'Ketuk pilihan yang ada, atau ketik sendiri. Minimal Rp 10.000.', tap: topup.nominal, say: 'Pilih nominalnya, atau ketik sendiri. Minimalnya sepuluh ribu rupiah. Transfer sesuai nominal itu, ya.' },
      { shot: 'bukti', title: 'Unggah bukti transfer', caption: 'Foto atau tangkapan layar. Satu bukti hanya untuk satu top up.', look: topup.bukti, say: 'Sudah transfer? Unggah foto atau tangkapan layar buktinya. Satu bukti hanya bisa dipakai untuk satu top up.' },
      { shot: 'kirim', title: 'Kirim Untuk Diverifikasi', caption: 'Catatan boleh diisi, misalnya nama bank.', tap: topup.kirim, say: 'Kalau sudah, ketuk Kirim Untuk Diverifikasi.' },
      { shot: 'menunggu', title: 'Tunggu verifikasi', caption: 'Saldo belum bertambah sampai Admin Keuangan memeriksa.', look: topup.menunggu, say: 'Tunggu sebentar. Saldo bertambah setelah Admin Keuangan memeriksa transfernya.' },
      { shot: 'masuk', title: 'Saldo bertambah', caption: 'Top up yang sudah masuk tercatat di Mutasi.', done: true, look: topup.masuk, say: 'Sudah masuk! Saldo bertambah dan tercatat di Mutasi.' },
      { shot: 'status', title: 'Cek status top up', caption: 'Buka tab Top-up untuk melihat statusnya.', look: topup.status, say: 'Mau cek statusnya? Buka tab Top up.' },
    ],
    recap: ['Transfer sesuai nominal.', 'Pakai bukti transfer yang baru.', 'Saldo masuk setelah diverifikasi.'],
    outro: ['Ingat tiga hal ini.', 'Transfer sesuai nominal.', 'Pakai bukti transfer yang baru.', 'Dan saldo masuk setelah diverifikasi.', closing],
  },
  {
    id: 'klaim-tf', title: 'Cara Klaim TF', subtitle: 'Untuk order yang dibayar lewat transfer.',
    intro: 'Halo, Mitra Cak Ed! Kalau pelanggan membayar lewat transfer, uangnya bisa kamu klaim. Begini caranya.',
    scenes: [
      { shot: 'beranda', title: 'Buka menu Saldo', caption: 'Menu Saldo ada di bagian bawah layar.', tap: { x: 246, y: 660, w: 58, h: 52 }, say: 'Buka menu Saldo di bagian bawah.' },
      { shot: 'kartu', title: 'Pilih order', caption: 'Centang order transfer yang mau diklaim. Bisa lebih dari satu.', look: klaim.kartu, say: 'Di kartu Klaim Order Transfer, centang order yang mau kamu klaim. Boleh lebih dari satu.' },
      { shot: 'ajukan', title: 'Ketuk Ajukan Klaim', caption: 'Cek Total Klaim dulu sebelum mengajukan.', tap: klaim.ajukan, say: 'Cek totalnya, lalu ketuk Ajukan Klaim.' },
      { shot: 'konfirmasi', title: 'Ketuk Ajukan', caption: 'Uang akan dibayarkan ke rekening yang terdaftar.', tap: klaim.konfirmasi, say: 'Pastikan jumlahnya benar, lalu ketuk Ajukan. Uangnya dibayarkan ke rekening kamu yang terdaftar.' },
      { shot: 'status', title: 'Pantau statusnya', caption: 'Di tab Klaim TF, status awalnya Menunggu Pembayaran.', look: klaim.status, say: 'Pantau di tab Klaim TF. Awalnya, statusnya Menunggu Pembayaran.' },
      { shot: 'dibayar', title: 'Klaim sudah dibayar', caption: 'Bukti transfer dari Admin Keuangan tampil di sini.', done: true, look: klaim.dibayar, say: 'Kalau sudah dibayar, statusnya berubah dan bukti transfernya muncul di sini.' },
    ],
    recap: ['Hanya untuk order yang dibayar transfer.', 'Pastikan rekening kamu benar.', 'Cek bukti transfer di tab Klaim TF.'],
    outro: ['Jadi, ingat ya.', 'Klaim ini hanya untuk order yang dibayar transfer.', 'Pastikan rekening kamu benar.', 'Dan cek buktinya di tab Klaim TF.', closing],
  },
  {
    id: 'potongan', title: 'Sistem Potongan Saldo', subtitle: 'Kapan saldo dipotong dan cara menghindarinya.',
    intro: 'Halo, Mitra Cak Ed! Kenapa saldo bisa berkurang? Di video ini kita bahas aturan potongan saldo sampai jelas.',
    scenes: [
      { shot: 'saldo', title: 'Buka Aturan Potongan Saldo', caption: 'Buka menu Saldo, lalu ketuk Aturan Potongan Saldo.', tap: potongan.saldo, say: 'Buka menu Saldo, lalu ketuk Aturan Potongan Saldo.' },
      { shot: 'on-bid', title: 'Hari kamu ON BID', caption: 'Target dihitung sampai pukul 23:59. Belum tercapai? Ada iuran dan denda target.', look: potongan['on-bid'], say: 'Kalau hari itu kamu ON BID, target dihitung sampai pukul dua tiga lima sembilan. Belum tercapai, ada iuran operasional dan denda target.' },
      { shot: 'on-bid', title: 'Cara bebas potongan', caption: '6 order atau lebih bebas. Order lebih sedikit bebas bila ongkirnya cukup.', look: potongan['on-bid'], say: 'Selesaikan enam order atau lebih, kamu bebas. Kalau kurang dari itu, tetap bisa bebas asal total ongkirnya mencapai batas.' },
      { shot: 'off', title: 'Tidak ON BID seharian', caption: 'OFF pertama tiap minggu gratis. OFF berikutnya kena denda bolos dan iuran.', look: potongan.off, say: 'Libur seharian? Yang pertama tiap minggu gratis. Libur kedua dan seterusnya kena denda bolos dan iuran.' },
      { shot: 'minggu', title: 'Libur hari Minggu saja', caption: 'Bebas kalau Senin sampai Sabtu kamu ON BID dan ada order selesai.', look: potongan.minggu, say: 'Libur hari Minggu saja bebas, asal Senin sampai Sabtu kamu ON BID dan ada order yang selesai.' },
      { shot: 'tujuh', title: 'Libur 7 hari berturut-turut', caption: 'Potongan berhenti, tapi saldo minus jadi tunggakan yang wajib dilunasi.', look: potongan.tujuh, say: 'Setelah tujuh hari libur berturut-turut, potongan berhenti. Tapi saldo minus menjadi tunggakan yang wajib dilunasi.' },
      { shot: 'baru', title: 'Driver baru', caption: 'Potongan hari OFF belum berlaku sebelum top up pertama terverifikasi.', look: potongan.baru, say: 'Untuk driver baru, potongan hari libur belum berlaku sebelum top up pertama terverifikasi.' },
      { shot: 'minimal', title: 'Saldo minimal ON BID', caption: 'Di bawah batas ini, kamu tidak bisa ON BID.', look: potongan.minimal, say: 'Perhatikan juga saldo minimal. Kalau di bawah batasnya, kamu tidak bisa ON BID.' },
      { shot: 'simulasi', title: 'Cek tab Simulasi', caption: 'Lihat perkiraan potongan malam ini. Angkanya mengikuti order kamu.', look: potongan.simulasi, say: 'Mau tahu perkiraan potongan malam ini? Buka tab Simulasi. Angkanya berubah mengikuti order kamu.' },
      { shot: 'mutasi', title: 'Setoran order', caption: 'Setiap order selesai, setoran dipotong dan tercatat di Mutasi.', look: potongan.mutasi, say: 'Terakhir, setoran. Setiap order selesai, setoran dipotong dari saldo dan tercatat di Mutasi.' },
    ],
    recap: ['Kejar target sebelum pukul 23:59.', 'Cek Simulasi sebelum pulang.', 'Angka terbaru ada di aplikasi.'],
    outro: ['Jadi, ingat ya.', 'Kejar target sebelum hari berakhir.', 'Cek Simulasi sebelum pulang.', 'Dan angka terbaru selalu ada di aplikasi.', closing],
  },
  {
    id: 'masuk', title: 'Masuk Pertama Kali', subtitle: 'Login, ganti kata sandi, dan nyalakan izin.',
    intro: 'Halo, Mitra baru Cak Ed! Selamat bergabung. Yuk, siapkan aplikasi driver kamu dari awal.',
    scenes: [
      { shot: 'login', title: 'Isi username', caption: 'Bisa juga email atau nomor WhatsApp yang terdaftar.', look: masuk.login, say: 'Buka aplikasi, lalu isi username. Bisa juga email atau nomor WhatsApp yang terdaftar.' },
      { shot: 'sandi', title: 'Isi kata sandi, lalu Login', caption: 'Pakai kata sandi awal dari pesan WhatsApp persetujuan.', tap: masuk.sandi, say: 'Isi kata sandi awal dari pesan WhatsApp persetujuan, lalu ketuk Login.' },
      { shot: 'ganti', title: 'Ganti kata sandi', caption: 'Minimal 8 karakter, berisi huruf dan angka. Jangan dibagikan ke siapa pun.', tap: masuk.ganti, say: 'Sekarang buat kata sandi baru. Minimal delapan karakter, berisi huruf dan angka. Jangan dibagikan ke siapa pun, ya. Lalu simpan.' },
      { shot: 'sesudah', title: 'Kamu sudah masuk', caption: 'Beranda terbuka. Lanjut nyalakan izin kamera dan lokasi.', done: true, say: 'Kamu sudah masuk! Satu lagi, nyalakan izin kamera dan lokasi.' },
      { shot: 'profil', title: 'Buka Profil, Pengaturan', caption: 'Pengaturan ada di bagian bawah halaman Profil.', tap: { x: 16, y: masuk.profil.y - 14, w: 358, h: 66 }, say: 'Buka Profil, lalu ketuk Pengaturan.' },
      { shot: 'pengaturan', title: 'Izin Kamera Dan Lokasi', caption: 'Ketuk menu Izin Kamera Dan Lokasi.', tap: { x: 16, y: masuk.pengaturan.y - 27, w: 358, h: 56 }, say: 'Pilih Izin Kamera Dan Lokasi.' },
      { shot: 'izin', title: 'Aktifkan keduanya', caption: 'Ketuk Aktifkan, lalu pilih Izinkan saat HP bertanya.', tap: masuk.izin, say: 'Ketuk Aktifkan Kamera dan Aktifkan Lokasi. Kalau HP bertanya, pilih Izinkan.' },
      { shot: 'izin-ok', title: 'Aplikasi siap dipakai', caption: 'Keduanya harus bertulisan Aktif.', done: true, say: 'Kalau keduanya sudah bertulisan Aktif, aplikasi siap dipakai.' },
    ],
    recap: ['Ganti kata sandi awal.', 'Jangan bagikan kata sandi.', 'Izinkan kamera dan lokasi.'],
    outro: ['Ingat tiga hal ini.', 'Ganti kata sandi awal.', 'Jangan bagikan kata sandi ke siapa pun.', 'Dan izinkan kamera serta lokasi.', closing],
  },
  {
    id: 'beranda', title: 'Mengenal Beranda', subtitle: 'Arti setiap kartu dan tombol.',
    intro: 'Halo, Mitra Cak Ed! Beranda itu layar yang paling sering kamu buka. Kita kenalan dengan isinya, yuk.',
    scenes: [
      { shot: 'utama', title: 'Saldo kamu', caption: 'Ketuk untuk membuka halaman Saldo.', look: beranda.saldo, say: 'Di kiri atas ada saldo kamu. Ketuk untuk membuka halaman Saldo.' },
      { shot: 'utama', title: 'Rating', caption: 'Nilai dari pelanggan. Ketuk untuk melihat rinciannya.', look: beranda.rating, say: 'Di sebelahnya ada rating, yaitu nilai dari pelanggan.' },
      { shot: 'utama', title: 'Lonceng informasi', caption: 'Titik merah berarti ada informasi yang belum dibaca.', tap: beranda.lonceng, say: 'Lalu lonceng. Kalau ada titik merah, berarti ada informasi baru. Ketuk untuk membacanya.' },
      { shot: 'informasi', title: 'Baca informasi Admin', caption: 'Buka satu per satu sampai tidak ada yang Belum Dibaca.', look: beranda.informasi, say: 'Baca semua informasi dari Admin, supaya tidak ketinggalan aturan baru.' },
      { shot: 'utama', title: 'Saklar Status', caption: 'Oranye berarti ON BID dan siap menerima order.', look: beranda.utama, say: 'Kartu ungu ini saklar status. Kalau oranye, kamu ON BID dan siap menerima order.' },
      { shot: 'utama', title: 'Order Aktif', caption: 'Order yang sedang kamu kerjakan muncul di sini.', look: beranda.order, say: 'Di bawahnya ada Order Aktif, tempat order yang sedang kamu kerjakan.' },
      { shot: 'utama', title: 'Hasil hari ini', caption: 'Jumlah order selesai dan omset kamu hari ini.', look: beranda.hari, say: 'Lalu jumlah order selesai dan omset kamu hari ini.' },
      { shot: 'antrian', title: 'Antrian Stay', caption: 'Urutan driver yang menunggu order. Posisimu bertanda Anda.', look: beranda.antrian, say: 'Antrian Stay menunjukkan urutan driver yang menunggu order. Posisi kamu bertanda Anda.' },
      { shot: 'utama', title: 'Menu bawah', caption: 'Beranda, Riwayat, Saldo, dan Profil. Tombol tambah untuk membuat order.', look: beranda.nav, say: 'Terakhir, menu bawah. Tombol tambah di tengah dipakai untuk membuat order sendiri.' },
    ],
    recap: ['Titik merah: ada informasi baru.', 'Saklar oranye: siap menerima order.', 'Antrian Stay: urutan kamu.'],
    outro: ['Gampang, kan?', 'Titik merah artinya ada informasi baru.', 'Saklar oranye artinya siap menerima order.', 'Dan Antrian Stay menunjukkan urutan kamu.', closing],
  },
  {
    id: 'order-baru', title: 'Membuat Order Sendiri', subtitle: 'Saat pelanggan pesan langsung ke kamu.',
    intro: 'Halo, Mitra Cak Ed! Ada pelanggan yang pesan langsung ke kamu? Catat ordernya lewat aplikasi. Begini caranya.',
    scenes: [
      { shot: 'beranda', title: 'Ketuk tombol tambah', caption: 'Tombol bulat ungu di tengah menu bawah.', tap: order.beranda, say: 'Ketuk tombol tambah di tengah menu bawah.' },
      { shot: 'layanan', title: 'Pilih layanan dan tarif', caption: 'Punya chat pelanggan? Tempel di kolom paling atas supaya terisi otomatis.', look: order.layanan, say: 'Pilih jenis layanan dan tipe tarifnya. Kalau punya chat pelanggan, tempel di kolom paling atas supaya isiannya terbantu.' },
      { shot: 'pelanggan', title: 'Isi data pelanggan', caption: 'Mulai dari nomor WhatsApp. Pelanggan lama langsung dikenali.', look: { x: 16, y: 62, w: 358, h: 205 }, say: 'Isi nomor WhatsApp pelanggan. Kalau sudah pernah pesan, namanya langsung ditemukan.' },
      { shot: 'tujuan', title: 'Isi alamat tujuan', caption: 'Pilih region tujuan dari daftar, karena ongkir mengikuti region ini.', look: { x: 16, y: 540, w: 358, h: 110 }, say: 'Isi alamat tujuan, lalu pilih regionnya dari daftar. Ongkir mengikuti region ini.' },
      { shot: 'outlet', title: 'Isi outlet', caption: 'Tulis alamat outlet dan region asalnya. Bisa tambah outlet lain.', look: { x: 28, y: 72, w: 334, h: 330 }, say: 'Isi juga alamat outlet dan region asalnya. Kalau belinya di beberapa tempat, tambah outlet lagi.' },
      { shot: 'proses', title: 'Ketuk PROSES ORDER', caption: 'Cek dulu tagihannya. Ongkir sudah dihitung otomatis.', tap: order.proses, say: 'Cek ongkir dan tagihannya. Sudah benar? Ketuk Proses Order.' },
      { shot: 'dibuat', title: 'Kirim invoice, buka order', caption: 'Kirim link lewat WhatsApp, karena link hanya ditampilkan sekali.', tap: order.dibuat, say: 'Order dibuat! Kirim dulu link invoicenya ke pelanggan, karena hanya ditampilkan sekali. Lalu ketuk Buka Order.' },
      { shot: 'detail', title: 'Kerjakan seperti biasa', caption: 'Langkahnya sama dengan order lain.', done: true, say: 'Selanjutnya, kerjakan seperti order biasa.' },
    ],
    recap: ['Nomor WhatsApp pelanggan harus benar.', 'Region tujuan menentukan ongkir.', 'Kirim link invoice sebelum lanjut.'],
    outro: ['Jadi, ingat ya.', 'Nomor WhatsApp pelanggan harus benar.', 'Region tujuan menentukan ongkir.', 'Dan kirim link invoice sebelum lanjut.', closing],
  },
  {
    id: 'riwayat', title: 'Melihat Riwayat Order', subtitle: 'Cari order lama dengan cepat.',
    intro: 'Halo, Mitra Cak Ed! Mau mengecek order yang sudah lewat? Semuanya tersimpan di menu Riwayat.',
    scenes: [
      { shot: 'beranda', title: 'Buka menu Riwayat', caption: 'Menu Riwayat ada di bagian bawah layar.', tap: { x: 82, y: 660, w: 64, h: 52 }, say: 'Ketuk menu Riwayat di bagian bawah.' },
      { shot: 'aktif', title: 'Tab Aktif', caption: 'Berisi order yang masih kamu kerjakan.', look: riwayat.aktif, say: 'Tab Aktif berisi order yang masih kamu kerjakan.' },
      { shot: 'aktif', title: 'Ketuk tab Riwayat', caption: 'Order yang sudah selesai atau batal ada di sini.', tap: riwayat.tab, say: 'Untuk order yang sudah lewat, ketuk tab Riwayat.' },
      { shot: 'selesai', title: 'Ketuk order untuk rinciannya', caption: 'Terlihat pelanggan, layanan, total, dan statusnya.', look: riwayat.selesai, say: 'Di sini terlihat nama pelanggan, layanan, total, dan statusnya. Ketuk salah satu untuk melihat rinciannya.' },
      { shot: 'filter', title: 'Ketuk Filter', caption: 'Riwayat sudah panjang? Saring supaya cepat ketemu.', tap: riwayat.filter, say: 'Riwayatnya sudah panjang? Ketuk Filter.' },
      { shot: 'filter-buka', title: 'Pilih tanggal dan layanan', caption: 'Ketuk Hapus Filter untuk menampilkan semuanya lagi.', look: { x: 8, y: 172, w: 374, h: 186 }, say: 'Pilih tanggal dan layanannya. Mau lihat semuanya lagi? Ketuk Hapus Filter.' },
    ],
    recap: ['Aktif: order yang sedang jalan.', 'Riwayat: order yang sudah lewat.', 'Pakai filter supaya cepat ketemu.'],
    outro: ['Jadi, ingat ya.', 'Aktif untuk order yang sedang jalan.', 'Riwayat untuk order yang sudah lewat.', 'Dan pakai filter supaya cepat ketemu.', closing],
  },
  {
    id: 'profil', title: 'Ubah Data dan Resign', subtitle: 'Semua ada di menu Profil.',
    intro: 'Halo, Mitra Cak Ed! Pindah alamat, ganti rekening, atau mau berhenti? Semuanya diajukan lewat menu Profil.',
    scenes: [
      { shot: 'profil', title: 'Buka Data Driver', caption: 'Buka menu Profil, lalu ketuk Data Driver.', tap: profil.profil, say: 'Buka menu Profil, lalu ketuk Data Driver.' },
      { shot: 'data', title: 'Ketuk Ajukan Perubahan', caption: 'Tombolnya ada di bagian bawah data kamu.', tap: profil.data, say: 'Geser ke bawah, lalu ketuk Ajukan Perubahan.' },
      { shot: 'ubah', title: 'Ubah yang perlu saja', caption: 'Hanya isian yang kamu ubah yang dikirim ke Admin.', look: profil.ubah, say: 'Ubah bagian yang perlu saja, misalnya alamat. Yang tidak diubah biarkan.' },
      { shot: 'kirim', title: 'Kirim Ke Admin', caption: 'STNK diperbarui? Unggah fotonya sekalian.', tap: profil.kirim, say: 'Lalu ketuk Kirim Ke Admin.' },
      { shot: 'menunggu', title: 'Tunggu persetujuan', caption: 'Data lama tetap berlaku sampai Admin menyetujui.', look: profil.menunggu, say: 'Data lama tetap berlaku sampai Admin menyetujui.' },
      { shot: 'pengaturan', title: 'Mau resign?', caption: 'Dari Profil, ketuk Pengaturan.', tap: profil.pengaturan, say: 'Kalau mau berhenti, dari Profil ketuk Pengaturan.' },
      { shot: 'resign', title: 'Resign Dan Refund Saldo', caption: 'Menu ini ada di paling bawah.', tap: { x: 16, y: 562, w: 358, h: 58 }, say: 'Pilih Resign Dan Refund Saldo di paling bawah.' },
      { shot: 'resign-isi', title: 'Ketuk Ajukan Resign', caption: 'Selesaikan dulu order yang masih berjalan.', tap: profil['resign-isi'], say: 'Ketuk Ajukan Resign Dan Refund Saldo.' },
      { shot: 'resign-form', title: 'Baca dulu, lalu ajukan', caption: 'Saldo dicairkan ke rekening setelah diverifikasi. Kamu otomatis OFF BID.', look: { x: 16, y: 172, w: 358, h: 146 }, say: 'Baca keterangannya. Saldo dicairkan ke rekening kamu setelah diverifikasi, dan kamu otomatis OFF BID. Sebelum diproses, pengajuan masih bisa dibatalkan.' },
    ],
    recap: ['Perubahan data menunggu persetujuan Admin.', 'Pastikan rekening benar sebelum resign.', 'Pengajuan bisa dibatalkan sebelum diproses.'],
    outro: ['Yang perlu diingat.', 'Perubahan data menunggu persetujuan Admin.', 'Pastikan rekening benar sebelum resign.', 'Dan pengajuan bisa dibatalkan sebelum diproses.', closing],
  },
  {
    id: 'klasemen', title: 'Klasemen dan Driver Gacor', subtitle: 'Kejar hadiah bulanan dan lencana emas.',
    intro: 'Halo, Mitra Cak Ed! Rajin narik ada hadiahnya, lho. Kita bahas klasemen bulanan dan driver Gacor.',
    scenes: [
      { shot: 'saldo', title: 'Buka Klasemen Bulanan', caption: 'Tombolnya ada di menu Saldo.', tap: klasemen.saldo, say: 'Buka menu Saldo, lalu ketuk Klasemen Bulanan.' },
      { shot: 'papan', title: 'Lihat peringkatmu', caption: 'Dihitung dari order selesai dan ongkir bagianmu. Posisimu bertanda Anda.', look: klasemen.papan, say: 'Peringkat dihitung dari order selesai dan ongkir bagian kamu. Driver Training dan driver Gacor tidak ikut klasemen.' },
      { shot: 'hadiah', title: 'Ketuk Klaim Hadiah', caption: 'Buka tab Hadiah Saya dan perhatikan Batas Klaim.', tap: klasemen.hadiah, say: 'Kalau menang, buka tab Hadiah Saya, lalu ketuk Klaim Hadiah. Perhatikan batas waktunya, ya.' },
      { shot: 'klaim', title: 'Pilih cara menerima', caption: 'Tambah Ke Saldo atau Transfer Ke Rekening, lalu Kirim Klaim.', tap: klasemen.klaim, say: 'Pilih hadiahnya masuk saldo atau ditransfer ke rekening, lalu ketuk Kirim Klaim.' },
      { shot: 'klaim-ok', title: 'Tunggu verifikasi', caption: 'Hadiah masuk setelah Admin Keuangan memeriksa.', look: klasemen['klaim-ok'], say: 'Hadiah masuk setelah Admin Keuangan memeriksanya.' },
      { shot: 'gacor', title: 'Driver Gacor', caption: 'Nama emas dan lencana untuk driver pilihan. Order ditawarkan lebih dulu.', done: true, look: klasemen.gacor, say: 'Nah, kalau namanya berwarna emas, itu driver Gacor. Driver pilihan yang ditawari order lebih dulu.' },
    ],
    recap: ['Selesaikan order sebanyak mungkin.', 'Klaim hadiah sebelum batas waktu.', 'Jaga rating, jangan sering batal.'],
    outro: ['Supaya peluangmu besar.', 'Selesaikan order sebanyak mungkin.', 'Klaim hadiah sebelum batas waktunya.', 'Dan jaga rating, jangan sering batal.', closing],
  },
  {
    id: 'izin', title: 'Cara Mengajukan Izin', subtitle: 'Untuk sakit, musibah, atau acara keluarga.',
    intro: 'Halo, Mitra Cak Ed! Lagi sakit, kena musibah, atau ada acara keluarga? Ajukan izin lewat aplikasi, ya.',
    scenes: [
      { shot: 'profil', title: 'Buka Profil, ketuk Izin', caption: 'Menu Izin ada di halaman Profil.', tap: izin.profil, say: 'Buka menu Profil, lalu ketuk Izin.' },
      { shot: 'halaman', title: 'Ketuk Ajukan Izin', caption: 'Izin yang pernah diajukan tampil di bawahnya.', tap: izin.halaman, say: 'Ketuk Ajukan Izin.' },
      { shot: 'alasan', title: 'Pilih alasan', caption: 'Acara Keluarga, Sakit, atau Musibah.', look: { x: 16, y: izin.alasan.y, w: 358, h: 48 }, say: 'Pilih alasannya. Ada Acara Keluarga, Sakit, dan Musibah.' },
      { shot: 'hari', title: 'Isi tanggal dan jumlah hari', caption: 'Izin 1 hari hanya bila jatah libur minggu ini sudah dipakai.', look: { x: 16, y: izin.hari.y - 180, w: 358, h: 230 }, say: 'Isi tanggal mulai dan berapa hari. Izin satu hari hanya bisa kalau jatah libur minggu ini sudah dipakai.' },
      { shot: 'keterangan', title: 'Tulis keterangan', caption: 'Singkat dan jelas, supaya cepat diperiksa.', look: { x: 16, y: 556, w: 358, h: 68 }, say: 'Tulis keterangan singkat supaya Admin cepat memahami.' },
      { shot: 'foto', title: 'Ambil foto bukti', caption: 'Langsung dari kamera. Foto dari galeri tidak diterima.', tap: izin.foto, say: 'Ambil foto buktinya langsung dari kamera, misalnya surat dokter.' },
      { shot: 'simpan', title: 'Simpan Foto Ini', caption: 'Bisa menambahkan sampai 3 foto.', tap: izin.simpan, say: 'Sudah jelas? Ketuk Simpan Foto Ini. Kamu bisa menambah sampai tiga foto.' },
      { shot: 'ajukan', title: 'Ketuk Ajukan Izin', caption: 'Cek lagi semua isian, lalu kirim.', tap: izin.ajukan, say: 'Terakhir, ketuk Ajukan Izin.' },
      { shot: 'status', title: 'Tunggu verifikasi', caption: 'Status izin bisa dipantau di Riwayat Izin.', done: true, look: izin.status, say: 'Izin terkirim. Pantau statusnya di Riwayat Izin.' },
    ],
    recap: ['Ajukan sebelum tanggal izin dimulai.', 'Foto bukti langsung dari kamera.', 'Izin berlaku setelah disetujui Admin.'],
    outro: ['Jadi, ingat ya.', 'Usahakan ajukan sebelum tanggal izinnya.', 'Foto bukti langsung dari kamera.', 'Dan tunggu sampai disetujui Admin.', closing],
  },
  {
    id: 'masalah', title: 'Kalau Ada Masalah', subtitle: 'Yang bisa dicek sendiri sebelum tanya Admin.',
    intro: 'Halo, Mitra Cak Ed! Aplikasi terasa bermasalah? Tenang, coba cek beberapa hal ini dulu.',
    scenes: [
      { shot: 'offline', title: 'Tidak ada internet', caption: 'Yang kamu input tersimpan di HP dan terkirim otomatis saat tersambung lagi.', look: { x: 0, y: 0, w: 390, h: 76 }, say: 'Muncul tulisan tidak ada koneksi? Jangan panik. Yang kamu input tersimpan di HP dan terkirim otomatis saat tersambung lagi.' },
      { shot: 'profil', title: 'Notifikasi tidak bunyi', caption: 'Buka Profil, lalu ketuk Pengaturan.', tap: masalah.profil, say: 'Order masuk tapi HP tidak bunyi? Buka Profil, lalu ketuk Pengaturan.' },
      { shot: 'pengaturan', title: 'Cek Notifikasi Push', caption: 'Pastikan notifikasi aktif, dan izin notifikasi di HP juga menyala.', tap: { x: 16, y: 78, w: 358, h: 54 }, say: 'Ketuk Notifikasi Push dan pastikan aktif.' },
      { shot: 'pengaturan', title: 'Kamera atau lokasi gagal', caption: 'Cek menu Izin Kamera Dan Lokasi. Keduanya harus Aktif.', look: { x: 16, y: 584, w: 358, h: 56 }, say: 'Kalau kamera atau lokasi yang gagal, cek Izin Kamera Dan Lokasi. Keduanya harus aktif.' },
      { shot: 'panduan', title: 'Cari di Panduan Dan FAQ', caption: 'Menu ini ada di halaman Profil.', look: masalah.panduan, say: 'Masih bingung? Di halaman Profil ada Panduan dan FAQ.' },
      { shot: 'cari', title: 'Ketik kata kuncinya', caption: 'Misalnya saldo, absen, atau order.', look: { x: 16, y: 244, w: 358, h: 48 }, say: 'Ketik kata kuncinya, misalnya saldo, lalu pilih jawabannya.' },
    ],
    recap: ['Kirim kode order ke Admin.', 'Tulis jam kejadiannya.', 'Sertakan tangkapan layar.'],
    outro: ['Belum beres juga? Hubungi Admin.', 'Kirim kode ordernya.', 'Tulis jam kejadiannya.', 'Dan sertakan tangkapan layar.', 'Dengan begitu, Admin bisa cepat membantu. Semangat narik!'],
  },
];
