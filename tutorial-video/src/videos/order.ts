import type { Script } from './script';
import food from './kerjakan.targets.json';
import shop from './proses-shop.targets.json';
import send from './proses-send.targets.json';
import bike from './proses-bike.targets.json';
import car from './proses-car.targets.json';
import random from './proses-random.targets.json';

/** Video proses order, satu per layanan: langkah dan isiannya berbeda. */
export const orderVideos: Script[] = [
  {
    id: 'kerjakan', title: 'Proses Order Ed\u00a0Food', subtitle: 'Dari terima order sampai selesai.',
    intro: 'Halo, Mitra Cak Ed! Kali ini kita bahas cara mengerjakan order Ed Food, dari menuju outlet sampai pesanan selesai.',
    scenes: [
      { shot: 'beranda', title: 'Ketuk Lanjutkan Order', caption: 'Order yang sedang jalan ada di kartu Order Aktif di Beranda.', tap: food.beranda, say: 'Order yang sedang jalan ada di Beranda. Ketuk Lanjutkan Order.' },
      { shot: 'menuju', title: 'Mulai Menuju Alamat Outlet', caption: 'Ketuk saat kamu benar-benar berangkat ke outlet.', tap: food.menuju, say: 'Saat mulai berangkat, ketuk Mulai Menuju Alamat Outlet.' },
      { shot: 'tiba', title: 'Tiba Di Alamat Outlet', caption: 'Ketuk setelah kamu sampai di outlet, jangan sebelumnya.', tap: food.tiba, say: 'Sudah sampai di outlet? Ketuk Tiba Di Alamat Outlet.' },
      { shot: 'ambil', title: 'Pesanan Sudah Diambil', caption: 'Setelah pesanan ada di tanganmu, ketuk tombol ini.', tap: food.ambil, say: 'Kalau pesanan sudah di tangan, ketuk Pesanan Sudah Diambil.' },
      { shot: 'pembelian', title: 'Isi rincian pembelian', caption: 'Isi jumlah pesanan, satuan, dan total sesuai nota. Tambah parkir bila ada.', look: food.pembelian, say: 'Isi jumlah pesanan, satuan, dan total pembelian sesuai nota. Kalau bayar parkir, pilih juga nominalnya.' },
      { shot: 'nota', title: 'Foto nota', caption: 'Ambil langsung dari kamera. Foto dari galeri tidak diterima.', tap: food.nota, say: 'Lalu foto notanya langsung dari kamera. Foto dari galeri tidak diterima.' },
      { shot: 'nota-ok', title: 'Ketuk Pesanan Diambil', caption: 'Pastikan tulisan nota terbaca, lalu simpan.', tap: food['nota-ok'], say: 'Pastikan tulisannya terbaca, lalu ketuk Pesanan Diambil.' },
      { shot: 'antar', title: 'Menuju Customer', caption: 'Ketuk saat berangkat mengantar ke pelanggan.', tap: food.antar, say: 'Berangkat mengantar? Ketuk Menuju Customer.' },
      { shot: 'sampai', title: 'Tiba Di Customer', caption: 'Ketuk setelah sampai di alamat pelanggan.', tap: food.sampai, say: 'Sesudah sampai di alamat pelanggan, ketuk Tiba Di Customer.' },
      { shot: 'serah', title: 'Selesaikan Pesanan', caption: 'Pastikan pesanan diterima dan pembayaran sesuai. Foto serah terima opsional.', tap: food.serah, say: 'Pastikan pesanan sudah diterima dan pembayarannya sesuai, lalu ketuk Selesaikan Pesanan. Foto serah terima boleh dilewati.' },
      { shot: 'beres', title: 'Pesanan selesai', caption: 'Invoice final. Link invoice bisa dikirim ke pelanggan lewat WhatsApp.', done: true, say: 'Selesai! Invoice sudah final, dan linknya bisa kamu kirim ke pelanggan lewat WhatsApp.' },
    ],
    recap: ['Ketuk progress sesuai kondisi di lapangan.', 'Total pembelian harus sama dengan nota.', 'Nota difoto langsung dari kamera.'],
    outro: ['Ingat tiga hal ini.', 'Ketuk progress sesuai kondisi di lapangan.', 'Total pembelian harus sama dengan nota.', 'Dan nota difoto langsung dari kamera.', 'Ada yang bingung? Tanya Admin Cak Ed, ya. Semangat narik!'],
  },
  {
    id: 'proses-shop', title: 'Proses Order Ed\u00a0Shop', subtitle: 'Belanja di toko, lalu antar ke pelanggan.',
    intro: 'Halo, Mitra Cak Ed! Sekarang kita bahas cara mengerjakan order Ed Shop, yaitu belanja di toko lalu mengantarnya ke pelanggan.',
    scenes: [
      { shot: 'beranda', title: 'Ketuk Lanjutkan Order', caption: 'Buka order Ed Shop dari kartu Order Aktif.', tap: shop.beranda, say: 'Buka ordernya dari Beranda. Ketuk Lanjutkan Order.' },
      { shot: 'menuju', title: 'Mulai Menuju Alamat Toko', caption: 'Ketuk saat berangkat ke toko.', tap: shop.menuju, say: 'Saat berangkat, ketuk Mulai Menuju Alamat Toko.' },
      { shot: 'tiba', title: 'Tiba Di Alamat Toko', caption: 'Ketuk setelah sampai di toko, lalu mulai belanja.', tap: shop.tiba, say: 'Sampai di toko, ketuk Tiba Di Alamat Toko, lalu mulai belanja.' },
      { shot: 'ambil', title: 'Pesanan Sudah Diambil', caption: 'Ketuk setelah semua barang dibayar dan dibawa.', tap: shop.ambil, say: 'Semua barang sudah dibayar? Ketuk Pesanan Sudah Diambil.' },
      { shot: 'pembelian', title: 'Isi Jumlah Item', caption: 'Jumlah Item adalah jumlah jenis barang. Beras dan minyak berarti 2 item.', look: shop.pembelian, say: 'Isi Jumlah Item, yaitu jumlah jenis barangnya. Beras dan minyak goreng berarti dua item. Isi juga total pembelian sesuai nota.' },
      { shot: 'barang', title: 'Isi Jumlah Barang', caption: 'Hitung semua barang. 1 beras dan 2 minyak berarti 3 barang.', look: shop.barang, say: 'Jumlah Barang beda lagi. Di sini hitung semuanya. Satu beras dan dua minyak goreng berarti tiga barang.' },
      { shot: 'nota', title: 'Foto nota', caption: 'Ambil langsung dari kamera. Foto dari galeri tidak diterima.', tap: shop.nota, say: 'Foto notanya langsung dari kamera.' },
      { shot: 'nota-ok', title: 'Ketuk Pesanan Diambil', caption: 'Cek lagi angkanya, lalu simpan.', tap: shop['nota-ok'], say: 'Cek lagi angkanya, lalu ketuk Pesanan Diambil.' },
      { shot: 'antar', title: 'Menuju Customer', caption: 'Ketuk saat berangkat mengantar.', tap: shop.antar, say: 'Berangkat mengantar, ketuk Menuju Customer.' },
      { shot: 'sampai', title: 'Tiba Di Customer', caption: 'Ketuk setelah sampai di alamat pelanggan.', tap: shop.sampai, say: 'Sudah sampai di alamatnya, ketuk Tiba Di Customer.' },
      { shot: 'serah', title: 'Selesaikan Pesanan', caption: 'Pastikan barang lengkap dan pembayaran sesuai.', tap: shop.serah, say: 'Serahkan barangnya, pastikan lengkap dan pembayarannya sesuai, lalu ketuk Selesaikan Pesanan.' },
      { shot: 'beres', title: 'Pesanan selesai', caption: 'Invoice final dan siap dikirim ke pelanggan.', done: true, say: 'Selesai! Invoice sudah final dan siap dikirim ke pelanggan.' },
    ],
    recap: ['Jumlah Item: jumlah jenis barang.', 'Jumlah Barang: jumlah semua barang.', 'Total pembelian harus sama dengan nota.'],
    outro: ['Jangan sampai tertukar, ya.', 'Jumlah Item itu jumlah jenis barang.', 'Jumlah Barang itu jumlah semua barang.', 'Dan total pembelian harus sama dengan nota.', 'Ada yang bingung? Tanya Admin Cak Ed. Semangat narik!'],
  },
  {
    id: 'proses-send', title: 'Proses Order Ed\u00a0Send', subtitle: 'Ambil barang, validasi, lalu antar.',
    intro: 'Halo, Mitra Cak Ed! Video ini untuk order Ed Send, dari ambil barang di pengirim sampai diterima dengan aman.',
    scenes: [
      { shot: 'beranda', title: 'Ketuk Lanjutkan Order', caption: 'Buka order Ed Send dari kartu Order Aktif.', tap: send.beranda, say: 'Buka ordernya dari Beranda. Ketuk Lanjutkan Order.' },
      { shot: 'menuju', title: 'Mulai Menuju Alamat Ambil', caption: 'Ketuk saat berangkat ke alamat pengambilan.', tap: send.menuju, say: 'Saat berangkat, ketuk Mulai Menuju Alamat Ambil.' },
      { shot: 'tiba', title: 'Tiba Di Alamat Ambil', caption: 'Ketuk setelah sampai di tempat pengirim.', tap: send.tiba, say: 'Sampai di tempat pengirim, ketuk Tiba Di Alamat Ambil.' },
      { shot: 'ambil', title: 'Pesanan Sudah Diambil', caption: 'Ketuk setelah barang kamu terima.', tap: send.ambil, say: 'Barang sudah kamu terima? Ketuk Pesanan Sudah Diambil.' },
      { shot: 'rincian', title: 'Isi rincian barang', caption: 'Isi jumlah barang, pilih satuan, lalu tulis deskripsinya.', look: send.rincian, say: 'Isi jumlah barang, pilih satuannya, lalu tulis deskripsi barangnya.' },
      { shot: 'validasi', title: 'Ketuk Validasi Barang', caption: 'Wajib untuk Ed\u00a0Send, supaya ukuran barang tercatat.', tap: send.validasi, say: 'Berikutnya ketuk Validasi Barang. Untuk Ed Send, langkah ini wajib.' },
      { shot: 'foto-barang', title: 'Foto barang di atas motor', caption: 'Letakkan barang di atas motor supaya ukurannya bisa dibandingkan.', tap: send['foto-barang'], say: 'Letakkan barang di atas motor, lalu ketuk Ambil Foto Barang.' },
      { shot: 'ukuran', title: 'Pilih ukuran', caption: 'Kecil tanpa isi angka. Sedang dan Besar diminta mengisi berat.', tap: send.ukuran, say: 'Pilih ukurannya dibanding motor. Kecil tidak perlu isi angka. Sedang dan Besar diminta mengisi berat.' },
      { shot: 'simpan', title: 'Simpan Validasi', caption: 'Setelah foto dan ukuran terisi, simpan.', tap: send.simpan, say: 'Lalu ketuk Simpan Validasi.' },
      { shot: 'diambil', title: 'Ketuk Pesanan Diambil', caption: 'Tulisan Tervalidasi muncul di bawah tombol Validasi Barang.', tap: send.diambil, say: 'Kalau sudah ada tulisan Tervalidasi, ketuk Pesanan Diambil.' },
      { shot: 'antar', title: 'Menuju Customer', caption: 'Ketuk saat berangkat mengantar ke alamat tujuan.', tap: send.antar, say: 'Berangkat ke alamat tujuan, ketuk Menuju Customer.' },
      { shot: 'sampai', title: 'Tiba Di Customer', caption: 'Ketuk setelah sampai di alamat tujuan.', tap: send.sampai, say: 'Sesudah sampai, ketuk Tiba Di Customer.' },
      { shot: 'serah', title: 'Selesaikan Pesanan', caption: 'Pastikan barang diterima. Foto serah terima opsional.', tap: send.serah, say: 'Pastikan barang sudah diterima, lalu ketuk Selesaikan Pesanan. Foto serah terima boleh diambil sebagai bukti.' },
      { shot: 'beres', title: 'Pesanan selesai', caption: 'Invoice final dan siap dikirim ke pelanggan.', done: true, say: 'Selesai! Invoice sudah final.' },
    ],
    recap: ['Validasi Barang wajib untuk Ed Send.', 'Foto barang di atas motor.', 'Pilih ukuran apa adanya.'],
    outro: ['Yang perlu diingat.', 'Validasi Barang wajib untuk Ed Send.', 'Foto barangnya di atas motor.', 'Dan pilih ukuran apa adanya.', 'Ada yang bingung? Tanya Admin Cak Ed. Semangat narik!'],
  },
  {
    id: 'proses-bike', title: 'Proses Order Ed\u00a0Bike', subtitle: 'Jemput dan antar penumpang.',
    intro: 'Halo, Mitra Cak Ed! Order Ed Bike langkahnya paling singkat. Yuk, kita lihat dari jemput sampai tujuan.',
    scenes: [
      { shot: 'beranda', title: 'Ketuk Lanjutkan Order', caption: 'Buka order Ed Bike dari kartu Order Aktif.', tap: bike.beranda, say: 'Buka ordernya dari Beranda. Ketuk Lanjutkan Order.' },
      { shot: 'menuju', title: 'Mulai Menuju Alamat Jemput', caption: 'Ketuk saat berangkat menjemput. Perlu tanya lokasi? Pakai Chat Pelanggan atau WhatsApp.', tap: bike.menuju, say: 'Saat berangkat, ketuk Mulai Menuju Alamat Jemput. Kalau perlu tanya lokasi, ada tombol Chat Pelanggan dan WhatsApp di halaman ini.' },
      { shot: 'tiba', title: 'Tiba Di Alamat Jemput', caption: 'Ketuk setelah sampai di titik jemput.', tap: bike.tiba, say: 'Sampai di titik jemput, ketuk Tiba Di Alamat Jemput.' },
      { shot: 'antar', title: 'Menuju Alamat Tujuan', caption: 'Ketuk setelah penumpang naik dan siap berangkat.', tap: bike.antar, say: 'Penumpang sudah naik dan pakai helm? Ketuk Menuju Alamat Tujuan.' },
      { shot: 'selesai', title: 'Ketuk Selesai', caption: 'Ketuk setelah penumpang sampai di tujuan.', tap: bike.selesai, say: 'Setelah penumpang sampai di tujuan, ketuk Selesai.' },
      { shot: 'serah', title: 'Pastikan pembayaran sesuai', caption: 'Terima pembayaran, lalu ketuk Selesai sekali lagi. Foto opsional.', tap: bike.serah, say: 'Pastikan pembayarannya sesuai, lalu ketuk Selesai sekali lagi. Fotonya boleh dilewati.' },
      { shot: 'beres', title: 'Order selesai', caption: 'Invoice final dan siap dikirim ke pelanggan.', done: true, say: 'Order selesai! Invoice sudah final dan bisa dikirim ke pelanggan.' },
    ],
    recap: ['Tidak ada langkah foto nota.', 'Ketuk progress sesuai kondisi di lapangan.', 'Utamakan keselamatan penumpang.'],
    outro: ['Jadi, ingat ya.', 'Ed Bike tidak perlu foto nota.', 'Ketuk progress sesuai kondisi di lapangan.', 'Dan utamakan keselamatan penumpang.', 'Ada yang bingung? Tanya Admin Cak Ed. Semangat narik!'],
  },
  {
    id: 'proses-car', title: 'Proses Order Ed\u00a0Car', subtitle: 'Jemput dan antar pelanggan dengan mobil.',
    intro: 'Halo, Mitra Cak Ed! Kali ini cara mengerjakan order Ed Car, untuk kamu yang mengantar pelanggan dengan mobil.',
    scenes: [
      { shot: 'beranda', title: 'Ketuk Lanjutkan Order', caption: 'Buka order Ed Car dari kartu Order Aktif.', tap: car.beranda, say: 'Buka ordernya dari Beranda. Ketuk Lanjutkan Order.' },
      { shot: 'menuju', title: 'Mulai Menuju Alamat Jemput', caption: 'Ada jadwal jemput? Berangkat lebih awal supaya tidak terlambat.', tap: car.menuju, say: 'Saat berangkat, ketuk Mulai Menuju Alamat Jemput. Kalau ada jadwal jemput, berangkatlah lebih awal.' },
      { shot: 'tiba', title: 'Tiba Di Alamat Jemput', caption: 'Ketuk setelah sampai, lalu kabari pelanggan.', tap: car.tiba, say: 'Sampai di lokasi, ketuk Tiba Di Alamat Jemput, lalu kabari pelanggan.' },
      { shot: 'antar', title: 'Menuju Alamat Tujuan', caption: 'Ketuk setelah semua penumpang naik.', tap: car.antar, say: 'Semua penumpang sudah naik? Ketuk Menuju Alamat Tujuan.' },
      { shot: 'selesai', title: 'Ketuk Selesai', caption: 'Ketuk setelah sampai di tujuan.', tap: car.selesai, say: 'Sesudah sampai di tujuan, ketuk Selesai.' },
      { shot: 'serah', title: 'Pastikan pembayaran sesuai', caption: 'Cek juga barang penumpang jangan sampai tertinggal.', tap: car.serah, say: 'Pastikan pembayarannya sesuai dan tidak ada barang yang tertinggal, lalu ketuk Selesai sekali lagi.' },
      { shot: 'beres', title: 'Order selesai', caption: 'Invoice final dan siap dikirim ke pelanggan.', done: true, say: 'Order selesai! Invoice sudah final dan bisa dikirim ke pelanggan.' },
    ],
    recap: ['Perhatikan jadwal jemput.', 'Ketuk progress sesuai kondisi di lapangan.', 'Cek barang penumpang sebelum berpisah.'],
    outro: ['Yang perlu diingat.', 'Perhatikan jadwal jemput.', 'Ketuk progress sesuai kondisi di lapangan.', 'Dan cek barang penumpang sebelum berpisah.', 'Ada yang bingung? Tanya Admin Cak Ed. Semangat narik!'],
  },
  {
    id: 'proses-random', title: 'Proses Order Ed\u2011Random', subtitle: 'Membantu pelanggan di satu lokasi.',
    intro: 'Halo, Mitra Cak Ed! Ed Random itu order bantuan. Pelanggan butuh dibantu, dan kamu mengerjakannya di satu lokasi.',
    scenes: [
      { shot: 'beranda', title: 'Ketuk Lanjutkan Order', caption: 'Buka order Ed-Random dari kartu Order Aktif.', tap: random.beranda, say: 'Buka ordernya dari Beranda. Ketuk Lanjutkan Order, lalu baca dulu bantuan yang diminta.' },
      { shot: 'menuju', title: 'Mulai Menuju Lokasi Bantuan', caption: 'Ketuk saat berangkat ke lokasi.', tap: random.menuju, say: 'Saat berangkat, ketuk Mulai Menuju Alamat Lokasi Bantuan.' },
      { shot: 'tiba', title: 'Tiba Di Lokasi Bantuan', caption: 'Ketuk setelah sampai di lokasi pelanggan.', tap: random.tiba, say: 'Sampai di lokasi, ketuk Tiba Di Alamat Lokasi Bantuan.' },
      { shot: 'kerja', title: 'Mulai Mengerjakan', caption: 'Ketuk tepat saat mulai. Waktu pengerjaan dihitung dari sini.', tap: random.kerja, say: 'Siap mulai? Ketuk Mulai Mengerjakan. Waktu pengerjaan dihitung dari sini, jadi ketuk tepat saat kamu mulai.' },
      { shot: 'selesai', title: 'Ketuk Selesai', caption: 'Ketuk setelah bantuan benar-benar beres.', tap: random.selesai, say: 'Kalau bantuannya sudah beres, ketuk Selesai.' },
      { shot: 'hasil', title: 'Foto hasil wajib', caption: 'Foto hasil pekerjaan sebagai bukti untuk pelanggan dan Admin.', tap: random.hasil, say: 'Ambil foto hasil pekerjaannya. Untuk Ed Random, foto ini wajib sebagai bukti.' },
      { shot: 'serah', title: 'Kirim dan selesai', caption: 'Cek fotonya jelas, lalu ketuk Selesai.', tap: random.serah, say: 'Cek fotonya sudah jelas, lalu ketuk Selesai.' },
      { shot: 'beres', title: 'Order selesai', caption: 'Lewat 30 menit sejak mulai mengerjakan, berlaku biaya tambahan durasi.', done: true, say: 'Order selesai! Oh iya, lewat tiga puluh menit sejak mulai mengerjakan, berlaku biaya tambahan durasi.' },
    ],
    recap: ['Baca permintaan sebelum berangkat.', 'Ketuk Mulai Mengerjakan tepat waktu.', 'Foto hasil wajib.'],
    outro: ['Jadi, ingat ya.', 'Baca permintaannya sebelum berangkat.', 'Ketuk Mulai Mengerjakan tepat waktu.', 'Dan foto hasil itu wajib.', 'Ada yang bingung? Tanya Admin Cak Ed. Semangat narik!'],
  },
];
