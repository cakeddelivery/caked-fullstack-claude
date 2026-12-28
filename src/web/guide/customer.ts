import type { Guide } from './types.js';

/** Panduan Pelanggan (Cak Ed, 28 Des 2026), dibuka dari Profil dan Beranda app.caked.id serta dari halaman invoice. Boleh dibaca tanpa masuk.
 * Teks tombol disalin dari layar aslinya (src/web/marketplace.ts, src/web/portal.ts). Rumus reward Gratis Ongkir bersifat internal: jangan menulis
 * persen atau cara hitungnya di sini (dijaga tests/customer-guide.test.ts). */
export const customerGuide: Guide = {
  role: 'customer',
  title: 'Panduan Dan FAQ',
  intro: 'Cara memesan, membaca invoice, mendapat Gratis Ongkir, menilai driver, dan meminta bantuan. Ketuk bab, atau cari kata kunci.',
  chapters: [
    {
      id: 'mulai', title: 'Mengenal Website Cak Ed', summary: 'Layanan yang tersedia dan keuntungan memesan lewat app.caked.id.', routes: [], checked: '2026-12-28',
      features: ['Layanan Food, Shop, Bike, Send, Car, Random, Tarik/Setor', 'Tab Beranda, Jelajah, Promo, Pesanan, Profil', 'Memasang aplikasi', 'Notifikasi'],
      blocks: [
        { kind: 'p', text: 'Semua layanan Cak Ed bisa dipesan dari app.caked.id. Tidak perlu memasang apa pun, cukup buka di browser HP.' },
        { kind: 'list', title: 'Layanan', items: [
          'Food: pesan makanan dan minuman dari outlet.',
          'Shop: belanja di toko, driver yang membelikan.',
          'Bike: antar jemput naik motor.',
          'Send: kirim barang ke penerima.',
          'Car: booking mobil, bisa dijadwalkan.',
          'Random: bantuan harian yang dikerjakan driver.',
          'Tarik/Setor: tarik atau setor uang tunai tanpa keluar rumah.',
        ] },
        { kind: 'list', title: 'Menu Di Bagian Bawah', items: [
          'Beranda: pilih layanan dan cari outlet, toko, atau produk.',
          'Jelajah: daftar outlet dan toko menurut kategori.',
          'Promo: promo dari merchant.',
          'Pesanan: pesanan aktif, selesai, dan batal.',
          'Profil: data Anda, alamat tersimpan, voucher, dan panduan ini.',
        ] },
      ],
      faq: [
        { q: 'Apakah harus memasang aplikasi?', a: 'Tidak. app.caked.id langsung bisa dipakai di browser. Kalau ingin ikonnya ada di layar HP, pasang lewat tab Profil setelah masuk.' },
        { q: 'Apakah harus punya akun untuk memesan?', a: 'Tidak. Cukup isi nama dan nomor WhatsApp saat memesan. Akun diperlukan untuk melihat riwayat, menilai driver, dan mengklaim Gratis Ongkir.' },
      ],
    },
    {
      id: 'pesan', title: 'Cara Memesan', summary: 'Dari memilih layanan sampai driver berangkat.', routes: [], checked: '2026-12-28',
      features: ['Keranjang multi toko', 'Checkout', 'Alamat tersimpan', 'Pilih driver', 'Ringkasan Pembayaran', 'Request Lain', 'Voucher'],
      blocks: [
        { kind: 'steps', title: 'Pesan Makanan Atau Belanja', items: [
          'Di Beranda, ketuk Food atau Shop, lalu pilih outlet atau toko.',
          'Pilih produk, lalu ketuk Tambah Ke Keranjang. Beberapa toko bisa dipesan sekaligus.',
          'Buka keranjang, lalu ketuk Checkout.',
          'Isi alamat pengantaran dan pilih wilayah. Ongkos kirim langsung terlihat di Ringkasan Pembayaran.',
          'Pilih driver bila mau. Kalau tidak memilih, sistem yang mencarikan driver.',
          'Periksa totalnya, lalu ketuk Buat Pesanan.',
        ] },
        { kind: 'steps', title: 'Pesan Bike, Send, Car, Random, Atau Tarik/Setor', items: [
          'Di Beranda, ketuk layanannya.',
          'Isi alamat dan data yang diminta. Ongkosnya muncul setelah wilayah dipilih.',
          'Ketuk Buat Pesanan.',
        ] },
        { kind: 'note', tone: 'info', title: 'Alamat Tersimpan', text: 'Setelah masuk, Anda bisa menyimpan sampai 3 alamat di tab Profil supaya tidak mengetik ulang.' },
      ],
      faq: [
        { q: 'Bisakah saya memilih driver?', a: 'Bisa. Daftar driver yang sedang aktif muncul setelah wilayah dipilih. Bila driver itu masih mengantar, Anda akan melihat perkiraan waktu tunggunya dulu.' },
        { q: 'Bagaimana cara memakai voucher?', a: 'Di tab Profil, ketuk Voucher Saya, lalu masukkan kodenya. Voucher tersimpan di akun Anda.' },
        { q: 'Bagaimana cara membatalkan pesanan?', a: 'Masuk, buka tab Pesanan, lalu ketuk Batalkan pada pesanan yang masih aktif dan pilih alasannya. Bila ada biaya pembatalan, jumlahnya tampil sebelum Anda menyetujui.' },
      ],
    },
    {
      id: 'invoice', title: 'Link Invoice Dan Riwayat', summary: 'Pengganti nota: pantau pesanan, rincian biaya, dan riwayat dari satu link.', routes: [], checked: '2026-12-28',
      features: ['Status pesanan', 'Chat driver', 'Rincian Tagihan', 'Unduh Invoice (JPG)', 'Riwayat pesanan', 'Notifikasi'],
      blocks: [
        { kind: 'p', text: 'Setiap pesanan punya satu link invoice. Link ini menggantikan nota, dan hanya untuk Anda. Jangan dibagikan ke orang lain.' },
        { kind: 'list', title: 'Yang Ada Di Halaman Invoice', items: [
          'Status pesanan, dari mencari driver sampai selesai.',
          'Nama dan motor driver, plus chat dengan driver.',
          'Rincian Tagihan: harga, ongkos kirim, dan total.',
          'Kemajuan Gratis Ongkir Anda.',
          'Penilaian driver setelah pesanan selesai.',
          'Tombol Unduh Invoice (JPG) setelah pesanan selesai.',
        ] },
        { kind: 'steps', title: 'Melihat Riwayat Pesanan', items: [
          'Buka link invoice, lalu ketuk Lihat Riwayat Pesanan Saya di bagian bawah.',
          'Atau masuk dengan WhatsApp di tab Profil, lalu buka tab Pesanan.',
        ] },
        { kind: 'note', tone: 'info', text: 'Pesanan sebelum 1 Januari juga sudah tercatat di riwayat website.' },
      ],
      faq: [
        { q: 'Apakah masih ada nota?', a: 'Nota diganti invoice di website. Isinya lebih lengkap, dan bisa diunduh sebagai gambar setelah pesanan selesai.' },
        { q: 'Link invoice saya hilang, bagaimana?', a: 'Masuk dengan nomor WhatsApp yang dipakai memesan, buka tab Pesanan, lalu ketuk Lihat Detail pada pesanan itu.' },
        { q: 'Kenapa kabar pesanan tidak muncul di HP saya?', a: 'Buka link invoice, lalu ketuk Aktifkan Notifikasi. Bila notifikasi pernah diblokir, izinkan lagi lewat pengaturan situs di browser.' },
      ],
    },
    {
      id: 'gratis-ongkir', title: 'Gratis Ongkir', summary: 'Selesaikan 10 pesanan dalam 45 hari, lalu klaim.', routes: [], checked: '2026-12-28',
      features: ['Kemajuan Gratis Ongkir', 'Tombol KLAIM GRATIS ONGKIR', 'Dipakai otomatis pada pesanan berikutnya'],
      blocks: [
        { kind: 'p', text: 'Selesaikan 10 pesanan dalam 45 hari untuk mendapat Gratis Ongkir. Pesanan dihitung otomatis, jadi tidak perlu mengumpulkan nota.' },
        { kind: 'steps', title: 'Cara Klaim', items: [
          'Buka link invoice, lalu lihat kartu Gratis Ongkir. Di sana tertulis berapa pesanan yang sudah selesai.',
          'Setelah jumlahnya cukup, tombol KLAIM GRATIS ONGKIR muncul. Ketuk tombolnya.',
          'Masuk dengan kode WhatsApp ke nomor yang dipakai memesan.',
          'Selesai. Gratis Ongkir dipakai otomatis pada pesanan berikutnya.',
        ] },
        { kind: 'note', tone: 'info', text: 'Syarat dan ketentuan berlaku. Jumlah pesanan dan harinya mengikuti yang tertulis di kartu Gratis Ongkir pada invoice Anda.' },
      ],
      faq: [
        { q: 'Pesanan mana yang dihitung?', a: 'Pesanan yang sudah selesai dengan nomor WhatsApp yang sama. Pesanan yang dibatalkan tidak dihitung.' },
        { q: 'Apakah nota lama masih perlu disimpan?', a: 'Tidak perlu. Jumlah pesanan sekarang dihitung otomatis dan bisa dilihat di setiap invoice.' },
        { q: 'Kenapa harus masuk dulu untuk klaim?', a: 'Supaya hanya pemilik nomor WhatsApp itu yang bisa memakai Gratis Ongkir-nya.' },
      ],
    },
    {
      id: 'rating', title: 'Menilai Driver', summary: 'Beri bintang dan ulasan setelah pesanan selesai.', routes: [], checked: '2026-12-28',
      features: ['Bintang 1 sampai 5', 'Alasan penilaian rendah', 'Ulasan', 'Ubah Penilaian', 'Penilaian merchant'],
      blocks: [
        { kind: 'steps', title: 'Cara Menilai', items: [
          'Setelah pesanan selesai, buka link invoice.',
          'Di kartu Beri Penilaian Driver, pilih bintang 1 sampai 5.',
          'Untuk bintang 1 sampai 3, pilih apa yang kurang. Tulis ulasan bila mau.',
          'Ketuk Kirim Penilaian, lalu masuk dengan kode WhatsApp bila diminta.',
        ] },
        { kind: 'note', tone: 'info', text: 'Hal di luar kendali driver, misalnya merchant lama menyiapkan, cuaca, atau alamat kurang jelas, tidak menurunkan nilai driver. Pilih alasan yang sesuai.' },
      ],
      faq: [
        { q: 'Bisakah penilaian diubah?', a: 'Bisa satu kali, paling lambat 7 hari setelah pesanan selesai. Buka invoice yang sama, lalu ketuk Ubah Penilaian.' },
        { q: 'Kenapa diminta kode WhatsApp?', a: 'Supaya hanya pelanggan pemilik pesanan yang bisa menilai, bukan orang lain yang memegang link-nya.' },
      ],
    },
    {
      id: 'bantuan', title: 'Butuh Bantuan', summary: 'Kirim keluhan atau pertanyaan dari halaman invoice.', routes: [], checked: '2026-12-28',
      features: ['Butuh Bantuan? Hubungi Kami', 'Jenis masalah', 'Tujuan komplain', 'Balasan', 'Status keluhan'],
      blocks: [
        { kind: 'steps', title: 'Cara Meminta Bantuan', items: [
          'Buka link invoice pesanan yang bermasalah.',
          'Ketuk Butuh Bantuan? Hubungi Kami.',
          'Pilih jenis masalah dan tujuan komplain: Driver, Admin, atau Cak Ed Delivery.',
          'Ceritakan masalahnya, lalu ketuk Kirim Ke Cak Ed. Masuk dengan kode WhatsApp bila diminta.',
          'Balasan muncul di halaman yang sama dan dikirim lewat WhatsApp.',
        ] },
        { kind: 'list', title: 'Arti Status Keluhan', items: ['Menunggu Balasan: keluhan sudah kami terima.', 'Sedang Ditangani: tim Cak Ed sedang mengurusnya.', 'Selesai: keluhan sudah diselesaikan.'] },
      ],
      faq: [
        { q: 'Masalah apa saja yang bisa dilaporkan?', a: 'Pesanan terlambat, barang bermasalah, masalah dengan driver, pembayaran atau tagihan, dan hal lainnya.' },
        { q: 'Keluhan sudah selesai tapi masalahnya masih ada?', a: 'Tulis balasan di keluhan yang sama, maka keluhan itu dibuka lagi. Bila sudah lama selesai, tulis keluhan baru.' },
      ],
    },
    {
      id: 'gabung', title: 'Gabung Jadi Merchant Atau Driver', summary: 'Buka toko di Cak Ed, atau jadi mitra driver.', routes: [], checked: '2026-12-28',
      features: ['Pendaftaran merchant', 'Pendaftaran driver', 'Persetujuan Admin'],
      blocks: [
        { kind: 'steps', title: 'Cara Mendaftar', items: [
          'Di Beranda, gulir ke Gabung Bersama Cak Ed.',
          'Pilih Merchant untuk berjualan, atau Mitra Driver untuk menjadi driver.',
          'Baca penjelasannya, lalu isi formulir pendaftaran.',
          'Tunggu Admin memeriksa. Kabarnya dikirim lewat WhatsApp.',
        ] },
      ],
      faq: [
        { q: 'Bisakah satu orang menjadi driver sekaligus merchant?', a: 'Bisa, tetapi pendaftaran merchant harus memakai nomor WhatsApp dan email yang berbeda dari akun driver.' },
        { q: 'Bagaimana kalau outlet saya sudah ada di Cak Ed?', a: 'Tetap daftar lewat formulir merchant. Bila namanya mirip dengan outlet yang sudah terdata, Anda bisa mengakuinya sebagai outlet milik Anda, lalu Admin memeriksanya.' },
      ],
    },
  ],
};
