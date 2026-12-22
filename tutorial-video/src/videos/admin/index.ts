import type { Box, Scene, Video } from '../../Tutorial';
import voices from '../voices.json';
import dashboardD from './dashboard.desktop.json';
import dashboardH from './dashboard.hp.json';
import orderD from './order-manual.desktop.json';
import orderH from './order-manual.hp.json';
import tugasD from './tugaskan.desktop.json';
import tugasH from './tugaskan.hp.json';
import ubahD from './ubah-batal.desktop.json';
import ubahH from './ubah-batal.hp.json';
import verifD from './verifikasi-driver.desktop.json';
import verifH from './verifikasi-driver.hp.json';
import dataD from './data-driver.desktop.json';
import dataH from './data-driver.hp.json';
import performaD from './performa.desktop.json';
import performaH from './performa.hp.json';
import uangD from './uang-masuk.desktop.json';
import uangH from './uang-masuk.hp.json';
import tutupD from './tutup-hari.desktop.json';
import tutupH from './tutup-hari.hp.json';
import outletD from './outlet.desktop.json';
import outletH from './outlet.hp.json';
import bantuanD from './bantuan.desktop.json';
import bantuanH from './bantuan.hp.json';
import aturD from './pengaturan.desktop.json';
import aturH from './pengaturan.hp.json';

export type Mode = 'desktop' | 'hp';
/** `act`: tap = diketuk, look = disorot, done = berhasil, none = tanpa sorotan. Kotaknya diambil dari hasil rekam tiap ukuran layar. */
type Step = { shot: string; act: 'tap' | 'look' | 'done' | 'none'; title: string; caption: string; say: string };
/** Satu naskah dan satu narasi per topik, dipakai versi desktop dan HP. */
export type AdminScript = { id: string; flow: string; title: string; subtitle: string; intro: string; steps: Step[]; recap: string[]; outro: string[]; boxes: Record<Mode, Partial<Record<string, Box>>> };

const closing = 'Masih bingung? Tanya Owner atau sesama Admin. Semangat bertugas!';

