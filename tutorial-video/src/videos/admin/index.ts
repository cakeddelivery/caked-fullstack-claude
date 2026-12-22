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
import interviewD from './interview.desktop.json';
import interviewH from './interview.hp.json';
import stafD from './staf-baru.desktop.json';
import stafH from './staf-baru.hp.json';
import absenD from './absensi.desktop.json';
import absenH from './absensi.hp.json';
import gajiD from './gaji.desktop.json';
import gajiH from './gaji.hp.json';
import transD from './transaksi.desktop.json';
import transH from './transaksi.hp.json';
import saldoD from './saldo-aturan.desktop.json';
import saldoH from './saldo-aturan.hp.json';
import bukuD from './pembukuan.desktop.json';
import bukuH from './pembukuan.hp.json';
import pajakD from './pajak.desktop.json';
import pajakH from './pajak.hp.json';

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
  {
    id: 'hrd-interview', flow: 'interview', boxes: { desktop: interviewD, hp: interviewH },
    title: 'Jadwal Interview Pelamar Driver', subtitle: 'Atur jadwal dan catat siapa yang datang.',
    intro: 'Halo, tim HRD Cak Ed! Yuk, belajar mengatur interview pelamar driver.',
    steps: [
      { shot: 'menu', act: 'tap', title: 'Buka Interview', caption: 'Di HP ada di menu bawah. Di laptop, buka menu Driver, Jadwal Interview.', say: 'Buka Jadwal Interview. Kalau di laptop, menunya ada di bagian Driver.' },
      { shot: 'jawaban', act: 'look', title: 'Cek jawaban pelamar', caption: 'Hadir, Tidak Bisa Hadir, Minta Jadwal Lain, atau Menunggu Konfirmasi.', say: 'Di sini terlihat jawaban tiap pelamar. Yang ini minta jadwal lain.' },
      { shot: 'buka', act: 'tap', title: 'Ketuk Tinjau', caption: 'Catatan dari pelamar ikut tampil di dalamnya.', say: 'Ketuk Tinjau untuk membaca catatannya.' },
      { shot: 'ubah', act: 'tap', title: 'Ubah jadwalnya', caption: 'Ketuk Ubah Jadwal Atau Kirim Ulang Undangan.', say: 'Lalu ketuk Ubah Jadwal Atau Kirim Ulang Undangan.' },
      { shot: 'kirim', act: 'tap', title: 'Kirim Ulang Undangan', caption: 'Isi tanggal, jam, dan lokasi dulu. Undangan terkirim lewat WhatsApp.', say: 'Isi tanggal, jam, dan lokasinya, lalu kirim ulang. Undangannya sampai lewat WhatsApp.' },
      { shot: 'datang', act: 'tap', title: 'Catat kehadirannya', caption: 'Setelah interview, ketuk Tandai Datang atau Tandai Tidak Datang.', say: 'Setelah hari interview, ketuk Tandai Datang, atau Tandai Tidak Datang.' },
      { shot: 'keputusan', act: 'look', title: 'Putuskan hasilnya', caption: 'Lolos? Isi Nama Stay, lalu setujui. Kalau tidak, tolak dan tulis alasannya.', say: 'Pelamarnya lolos? Isi Nama Stay, lalu setujui. Kalau tidak, tolak dengan alasan yang jelas.' },
    ],
    recap: ['Cek jawaban pelamar.', 'Kirim ulang kalau jadwal berubah.', 'Catat siapa yang datang.'],
    outro: ['Ingat, ya.', 'Cek jawaban pelamar.', 'Kirim ulang kalau jadwalnya berubah.', 'Dan catat siapa yang datang.', closing],
  },
  {
    id: 'hrd-staf-baru', flow: 'staf-baru', boxes: { desktop: stafD, hp: stafH },
    title: 'Menerima Staf Baru', subtitle: 'Dari link pendaftaran sampai akunnya jadi.',
    intro: 'Halo, tim HRD Cak Ed! Yuk, belajar menerima staf baru, dari pendaftaran sampai akunnya jadi.',
    steps: [
      { shot: 'menu', act: 'tap', title: 'Buka Pendaftaran Staf', caption: 'Menunya ada di bagian Driver.', say: 'Di menu Driver, buka Pendaftaran Staf.' },
      { shot: 'salin', act: 'tap', title: 'Salin Link', caption: 'Satu link untuk semua posisi. Kirim ke calon staf.', say: 'Ketuk Salin Link, lalu kirim ke calon staf. Link ini sama untuk semua posisi.' },
      { shot: 'pelamar', act: 'tap', title: 'Ketuk Verifikasi', caption: 'Pelamar yang sudah mengisi data tampil di Menunggu Verifikasi.', say: 'Setelah calon staf mengisi datanya, namanya muncul di sini. Ketuk Verifikasi.' },
      { shot: 'sim', act: 'look', title: 'Periksa data dan SIM', caption: 'Cocokkan nama, dan pastikan masa berlaku SIM belum habis.', say: 'Periksa datanya. Cocokkan nama, dan pastikan SIM-nya masih berlaku.' },
      { shot: 'setujui', act: 'tap', title: 'Ketuk Setujui', caption: 'Posisi HRD dan Admin Keuangan hanya bisa ditetapkan Owner.', say: 'Kalau posisinya sudah benar, ketuk Setujui. Untuk HRD dan Admin Keuangan, hanya Owner yang bisa menetapkan.' },
      { shot: 'akun', act: 'look', title: 'Akun langsung jadi', caption: 'Data masuk dikirim lewat WhatsApp. Kata sandi awal hanya tampil sekali.', say: 'Akunnya jadi! Data masuknya dikirim lewat WhatsApp. Kata sandi awal hanya tampil sekali di sini.' },
      { shot: 'ubah-posisi', act: 'look', title: 'Mau mengubah posisi?', caption: 'Buka Sudah Diterima, lalu ketuk Ubah Posisi.', say: 'Kalau nanti posisinya berubah, buka Sudah Diterima, lalu ketuk Ubah Posisi.' },
    ],
    recap: ['Periksa data dan foto SIM.', 'Pilih posisi yang benar.', 'Staf wajib ganti kata sandi.'],
    outro: ['Ingat, ya.', 'Periksa data dan foto SIM.', 'Pilih posisi yang benar.', 'Dan minta staf mengganti kata sandi saat pertama masuk.', closing],
  },
  {
    id: 'hrd-absensi', flow: 'absensi', boxes: { desktop: absenD, hp: absenH },
    title: 'Absensi dan Laporan Shift', subtitle: 'Untuk HRD dan Admin Operasional.',
    intro: 'Halo, tim HRD dan Admin Cak Ed! Yuk, belajar absen dan membuat laporan akhir shift.',
    steps: [
      { shot: 'menu', act: 'tap', title: 'Buka Absensi Saya', caption: 'Menunya ada di bagian Tim.', say: 'Buka menu Tim, lalu masuk ke Absensi Saya.' },
      { shot: 'masuk', act: 'tap', title: 'Ketuk Absen Masuk', caption: 'Lakukan saat shift kamu mulai. Jamnya tercatat otomatis.', say: 'Saat shift dimulai, ketuk Absen Masuk. Jamnya tercatat otomatis.' },
      { shot: 'pulang', act: 'tap', title: 'Selesai? Absen Pulang', caption: 'Form Laporan Akhir Shift akan terbuka.', say: 'Saat shift selesai, ketuk Absen Pulang. Form Laporan Akhir Shift akan terbuka.' },
      { shot: 'kontak', act: 'look', title: 'Isi Save Contact', caption: 'Wajib diisi. Tulis 0 kalau tidak ada.', say: 'Isi jumlah kontak pelanggan yang kamu simpan. Ini wajib. Tulis nol kalau tidak ada.' },
      { shot: 'komplain', act: 'look', title: 'Ada cancel atau komplain?', caption: 'Pilih alasan cancel. Untuk komplain, sertakan alasan dan foto bukti.', say: 'Kalau ada cancel, pilih alasannya. Ada komplain? Tambahkan, lengkap dengan foto buktinya.' },
      { shot: 'simpan', act: 'tap', title: 'Ketuk Absen Pulang', caption: 'Data order selesai dan batal sudah terisi dari sistem.', say: 'Sudah lengkap? Ketuk Absen Pulang di bagian bawah.' },
      { shot: 'laporan', act: 'tap', title: 'Salin Laporan WhatsApp', caption: 'Tempel di grup, dan tugas kamu selesai.', say: 'Terakhir, ketuk Salin Laporan WhatsApp, lalu tempel di grup.' },
    ],
    recap: ['Absen saat shift dimulai.', 'Save Contact wajib diisi.', 'Kirim laporannya ke grup.'],
    outro: ['Ingat, ya.', 'Absen saat shift dimulai.', 'Save Contact wajib diisi.', 'Dan kirim laporannya ke grup.', closing],
  },
  {
    id: 'keuangan-gaji', flow: 'gaji', boxes: { desktop: gajiD, hp: gajiH },
    title: 'Slip Gaji Karyawan', subtitle: 'Hitung, bayar, dan simpan buktinya.',
    intro: 'Halo, tim Keuangan Cak Ed! Yuk, belajar membuat dan membayar slip gaji.',
    steps: [
      { shot: 'rekap', act: 'look', title: 'Lihat Rekap Gaji', caption: 'Di menu Tim, Rekap Gaji: total gaji, yang sudah dibayar, dan sisanya.', say: 'Di menu Tim, buka Rekap Gaji. Kelihatan berapa total gaji bulan ini, dan berapa yang belum dibayar.' },
      { shot: 'bpjstk', act: 'look', title: 'BPJS Ketenagakerjaan staf', caption: 'Ketuk Bayar BPJSTK setelah iurannya disetor.', say: 'Iuran BPJS Ketenagakerjaan staf juga dicatat di sini, lewat tombol ini.' },
      { shot: 'buat', act: 'tap', title: 'Buat Slip Gaji', caption: 'Pindah ke Slip Gaji, lalu ketuk Buat Slip Gaji.', say: 'Sekarang pindah ke Slip Gaji, lalu ketuk Buat Slip Gaji.' },
      { shot: 'isi', act: 'look', title: 'Pilih orang dan bulannya', caption: 'Insentif diisi manual untuk Admin Ops. Untuk HRD dihitung otomatis.', say: 'Pilih karyawan dan bulannya. Insentif Admin Ops diisi manual, sedangkan HRD dihitung otomatis.' },
      { shot: 'draf', act: 'tap', title: 'Buat / Perbarui Draf', caption: 'Hari hadir dan gajinya dihitung dari absensi.', say: 'Ketuk Buat atau Perbarui Draf. Gajinya dihitung otomatis dari absensi.' },
      { shot: 'bayar', act: 'tap', title: 'Ketuk Bayar', caption: 'Cek angkanya, lalu transfer gajinya lewat bank.', say: 'Cek angkanya, transfer gajinya lewat bank, lalu ketuk Bayar.' },
      { shot: 'dibayar', act: 'tap', title: 'Tandai Dibayar', caption: 'Unggah bukti transfer dulu. Biaya gaji langsung tercatat.', say: 'Unggah bukti transfernya, lalu ketuk Tandai Dibayar. Biaya gajinya langsung tercatat.' },
    ],
    recap: ['Pastikan absensi sudah benar.', 'Transfer dulu, baru tandai.', 'Simpan bukti transfernya.'],
    outro: ['Ingat, ya.', 'Pastikan absensinya sudah benar.', 'Transfer dulu, baru tandai dibayar.', 'Dan simpan bukti transfernya.', closing],
  },
  {
    id: 'keuangan-transaksi', flow: 'transaksi', boxes: { desktop: transD, hp: transH },
    title: 'Transaksi dan Rekening', subtitle: 'Catat uang keluar masuk, lalu cocokkan dengan bank.',
    intro: 'Halo, tim Keuangan Cak Ed! Yuk, belajar mencatat pengeluaran dan mencocokkan saldo bank.',
    steps: [
      { shot: 'menu', act: 'tap', title: 'Buka Transaksi', caption: 'Menunya ada di bagian Keuangan.', say: 'Di menu Keuangan, buka Transaksi.' },
      { shot: 'catat', act: 'tap', title: 'Catat Pengeluaran', caption: 'Untuk sewa, listrik, internet, dan biaya lain.', say: 'Ada biaya kantor? Ketuk Catat Pengeluaran.' },
      { shot: 'isi', act: 'look', title: 'Isi kategori dan nominal', caption: 'Pastikan tanggalnya sesuai dengan bukti pembayaran.', say: 'Pilih kategorinya, isi nominalnya, dan pastikan tanggalnya sesuai bukti.' },
      { shot: 'simpan', act: 'tap', title: 'Simpan Pengeluaran', caption: 'Saldo rekening dan laporan ikut berubah.', say: 'Lalu ketuk Simpan Pengeluaran. Saldo rekening dan laporannya ikut berubah.' },
      { shot: 'pemasukan', act: 'tap', title: 'Uang masuk dicatat di sini', caption: 'Modal, bunga bank, pendapatan lain, atau iklan banner.', say: 'Untuk uang masuk di luar order, seperti modal atau bunga bank, pindah ke Pemasukan.' },
      { shot: 'rekening', act: 'tap', title: 'Cocokkan dengan bank', caption: 'Buka Rekening, lalu ketuk Catat Saldo Riil Bank.', say: 'Sekarang cocokkan dengan bank. Buka Rekening, lalu ketuk Catat Saldo Riil Bank.' },
      { shot: 'crosscheck', act: 'tap', title: 'Simpan Crosscheck', caption: 'Isi saldo dari aplikasi bank. Kalau ada selisih, tulis penjelasannya.', say: 'Isi saldo dari aplikasi bank, lalu simpan. Kalau ada selisih, tulis penjelasannya.' },
    ],
    recap: ['Catat biaya di hari yang sama.', 'Cocokkan saldo bank rutin.', 'Selisih harus dijelaskan.'],
    outro: ['Ingat, ya.', 'Catat biaya di hari yang sama.', 'Cocokkan saldo bank secara rutin.', 'Dan jelaskan setiap selisih.', closing],
  },
  {
    id: 'keuangan-saldo-aturan', flow: 'saldo-aturan', boxes: { desktop: saldoD, hp: saldoH },
    title: 'Penyesuaian Saldo dan Aturan Iuran', subtitle: 'Betulkan salah potong dan atur iuran harian.',
    intro: 'Halo, tim Keuangan Cak Ed! Yuk, belajar membetulkan saldo driver dan mengatur iuran.',
    steps: [
      { shot: 'tombol', act: 'tap', title: 'Penyesuaian Saldo', caption: 'Dari Saldo Driver, ketuk Mutasi pada nama driver.', say: 'Di Saldo Driver, ketuk Mutasi pada nama driver, lalu pilih Penyesuaian Saldo.' },
      { shot: 'jenis', act: 'look', title: 'Pilih jenisnya', caption: 'Koreksi potongan, denda, bonus, atau salah catat.', say: 'Pilih jenisnya dengan benar, karena ini memengaruhi laporan laba rugi.' },
      { shot: 'nominal', act: 'look', title: 'Isi nominalnya', caption: 'Angka positif menambah saldo, angka negatif mengurangi.', say: 'Isi nominalnya. Angka positif menambah saldo, angka negatif mengurangi.' },
      { shot: 'simpan', act: 'tap', title: 'Simpan Penyesuaian', caption: 'Tulis alasannya. Catatan ini tidak bisa dihapus.', say: 'Tulis alasannya, lalu simpan. Catatan ini tidak bisa dihapus, jadi cek dulu, ya.' },
      { shot: 'status', act: 'look', title: 'Driver berhenti?', caption: 'Pilih Resign, atau Tidak Ada Kabar / Kabur.', say: 'Kalau driver berhenti atau tidak ada kabar, selesaikan lewat Status Driver di sini.' },
      { shot: 'aturan', act: 'look', title: 'Aturan potongan harian', caption: 'Di menu Pengaturan, buka Aturan Iuran Dan Reward, lalu ketuk Ubah.', say: 'Mau mengubah iuran atau denda? Buka Aturan Iuran Dan Reward, lalu ketuk Ubah.' },
      { shot: 'reward', act: 'look', title: 'Level reward harian', caption: 'Tambah level, atau ubah target dan persennya.', say: 'Di bawahnya ada Level Reward Harian. Targetnya bisa kamu atur di sini.' },
    ],
    recap: ['Pilih jenis penyesuaian yang benar.', 'Tulis alasan yang jelas.', 'Kabari driver kalau aturan berubah.'],
    outro: ['Ingat, ya.', 'Pilih jenis penyesuaian yang benar.', 'Tulis alasan yang jelas.', 'Dan kabari driver kalau aturannya berubah.', closing],
  },
  {
    id: 'keuangan-pembukuan', flow: 'pembukuan', boxes: { desktop: { ...bukuD, kunci: { x: 380, y: 447, w: 864, h: 48 } }, hp: { ...bukuH, kunci: { x: 16, y: 380, w: 358, h: 66 } } },
    title: 'Membaca Pembukuan', subtitle: 'Laba rugi, arus kas, neraca, dan jurnal.',
    intro: 'Halo, tim Keuangan Cak Ed! Yuk, belajar membaca pembukuan di aplikasi.',
    steps: [
      { shot: 'menu', act: 'tap', title: 'Buka Laba Rugi', caption: 'Semua pembukuan ada di menu Laporan.', say: 'Semua pembukuan ada di menu Laporan. Kita mulai dari Laba Rugi.' },
      { shot: 'laba', act: 'look', title: 'Laba Rugi', caption: 'Pendapatan dikurangi reward dan biaya operasional.', say: 'Laba Rugi menunjukkan pendapatan, dikurangi reward dan biaya operasional.' },
      { shot: 'arus', act: 'look', title: 'Arus Kas', caption: 'Uang yang benar-benar masuk dan keluar rekening.', say: 'Arus Kas menunjukkan uang yang benar-benar masuk dan keluar rekening.' },
      { shot: 'neraca', act: 'look', title: 'Neraca', caption: 'Aset, kewajiban, dan modal. Selisihnya harus nol.', say: 'Neraca berisi aset, kewajiban, dan modal. Selisihnya harus nol.' },
      { shot: 'jurnal', act: 'look', title: 'Jurnal Dan Buku Besar', caption: 'Dibuat otomatis. Ketuk satu akun untuk melihat rinciannya.', say: 'Jurnal dibuat otomatis dari semua transaksi. Ketuk satu akun untuk melihat rinciannya.' },
      { shot: 'unduh', act: 'tap', title: 'Unduh laporannya', caption: 'Tersedia Excel dan JPG. Pilih periodenya dulu.', say: 'Butuh berkasnya? Pilih periodenya, lalu ketuk Unduh Excel.' },
      { shot: 'kunci', act: 'look', title: 'Tutup buku', caption: 'Setelah laporan sebulan dicek, minta Owner menutup buku.', say: 'Kalau laporan sebulan sudah dicek, minta Owner menutup buku, supaya angkanya tidak berubah lagi.' },
    ],
    recap: ['Pilih periode yang benar.', 'Selisih neraca harus nol.', 'Tutup buku setelah dicek.'],
    outro: ['Ingat, ya.', 'Pilih periode yang benar.', 'Selisih neraca harus nol.', 'Dan tutup buku setelah semuanya dicek.', closing],
  },
  {
    id: 'keuangan-pajak', flow: 'pajak', boxes: { desktop: pajakD, hp: pajakH },
    title: 'Rekap dan Setoran Pajak', subtitle: 'Cek yang harus disetor, lalu catat buktinya.',
    intro: 'Halo, tim Keuangan Cak Ed! Yuk, belajar membaca rekap pajak dan mencatat setorannya.',
    steps: [
      { shot: 'menu', act: 'tap', title: 'Buka Pajak', caption: 'Menunya ada di bagian Laporan.', say: 'Di menu Laporan, buka Pajak.' },
      { shot: 'profil', act: 'look', title: 'Profil Wajib Pajak', caption: 'Isi nama dan NPWP, lalu ketuk Simpan Profil.', say: 'Isi nama dan NPWP perusahaan, lalu simpan profilnya.' },
      { shot: 'skema', act: 'look', title: 'Cek Skema Pajak', caption: 'Tanya KPP atau konsultan pajak sebelum mengubahnya.', say: 'Cek juga Skema Pajak. Sebelum mengubahnya, tanyakan dulu ke kantor pajak atau konsultan.' },
      { shot: 'rekap', act: 'tap', title: 'Lihat yang harus disetor', caption: 'Bayar lewat Coretax dulu, lalu ketuk Catat Setoran.', say: 'Di rekap ini terlihat pajak tiap bulan. Bayar dulu lewat Coretax, lalu ketuk Catat Setoran.' },
      { shot: 'ntpn', act: 'look', title: 'Isi NTPN', caption: 'Nomornya ada di bukti penerimaan negara.', say: 'Isi nomor NTPN dari bukti pembayarannya.' },
      { shot: 'simpan', act: 'tap', title: 'Simpan Setoran', caption: 'Cek masa pajak, nominal, dan tanggal setornya.', say: 'Cek masa pajak dan nominalnya, lalu ketuk Simpan Setoran.' },
      { shot: 'unduh', act: 'tap', title: 'Unduh rekap setahun', caption: 'Dipakai sebagai dasar SPT Tahunan.', say: 'Di akhir tahun, unduh rekapnya sebagai dasar laporan pajak tahunan.' },
    ],
    recap: ['Setor paling lambat tanggal 15.', 'Bayar dulu, baru catat.', 'Simpan bukti dan NTPN-nya.'],
    outro: ['Ingat, ya.', 'Setor paling lambat tanggal lima belas.', 'Bayar dulu, baru catat.', 'Dan simpan bukti pembayarannya.', closing],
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