export const adminScripts: AdminScript[] = [
  {
    id: 'admin-dashboard', flow: 'dashboard', boxes: { desktop: dashboardD, hp: dashboardH },
    title: 'Mengenal Dashboard dan Live Tracking', subtitle: 'Pantau order dan driver dari satu halaman.',
    intro: 'Halo, tim Admin Cak Ed! Yuk, kenalan dengan Dashboard, tempat kamu memantau order dan driver setiap hari.',
    steps: [
      { shot: 'angka', act: 'look', title: 'Baca angka hari ini', caption: 'Order hari ini, driver ON BID, dan order selesai ada di paling atas.', say: 'Paling atas ada angka hari ini: jumlah order, driver yang ON BID, dan order yang sudah selesai.' },
      { shot: 'perhatian', act: 'look', title: 'Cek Perlu Perhatian', caption: 'Semua yang menunggu kamu terkumpul di sini. Ketuk untuk membukanya.', say: 'Lalu lihat Perlu Perhatian. Semua yang menunggu kamu terkumpul di sini, tinggal ketuk untuk membukanya.' },
      { shot: 'terbaru', act: 'tap', title: 'Saring order terbaru', caption: 'Ketuk Menunggu Admin untuk melihat order yang belum punya driver.', say: 'Di Order Terbaru, ketuk Menunggu Admin untuk melihat order yang belum punya driver.' },
      { shot: 'tab-peta', act: 'tap', title: 'Buka Peta Live', caption: 'Pilih bagian Peta Live di Dashboard.', say: 'Mau tahu posisi driver? Buka bagian Peta Live.' },
      { shot: 'antrean', act: 'look', title: 'Lihat antrean STAY', caption: 'Driver yang paling lama menunggu ada di urutan atas.', say: 'Di sini ada juga antrean stay. Driver yang paling lama menunggu ada di urutan atas.' },
      { shot: 'lonceng', act: 'tap', title: 'Ketuk lonceng', caption: 'Angka di lonceng berarti ada kabar baru.', say: 'Kalau ada angka di lonceng, berarti ada kabar baru. Ketuk saja.' },
      { shot: 'kabar', act: 'none', title: 'Baca kabarnya', caption: 'Bisa disaring: Driver, Customer, atau Merchant.', say: 'Kabarnya langsung muncul, dan bisa kamu saring per driver, customer, atau merchant.' },
    ],
    recap: ['Mulai dari Perlu Perhatian.', 'Pantau driver di Peta Live.', 'Cek lonceng secara berkala.'],
    outro: ['Ingat, ya.', 'Mulai dari Perlu Perhatian.', 'Pantau driver di Peta Live.', 'Dan cek lonceng secara berkala.', closing],
  },
  {
    id: 'admin-order-manual', flow: 'order-manual', boxes: { desktop: orderD, hp: { ...orderH, tujuan: { ...orderH.tujuan, h: 70 } } },
    title: 'Membuat Order Manual dan Cek Ongkir', subtitle: 'Untuk pelanggan yang pesan lewat chat WhatsApp.',
    intro: 'Halo, tim Admin Cak Ed! Ada pelanggan pesan lewat WhatsApp? Yuk, kita catat lewat Order Manual.',
    steps: [
      { shot: 'tombol', act: 'tap', title: 'Ketuk Order Manual', caption: 'Tombol bertanda plus ini ada di bagian atas layar.', say: 'Ketuk tombol Order Manual, yang bertanda plus di bagian atas.' },
      { shot: 'pelanggan', act: 'look', title: 'Isi layanan dan pelanggan', caption: 'Pilih jenis layanan, lalu isi nomor WhatsApp dan nama pelanggan.', say: 'Pilih jenis layanannya, lalu isi nomor WhatsApp dan nama pelanggan.' },
      { shot: 'tujuan', act: 'look', title: 'Isi alamat dan region', caption: 'Ongkir dihitung dari Region Tujuan, jadi pastikan benar.', say: 'Isi alamat dan region tujuan. Pastikan benar, karena ongkir dihitung dari region ini.' },
      { shot: 'proses', act: 'tap', title: 'Ketuk PROSES ORDER', caption: 'Cek dulu ongkos kirim dan total tagihan di ringkasan.', say: 'Cek ringkasan tagihannya. Kalau sudah cocok, ketuk Proses Order.' },
      { shot: 'dibuat', act: 'tap', title: 'Kirim invoice', caption: 'Ketuk Kirim Via WhatsApp supaya pelanggan menerima link invoice.', say: 'Order jadi! Kirim link invoice ke pelanggan lewat tombol Kirim Via WhatsApp.' },
      { shot: 'menu-cek', act: 'tap', title: 'Cuma mau cek ongkir?', caption: 'Buka menu Order, lalu pilih Cek Ongkir.', say: 'Kalau pelanggan cuma tanya ongkir, buka menu Order, lalu Cek Ongkir.' },
      { shot: 'hasil-cek', act: 'look', title: 'Lihat hasilnya', caption: 'Pilih region tujuan, totalnya langsung muncul. Tidak ada order yang dibuat.', say: 'Pilih region tujuan, dan totalnya langsung muncul tanpa membuat order.' },
    ],
    recap: ['Pastikan region tujuan benar.', 'Kirim link invoice ke pelanggan.', 'Pakai Cek Ongkir untuk tanya harga.'],
    outro: ['Ingat, ya.', 'Pastikan region tujuan benar.', 'Kirim link invoice ke pelanggan.', 'Dan pakai Cek Ongkir kalau cuma tanya harga.', closing],
  },
  {
    id: 'admin-tugaskan', flow: 'tugaskan', boxes: { desktop: tugasD, hp: tugasH },
    title: 'Cara Menugaskan Driver', subtitle: 'Order yang menunggu, langsung dapat driver.',
    intro: 'Halo, tim Admin Cak Ed! Kalau ada order yang menunggu, begini cara menugaskan driver.',
    steps: [
      { shot: 'daftar', act: 'tap', title: 'Buka detail order', caption: 'Di menu Order, cari yang berstatus Menunggu Admin, lalu ketuk Detail.', say: 'Buka menu Order. Cari order yang Menunggu Admin, lalu ketuk Detail.' },
      { shot: 'tombol', act: 'tap', title: 'Ketuk Tugaskan Driver', caption: 'Tombolnya ada di kotak Tindakan Admin.', say: 'Di Tindakan Admin, ketuk Tugaskan Driver.' },
      { shot: 'pilih', act: 'look', title: 'Pilih drivernya', caption: 'Tulisan Siap berarti sedang STAY. Sedang Jalan berarti masih mengantar order lain.', say: 'Pilih drivernya. Tulisan Siap berarti sedang stay, sedangkan Sedang Jalan berarti masih mengantar order lain.' },
      { shot: 'kirim', act: 'tap', title: 'Ketuk Tugaskan', caption: 'Cek nama driver sekali lagi sebelum mengetuk.', say: 'Cek namanya sekali lagi, lalu ketuk Tugaskan.' },
      { shot: 'berhasil', act: 'done', title: 'Driver ditugaskan', caption: 'Status order berubah menjadi Order Diterima.', say: 'Beres! Status ordernya berubah menjadi Order Diterima.' },
      { shot: 'riwayat', act: 'look', title: 'Pantau riwayatnya', caption: 'Setiap perubahan status tercatat di Riwayat, lengkap dengan jamnya.', say: 'Perjalanannya bisa kamu pantau di Riwayat, lengkap dengan jamnya.' },
      { shot: 'antrean', act: 'look', title: 'Antrean ikut berubah', caption: 'Driver yang ditugaskan keluar dari antrean STAY.', say: 'Di Live Tracking, driver yang kamu tugaskan otomatis keluar dari antrean stay.' },
    ],
    recap: ['Utamakan driver yang paling lama STAY.', 'Cek nama sebelum menugaskan.', 'Pantau lewat Riwayat order.'],
    outro: ['Ingat, ya.', 'Utamakan driver yang paling lama stay.', 'Cek namanya sebelum menugaskan.', 'Dan pantau lewat riwayat order.', closing],
  },
  {
    id: 'admin-ubah-batal', flow: 'ubah-batal', boxes: { desktop: ubahD, hp: ubahH },
    title: 'Mengubah dan Membatalkan Order', subtitle: 'Alamat salah atau pelanggan batal? Begini caranya.',
    intro: 'Halo, tim Admin Cak Ed! Alamat salah tulis, atau pelanggan batal pesan? Tenang, begini caranya.',
    steps: [
      { shot: 'daftar', act: 'tap', title: 'Buka detail order', caption: 'Cari ordernya di menu Order, lalu ketuk Detail.', say: 'Cari ordernya di menu Order, lalu ketuk Detail.' },
      { shot: 'koreksi', act: 'tap', title: 'Ketuk Koreksi Data Order', caption: 'Untuk memperbaiki nama, alamat, barang, atau catatan.', say: 'Untuk memperbaiki nama, alamat, atau catatan, ketuk Koreksi Data Order.' },
      { shot: 'isi', act: 'look', title: 'Perbaiki datanya', caption: 'Ubah kolom yang salah saja.', say: 'Ubah kolom yang salah saja.' },
      { shot: 'simpan', act: 'tap', title: 'Simpan Koreksi', caption: 'Tulis alasan koreksinya dulu. Alasan wajib diisi.', say: 'Tulis alasannya, karena wajib diisi, lalu ketuk Simpan Koreksi.' },
      { shot: 'batal', act: 'tap', title: 'Mau membatalkan?', caption: 'Dari detail order yang sama, ketuk Batalkan Order.', say: 'Kalau pelanggan batal, dari detail order yang sama, ketuk Batalkan Order.' },
      { shot: 'alasan-batal', act: 'look', title: 'Pilih alasan yang tepat', caption: 'Alasan Lokasi tidak ditemukan menagih pelanggan 100% ongkir.', say: 'Pilih alasan yang tepat. Hati-hati, alasan lokasi tidak ditemukan menagih pelanggan seratus persen ongkir.' },
      { shot: 'dibatalkan', act: 'done', title: 'Order dibatalkan', caption: 'Ordernya pindah ke bagian Dibatalkan dan tidak bisa dikembalikan.', say: 'Selesai. Ordernya pindah ke bagian Dibatalkan, dan tidak bisa dikembalikan lagi.' },
    ],
    recap: ['Salah data? Cukup koreksi.', 'Alasan selalu wajib diisi.', 'Pembatalan tidak bisa dikembalikan.'],
    outro: ['Ingat, ya.', 'Kalau cuma salah data, cukup dikoreksi.', 'Alasan selalu wajib diisi.', 'Dan order yang batal tidak bisa dikembalikan.', closing],
  },
  {
    id: 'admin-verifikasi-driver', flow: 'verifikasi-driver', boxes: { desktop: verifD, hp: verifH },
    title: 'Verifikasi Pendaftaran Driver', subtitle: 'Dari cek dokumen, interview, sampai akun jadi.',
    intro: 'Halo, tim Admin Cak Ed! Ada calon driver mendaftar? Yuk, kita proses dari cek dokumen sampai akunnya jadi.',
    steps: [
      { shot: 'daftar', act: 'tap', title: 'Ketuk Tinjau', caption: 'Buka menu Driver, Verifikasi Pendaftaran, lalu pilih pendaftarnya.', say: 'Buka menu Driver, lalu Verifikasi Pendaftaran. Pilih pendaftarnya, dan ketuk Tinjau.' },
      { shot: 'dokumen', act: 'look', title: 'Periksa dokumennya', caption: 'Cocokkan selfie, SIM, STNK, KTP, dan foto motor.', say: 'Periksa dokumennya. Cocokkan selfie, SIM, STNK, KTP, dan foto motornya.' },
      { shot: 'undang', act: 'tap', title: 'Kirim undangan interview', caption: 'Isi tanggal dan jam dulu. Undangannya dikirim lewat WhatsApp.', say: 'Isi tanggal dan jam interview, lalu kirim undangannya. Pendaftar menerimanya lewat WhatsApp.' },
      { shot: 'nama-stay', act: 'look', title: 'Isi Nama Stay', caption: 'Dipakai untuk masuk aplikasi dan tampil di antrean STAY.', say: 'Kalau sudah lolos interview, buka lagi datanya. Isi Nama Stay, yang dipakai driver untuk masuk aplikasi.' },
      { shot: 'mulai', act: 'look', title: 'Pilih status awal', caption: 'Training untuk tahap awal, atau Aktif Langsung. Keduanya bisa bekerja.', say: 'Pilih status awalnya, Training atau Aktif Langsung. Dua-duanya sudah bisa bekerja.' },
      { shot: 'setujui', act: 'tap', title: 'Setujui dan buat akun', caption: 'Kalau tidak cocok, ketuk Tolak Pendaftaran dan tulis alasannya.', say: 'Terakhir, ketuk Setujui Dan Buat Akun Driver. Kalau tidak cocok, pilih Tolak dan tulis alasannya.' },
      { shot: 'selesai', act: 'done', title: 'Akun driver jadi', caption: 'Password awal dibuat otomatis dan dikirim lewat WhatsApp.', say: 'Akunnya jadi! Password awal dikirim otomatis lewat WhatsApp.' },
    ],
    recap: ['Cocokkan semua dokumen.', 'Undang interview dulu.', 'Pilih status awal yang sesuai.'],
    outro: ['Ingat, ya.', 'Cocokkan semua dokumennya.', 'Undang interview dulu.', 'Dan pilih status awal yang sesuai.', closing],
  },
  {
    id: 'admin-data-driver', flow: 'data-driver', boxes: { desktop: dataD, hp: dataH },
    title: 'Data Driver, Absensi, dan Izin', subtitle: 'Cek driver, bukti absen, dan pengajuan izin.',
    intro: 'Halo, tim Admin Cak Ed! Kali ini kita lihat data driver, absensinya, dan cara memproses izin.',
    steps: [
      { shot: 'daftar', act: 'look', title: 'Buka Data Driver', caption: 'Cari drivernya, lalu ketuk Detail.', say: 'Di Data Driver, cari nama drivernya, lalu ketuk Detail.' },
      { shot: 'detail', act: 'none', title: 'Lihat profil lengkapnya', caption: 'Kontak, area, kendaraan, dan dokumen ada di satu halaman.', say: 'Kontak, area, kendaraan, sampai dokumennya, semua ada di satu halaman.' },
      { shot: 'absensi', act: 'look', title: 'Cek Riwayat Absensi', caption: 'Lihat jam masuk, selfie, dan apakah drivernya berjaket.', say: 'Di Riwayat Absensi, kamu bisa melihat jam masuk, selfie, dan apakah drivernya berjaket.' },
      { shot: 'izin', act: 'tap', title: 'Ketuk Verifikasi', caption: 'Pengajuan ada di Izin Driver. Yang bisa memproses: HRD, Keuangan, dan Owner.', say: 'Pengajuan izin ada di Izin Driver. HRD, Keuangan, dan Owner bisa mengetuk Verifikasi.' },
      { shot: 'potongan', act: 'look', title: 'Pilih potongannya', caption: 'Centang hanya potongan yang tetap dibayar driver di hari izin.', say: 'Centang potongan yang tetap dibayar driver selama izin. Yang tidak dicentang tidak dipotong.' },
      { shot: 'setujui', act: 'tap', title: 'Ketuk Setujui Izin', caption: 'Kalau ditolak, catatan wajib diisi.', say: 'Kalau buktinya sesuai, ketuk Setujui Izin. Kalau ditolak, catatannya wajib diisi.' },
      { shot: 'selesai', act: 'done', title: 'Izin disetujui', caption: 'Pengajuannya pindah ke bagian Disetujui.', say: 'Izin disetujui, dan pengajuannya pindah ke bagian Disetujui.' },
    ],
    recap: ['Cek selfie dan jaket di absensi.', 'Lihat bukti sebelum menyetujui izin.', 'Tentukan potongan dengan teliti.'],
    outro: ['Ingat, ya.', 'Cek selfie dan jaket di absensi.', 'Lihat buktinya sebelum menyetujui izin.', 'Dan tentukan potongannya dengan teliti.', closing],
  },
  {
    id: 'admin-performa', flow: 'performa', boxes: { desktop: performaD, hp: performaH },
    title: 'Rating, Gacor, dan Klasemen', subtitle: 'Pantau kualitas driver dan hadiah bulanannya.',
    intro: 'Halo, tim Admin Cak Ed! Yuk, lihat cara memantau kualitas driver lewat rating, Gacor, dan klasemen.',
    steps: [
      { shot: 'rating', act: 'look', title: 'Buka Rating Driver', caption: 'Skor baru muncul setelah driver menyelesaikan 50 order.', say: 'Mulai dari Rating Driver. Skornya baru muncul setelah driver menyelesaikan lima puluh order.' },
      { shot: 'ulasan', act: 'look', title: 'Baca Ulasan Pelanggan', caption: 'Ulasan yang tidak pantas bisa kamu sembunyikan.', say: 'Di Ulasan Pelanggan, baca komentar mereka. Ulasan yang tidak pantas bisa kamu sembunyikan.' },
      { shot: 'gacor', act: 'look', title: 'Lihat Driver Gacor', caption: 'Driver pilihan yang ditawari order lebih dulu.', say: 'Lanjut ke Gacor, yaitu driver pilihan yang ditawari order lebih dulu.' },
      { shot: 'rekomendasi', act: 'tap', title: 'Cek Rekomendasi', caption: 'Ketuk Terima untuk menjadikannya Gacor, atau Abaikan.', say: 'Di Rekomendasi ada calon berikutnya. Ketuk Terima, atau Abaikan kalau belum cocok.' },
      { shot: 'klasemen', act: 'look', title: 'Pantau Klasemen', caption: 'Juara order dan ongkir terbanyak, ditutup otomatis tiap tanggal 1.', say: 'Di Klasemen, terlihat juara order dan ongkir terbanyak. Bulannya ditutup otomatis setiap tanggal satu.' },
      { shot: 'klaim', act: 'tap', title: 'Proses klaim hadiah', caption: 'Buka Klaim Hadiah, lalu ketuk Verifikasi pada pemenangnya.', say: 'Kalau pemenang mengklaim hadiah, buka Klaim Hadiah, lalu ketuk Verifikasi.' },
      { shot: 'bayar', act: 'tap', title: 'Tambahkan Ke Saldo', caption: 'Hadiahnya langsung masuk ke saldo driver.', say: 'Ketuk Tambahkan Ke Saldo, dan hadiahnya langsung masuk ke saldo driver.' },
    ],
    recap: ['Baca ulasan pelanggan rutin.', 'Cek rekomendasi Gacor.', 'Proses klaim hadiah tepat waktu.'],
    outro: ['Ingat, ya.', 'Baca ulasan pelanggan secara rutin.', 'Cek rekomendasi Gacor.', 'Dan proses klaim hadiah tepat waktu.', closing],
  },
  {
    id: 'admin-uang', flow: 'uang-masuk', boxes: { desktop: { ...uangD, bukti: { x: 816, y: 177, w: 452, h: 412 } }, hp: { ...uangH, bukti: { x: 16, y: 150, w: 358, h: 338 } } },
    title: 'Verifikasi Top Up, Klaim TF, dan Refund', subtitle: 'Khusus Admin Keuangan dan Owner.',
    intro: 'Halo, tim Keuangan Cak Ed! Yuk, belajar memproses top up, klaim TF, dan refund dengan aman.',
    steps: [
      { shot: 'topup', act: 'tap', title: 'Buka Top-up Saldo', caption: 'Di menu Keuangan, pilih driver yang menunggu, lalu ketuk Tinjau.', say: 'Di menu Keuangan, buka Top-up Saldo. Pilih driver yang menunggu, lalu ketuk Tinjau.' },
      { shot: 'bukti', act: 'look', title: 'Cek mutasi rekening', caption: 'Pastikan dananya benar-benar masuk. Jangan hanya melihat foto bukti.', say: 'Lihat buktinya, lalu cocokkan dengan mutasi rekening. Pastikan dananya benar-benar masuk.' },
      { shot: 'verifikasi', act: 'tap', title: 'Ketuk Verifikasi Top-up', caption: 'Saldo driver langsung bertambah. Kalau diminta, masukkan PIN kamu.', say: 'Kalau cocok, ketuk Verifikasi Top-up. Kalau diminta, masukkan PIN kamu.' },
      { shot: 'klaim', act: 'tap', title: 'Proses klaim TF', caption: 'Buka Klaim Transfer, lalu ketuk Proses.', say: 'Untuk klaim TF, buka Klaim Transfer, lalu ketuk Proses.' },
      { shot: 'dibayar', act: 'tap', title: 'Tandai Sudah Dibayar', caption: 'Transfer dulu ke driver, pilih rekening penerima, lalu unggah buktinya.', say: 'Transfer dulu ke rekening driver, unggah buktinya, baru ketuk Tandai Sudah Dibayar.' },
      { shot: 'klaim-ok', act: 'done', title: 'Klaim selesai', caption: 'Klaimnya pindah ke bagian Sudah Dibayar.', say: 'Klaim selesai, dan pindah ke bagian Sudah Dibayar.' },
      { shot: 'refund-setuju', act: 'look', title: 'Refund driver resign', caption: 'Kirim sisa saldonya dan unggah bukti. Menyetujui langsung menonaktifkan akunnya.', say: 'Terakhir, refund driver yang resign. Kirim sisa saldonya dulu. Begitu kamu setujui, akunnya langsung nonaktif.' },
    ],
    recap: ['Cocokkan dengan mutasi rekening.', 'Transfer dulu, baru tandai dibayar.', 'Refund menonaktifkan akun driver.'],
    outro: ['Ingat, ya.', 'Selalu cocokkan dengan mutasi rekening.', 'Transfer dulu, baru tandai dibayar.', 'Dan refund langsung menonaktifkan akun driver.', closing],
  },
  {
    id: 'admin-tutup-hari', flow: 'tutup-hari', boxes: { desktop: tutupD, hp: tutupH },
    title: 'Tutup Hari, Mutasi, dan Laporan', subtitle: 'Khusus Admin Keuangan dan Owner.',
    intro: 'Halo, tim Keuangan Cak Ed! Kali ini kita lihat mutasi saldo, tutup hari, dan laporan.',
    steps: [
      { shot: 'mutasi', act: 'look', title: 'Riwayat Saldo Driver', caption: 'Semua uang masuk dan keluar dari saldo driver tercatat di sini.', say: 'Di Riwayat Saldo Driver, semua uang masuk dan keluar dari saldo driver tercatat.' },
      { shot: 'saldo', act: 'tap', title: 'Lihat satu driver', caption: 'Buka Saldo Driver, lalu ketuk Mutasi pada namanya.', say: 'Mau melihat satu driver saja? Buka Saldo Driver, lalu ketuk Mutasi.' },
      { shot: 'penyesuaian', act: 'look', title: 'Penyesuaian Saldo', caption: 'Pakai hanya untuk memperbaiki kesalahan, dengan alasan yang jelas.', say: 'Ada Penyesuaian Saldo di sini. Pakai hanya untuk memperbaiki kesalahan, dengan alasan yang jelas.' },
      { shot: 'tutup', act: 'look', title: 'Tutup hari itu otomatis', caption: 'Setiap pukul 23.59 sistem memotong iuran dan denda, lalu menambah reward.', say: 'Tutup hari berjalan otomatis setiap pukul dua tiga lima sembilan. Tombol ini hanya untuk keadaan darurat.' },
      { shot: 'omset', act: 'look', title: 'Omset Dan Pendapatan', caption: 'Pilih 7, 30, 90 hari, atau rentang tanggal sendiri.', say: 'Di menu Laporan, buka Omset Dan Pendapatan. Kamu bisa memilih rentang tanggalnya.' },
      { shot: 'ringkasan', act: 'look', title: 'Ringkasan', caption: 'Bandingkan hari, minggu, bulan, atau tahun dengan periode sebelumnya.', say: 'Di Ringkasan, angkanya langsung dibandingkan dengan periode sebelumnya.' },
      { shot: 'laba', act: 'tap', title: 'Unduh laporan', caption: 'Laba Rugi bisa diunduh sebagai Excel atau gambar JPG.', say: 'Butuh berkasnya? Di Laba Rugi, ketuk Unduh Excel.' },
    ],
    recap: ['Tutup hari berjalan sendiri.', 'Penyesuaian hanya untuk koreksi.', 'Laporan bisa diunduh.'],
    outro: ['Ingat, ya.', 'Tutup hari berjalan sendiri.', 'Penyesuaian saldo hanya untuk koreksi.', 'Dan laporannya bisa diunduh.', closing],
  },
  {
    id: 'admin-merchant', flow: 'outlet', boxes: { desktop: outletD, hp: outletH },
    title: 'Mengelola Outlet dan Merchant', subtitle: 'Dari data outlet sampai akun Merchant jadi.',
    intro: 'Halo, tim Admin Cak Ed! Yuk, belajar mengelola data outlet dan pendaftaran Merchant.',
    steps: [
      { shot: 'collector', act: 'look', title: 'Tunjuk collector', caption: 'Di menu Mitra, Collector Outlet, pilih driver yang bertugas mendata outlet.', say: 'Di menu Mitra, buka Collector Outlet. Di sini kamu menunjuk driver yang bertugas mendata outlet.' },
      { shot: 'setujui', act: 'tap', title: 'Setujui data outlet', caption: 'Cek foto dan alamatnya dulu. Fee langsung masuk ke saldo driver.', say: 'Cek foto dan alamat yang dikirim, lalu ketuk Setujui. Fee-nya langsung masuk ke saldo driver.' },
      { shot: 'outlet', act: 'look', title: 'Outlet masuk daftar', caption: 'Belum Diklaim berarti pemiliknya belum mendaftar.', say: 'Outletnya masuk ke Daftar Outlet. Tulisan Belum Diklaim berarti pemiliknya belum mendaftar.' },
      { shot: 'pendaftaran', act: 'tap', title: 'Tinjau pendaftaran', caption: 'Buka Pendaftaran Merchant, lalu ketuk Tinjau.', say: 'Kalau pemilik usaha mendaftar, buka Pendaftaran Merchant, lalu ketuk Tinjau.' },
      { shot: 'region', act: 'look', title: 'Isi area dan region', caption: 'Region ini jadi titik asal ongkir untuk order dari tokonya.', say: 'Periksa datanya, lalu isi area dan region. Region ini jadi titik asal ongkirnya.' },
      { shot: 'buat-akun', act: 'tap', title: 'Setujui dan buat akun', caption: 'Kalau tidak sesuai, tolak dan tulis alasannya.', say: 'Sudah sesuai? Ketuk Setujui Dan Buat Akun Merchant.' },
      { shot: 'selesai', act: 'done', title: 'Merchant siap berjualan', caption: 'Pemilik toko masuk dengan email Google yang didaftarkan.', say: 'Akunnya jadi! Pemilik toko bisa masuk dengan email Google yang didaftarkan.' },
    ],
    recap: ['Cek foto dan alamat outlet.', 'Isi region dengan benar.', 'Tolak data yang tidak sesuai.'],
    outro: ['Ingat, ya.', 'Cek foto dan alamat outletnya.', 'Isi region dengan benar.', 'Dan tolak data yang tidak sesuai.', closing],
  },
  {
    id: 'admin-bantuan', flow: 'bantuan', boxes: { desktop: bantuanD, hp: bantuanH },
    title: 'Bantuan, Pesan, dan Informasi Driver', subtitle: 'Balas keluhan dan kabari semua driver.',
    intro: 'Halo, tim Admin Cak Ed! Yuk, belajar membalas keluhan pelanggan dan mengirim kabar ke driver.',
    steps: [
      { shot: 'keluhan', act: 'tap', title: 'Buka keluhannya', caption: 'Di menu Order, Bantuan Pelanggan, lalu ketuk Buka.', say: 'Di menu Order, masuk ke Bantuan Pelanggan, lalu ketuk Buka pada keluhannya.' },
      { shot: 'balas', act: 'look', title: 'Tulis balasan', caption: 'Pelanggan membacanya di halaman invoice, jadi pakai bahasa yang sopan.', say: 'Tulis balasan yang sopan, karena pelanggan membacanya di halaman invoice.' },
      { shot: 'kirim', act: 'tap', title: 'Ketuk Kirim Balasan', caption: 'Pelanggan juga diberi tahu lewat WhatsApp.', say: 'Ketuk Kirim Balasan. Pelanggan juga diberi tahu lewat WhatsApp.' },
      { shot: 'selesai', act: 'tap', title: 'Tandai Selesai', caption: 'Isi catatan penyelesaian kalau masalahnya sudah beres.', say: 'Kalau sudah beres, isi catatan penyelesaian, lalu ketuk Tandai Selesai.' },
      { shot: 'pesan', act: 'tap', title: 'Pesan gagal terkirim?', caption: 'Buka Pesan WhatsApp, lalu ketuk Kirim Ulang.', say: 'Ada pesan WhatsApp yang gagal? Buka Pesan WhatsApp, lalu ketuk Kirim Ulang.' },
      { shot: 'informasi', act: 'tap', title: 'Kabari semua driver', caption: 'Buka Informasi Driver, lalu ketuk Kirim Informasi.', say: 'Untuk mengabari semua driver, buka Informasi Driver, lalu ketuk Kirim Informasi.' },
      { shot: 'kirim-info', act: 'tap', title: 'Kirim Ke Semua Driver', caption: 'Isi judul dan isinya. Kabarnya tampil di Beranda driver.', say: 'Isi judul dan isinya, lalu kirim. Kabarnya langsung tampil di beranda driver.' },
    ],
    recap: ['Balas keluhan dengan sopan.', 'Tandai selesai kalau sudah beres.', 'Cek pesan yang gagal terkirim.'],
    outro: ['Ingat, ya.', 'Balas keluhan dengan sopan.', 'Tandai selesai kalau sudah beres.', 'Dan cek pesan yang gagal terkirim.', closing],
  },
  {
    id: 'admin-pengaturan', flow: 'pengaturan', boxes: { desktop: aturD, hp: aturH },
    title: 'Master Data dan Hak Akses', subtitle: 'Khusus Owner.',
    intro: 'Halo, Owner Cak Ed! Yuk, lihat cara mengatur tarif, dispatch, dan akses tim kamu.',
    steps: [
      { shot: 'ongkir', act: 'tap', title: 'Ongkir Per Wilayah', caption: 'Di menu Pengaturan, cari wilayahnya, lalu ketuk Ubah.', say: 'Di menu Pengaturan, buka Ongkir Per Wilayah. Cari wilayahnya, lalu ketuk Ubah.' },
      { shot: 'ubah-ongkir', act: 'look', title: 'Isi ongkir barunya', caption: 'Setelah disimpan, tarif baru dipakai untuk order berikutnya.', say: 'Isi ongkir barunya, lalu simpan. Tarif ini dipakai untuk order berikutnya.' },
      { shot: 'komisi', act: 'look', title: 'Layanan Dan Komisi', caption: 'Atur tarif minimum dan komisi tiap layanan.', say: 'Di Layanan Dan Komisi, kamu mengatur tarif minimum dan komisi tiap layanan.' },
      { shot: 'dispatch', act: 'look', title: 'Dispatch otomatis', caption: 'Kalau aktif, order ditawarkan otomatis ke antrean STAY.', say: 'Kalau dispatch diaktifkan, order ditawarkan otomatis ke driver di antrean stay.' },
      { shot: 'pengguna', act: 'look', title: 'Data Pengguna', caption: 'Lihat siapa saja yang punya akun dan perannya.', say: 'Di Data Pengguna, terlihat siapa saja yang punya akun, dan apa perannya.' },
      { shot: 'peran', act: 'look', title: 'Tambah akun tim', caption: 'Buka Peran Dan Persetujuan Akses, isi datanya, lalu ketuk Buat Akun.', say: 'Mau menambah admin? Buka Peran Dan Persetujuan Akses, isi datanya, lalu buat akunnya.' },
      { shot: 'audit', act: 'look', title: 'Log Audit', caption: 'Siapa mengubah apa dan kapan, semuanya tercatat.', say: 'Terakhir, Log Audit. Siapa mengubah apa, dan kapan, semuanya tercatat di sini.' },
    ],
    recap: ['Cek angka sebelum menyimpan.', 'Beri akses seperlunya saja.', 'Pantau perubahan di Log Audit.'],
    outro: ['Ingat, ya.', 'Cek angkanya sebelum menyimpan.', 'Beri akses seperlunya saja.', 'Dan pantau perubahannya di Log Audit.', 'Pakai dengan teliti, ya. Semangat memimpin tim!'],
  },
];

export type AdminVideo = Video & { mode: Mode };
const scene = (script: AdminScript, mode: Mode, { shot, act, title, caption }: Step): Scene => {
  const box = script.boxes[mode][shot];
  if (act !== 'done' && act !== 'none' && !box) throw new Error(`${script.id} ${mode}: ${shot} belum punya kotak`);
  return { shot: `${script.flow}-${mode}/${shot}`, title, caption, ...(act === 'tap' ? { tap: box } : act === 'look' ? { look: box } : {}), done: act === 'done' };
};
/** Bentuk yang dipakai pemotong suara: `scenes[].say`. */
export const adminNarration = adminScripts.map(({ id, intro, steps, outro }) => ({ id, intro, scenes: steps, outro }));
export const adminVideos = (mode: Mode): AdminVideo[] => adminScripts.flatMap((script) => {
  const voice = (voices as unknown as Record<string, Video['voice']>)[script.id];
  return voice ? [{ id: `${script.id}-${mode}`, title: script.title, subtitle: script.subtitle, recap: script.recap, closing: script.outro.at(-1), scenes: script.steps.map((step) => scene(script, mode, step)), voice, mode }] : [];
});
