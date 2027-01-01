import type { Guide } from './types.js';

/** Panduan Merchant (Cak Ed, 16 Nov 2026). Texts of buttons and messages are copied from the real screens (src/web/views/merchant-*.ts, register-merchant.ts).
 * When a Merchant screen changes, change its chapter here and its `checked` date; tests/guide-coverage.test.ts fails for a screen without a chapter. */
export const merchantGuide: Guide = {
  role: 'merchant',
  title: 'Panduan Dan FAQ',
  intro: 'Cara memakai Portal Merchant Cak Ed langkah demi langkah: pendaftaran, order, produk, promo, banner, cabang, dan laporan. Ketuk bab, atau cari kata kunci. Contoh bergambar bisa diputar ulang.',
  chapters: [
    {
      id: 'mulai', title: 'Daftar Dan Masuk', summary: 'Mendaftarkan outlet, menunggu persetujuan, masuk dengan Google, memasang aplikasi.', routes: [], checked: '2026-11-16',
      features: ['Pendaftaran merchant (Nama Pemilik, WhatsApp, Email Akun Google, Nama Outlet, Jenis Usaha, Alamat, Desa, Kategori, Logo, Foto Depan, Pin Lokasi)', 'Pertanyaan "Ya, Ini Outlet Saya"', 'Persetujuan Admin', 'Masuk dengan Google atau cara lain yang aktif', 'Kode OTP', 'Memasang aplikasi', 'Keluar'],
      blocks: [
        { kind: 'p', text: 'Satu outlet punya satu pendaftaran. Satu email dan satu nomor WhatsApp hanya bisa dipakai untuk satu akun Merchant, dan tidak boleh sama dengan akun Driver.' },
        { kind: 'steps', title: 'Mendaftar', items: [
          'Di halaman masuk portal Merchant, ketuk Daftar Merchant.',
          'Isi Nama Pemilik, Nomor WhatsApp (dihubungi Admin Cak Ed), dan Email Akun Google. Email ini yang nanti dipakai untuk masuk.',
          'Isi Nama Outlet, pilih Jenis Usaha (Makanan Dan Minuman atau Toko Dan Belanja), lalu isi Alamat Outlet dan Desa/Kelurahan. Ketik huruf pertama desa lalu pilih dari daftar.',
          'Pilih Kategori Usaha. Kategori muncul setelah Jenis Usaha dipilih.',
          'Unggah Logo Outlet dan Foto Depan Outlet/Toko (JPG atau PNG). Keduanya wajib.',
          'Pin Lokasi Outlet (opsional): geser peta sampai titik di tengah tepat di outlet.',
          'Centang persetujuan, lalu ketuk Kirim Pendaftaran.',
        ] },
        { kind: 'note', tone: 'info', title: 'Muncul pertanyaan "Outlet Ini Mungkin Sudah Ada Di Data Cak Ed"?', text: 'Driver Cak Ed pernah mendata banyak outlet. Jika nama outlet Anda mirip, daftar outlet muncul. Bila itu outlet Anda, ketuk "Ya, Ini Outlet Saya" dan Admin akan menghubungkannya ke akun Anda. Bila bukan, abaikan saja.' },
        { kind: 'p', text: 'Setelah dikirim, Admin memverifikasi pendaftaran. Bila disetujui, masuklah dengan akun Google yang sama dengan email yang Anda daftarkan.' },
        { kind: 'list', title: 'Cara masuk', items: [
          'Login Dengan Google: email Google harus sudah terdaftar. Google tidak membuat akun baru.',
          'Masuk Dengan WhatsApp: ketik nomor WhatsApp terdaftar, ketuk Buka WhatsApp, lalu kirim pesan yang sudah terisi tanpa diubah. Kembali ke halaman login dan Anda langsung masuk. Pesan harus dikirim dari nomor yang Anda ketik.',
          'Bila tombol WhatsApp tidak tampil, pakai kolom satu baris: ketik username, email, atau nomor WhatsApp. Isi kata sandi, atau ketuk Kirim Kode OTP bila tombol itu yang muncul.',
          'Admin bisa mematikan salah satu cara masuk. Bila muncul pesan seperti "Login Dengan Email Belum Aktif", pakai cara lain yang tersedia di layar.',
        ] },
        { kind: 'list', title: 'Pemasangan dan keluar', items: [
          'Pasang Aplikasi Cak Ed Merchant: buka menu Saya lalu ketuk barisnya. Baris ini hilang bila aplikasi sudah terpasang.',
          'Keluar: tombol Keluar ada di paling bawah menu Saya.',
        ] },
        { kind: 'note', tone: 'warn', title: 'Keamanan', text: 'Jangan bagikan kode OTP atau akses akun Google Anda ke siapa pun, termasuk yang mengaku dari Cak Ed. Jangan pernah mengirim pesan "MASUK MERCHANT CAK ED" yang diberikan orang lain: pesan itu membuka akun toko Anda di HP mereka.' },
      ],
      faq: [
        { q: 'Berapa lama pendaftaran disetujui?', a: 'Admin memverifikasi secara manual. Bila belum ada kabar, hubungi Admin lewat nomor WhatsApp Cak Ed yang tertera. Selama belum disetujui, Anda belum bisa masuk ke portal.' },
        { q: 'Apakah satu pemilik bisa mendaftarkan beberapa outlet?', a: 'Bisa, tapi setiap outlet punya pendaftaran sendiri dengan nama berbeda, dan email serta nomor WhatsApp tidak boleh sama dengan pendaftaran lain. Untuk lokasi tambahan dari usaha yang sama, lebih mudah memakai Cabang (lihat bab Cabang Dan Jadwal).' },
        { q: 'Saya salah mengisi pendaftaran, bagaimana?', a: 'Hubungi Admin sebelum disetujui. Setelah masuk, nama dan nomor WhatsApp usaha bisa diubah sendiri di menu Saya, Profil Usaha.' },
        { q: 'Email Google saya tidak diterima untuk masuk, kenapa?', a: 'Email yang dipakai untuk masuk harus sama persis dengan email yang didaftarkan dan sudah disetujui Admin. Coba akun Google lain yang Anda daftarkan, atau hubungi Admin.' },
        { q: 'Kode OTP tidak masuk, apa yang dicek?', a: 'Pastikan email atau nomor WhatsApp benar dan terdaftar, tunggu hitungan kirim ulang selesai, lalu ketuk kirim ulang. Jangan minta kode berkali-kali dalam waktu singkat.' },
      ],
    },
    {
      id: 'beranda', title: 'Mengenal Beranda', summary: 'Status toko, hitungan order aktif, dan ringkasan 30 hari.', routes: ['/beranda'], checked: '2026-11-16',
      features: ['Nama usaha, logo, cabang, lencana verifikasi', 'Saklar Status Toko', 'Ringkasan jumlah cabang yang buka', 'Hitungan Order Baru, Diproses, Siap Diambil', 'Ringkasan Penjualan 30 Hari', 'Saldo Berjalan', 'Rating', 'Tiga Order Masuk terbaru dan Lihat Semua', 'Lengkapi profil bila belum ada'],
      blocks: [
        { kind: 'demo', id: 'toko' },
        { kind: 'list', title: 'Bagian atas', items: [
          'Nama usaha, logo, dan nama cabang. Bila belum punya logo, tampil inisial nama usaha.',
          'Lencana verifikasi: Menunggu Verifikasi, Terverifikasi, atau Ditolak.',
          'Status Toko: satu saklar bila usaha punya satu cabang. Geser untuk Buka atau Tutup Sementara. Bila cabang lebih dari satu, tampil "Cabang Buka: x dari y" dan ketukan membuka menu Cabang, karena setiap cabang punya status sendiri.',
        ] },
        { kind: 'list', title: 'Isi halaman', items: [
          'Tiga angka: Order Baru, Diproses, dan Siap Diambil. Ketuk salah satunya untuk membuka menu Order. Tanda "—" berarti data belum bisa dimuat.',
          'Ringkasan Penjualan 30 Hari Terakhir: Order Selesai, Total Penjualan, Biaya Admin (potongan Cak Ed dari order selesai), Saldo Berjalan, dan Rating.',
          'Order Masuk: tiga order aktif terbaru dengan kode, jumlah item, nama pelanggan, dan waktu. Ketuk Lihat Semua untuk daftar lengkap.',
        ] },
        { kind: 'note', tone: 'info', title: 'Tutup Sementara', text: 'Pakai saklar ini untuk libur atau tutup mendadak. Jam buka dan tutup harian diatur terpisah di menu Cabang Dan Jadwal.' },
      ],
      faq: [
        { q: 'Kenapa angka order di Beranda tertulis "—"?', a: 'Data order sementara tidak bisa dimuat, biasanya karena sinyal. Muat ulang halaman. Daftar lengkap tetap ada di menu Order.' },
        { q: 'Apa arti "Biaya Admin"?', a: 'Biaya yang ditahan Cak Ed dari setiap order selesai. Total Penjualan dikurangi Biaya Admin adalah perkiraan pendapatan bersih Anda.' },
        { q: 'Saklar Status Toko tidak muncul, hanya ada tulisan "Cabang Buka"?', a: 'Itu terjadi bila usaha punya lebih dari satu cabang. Atur buka atau tutup masing-masing cabang di Saya, Cabang Dan Jadwal.' },
        { q: 'Rating saya "Belum Ada Penilaian", kenapa?', a: 'Rating muncul setelah pelanggan memberi penilaian pertama pada pesanan yang selesai.' },
      ],
    },
    {
      id: 'order', title: 'Order Masuk', summary: 'Menerima, memproses, menandai siap diambil, dan menolak order.', routes: ['/order'], checked: '2026-12-22',
      features: ['Tab Masuk dan Riwayat beserta jumlahnya', 'Kartu order (kode, pelanggan, item, waktu, lencana)', 'Rincian order (Pesanan, Item, Catatan)', 'Mulai Diproses', 'Tandai Siap Diambil', 'Tolak Order dengan alasan', 'Nomor halaman', 'Filter tanggal, layanan, driver', 'Pesan Lengkapi Profil Dulu'],
      blocks: [
        { kind: 'demo', id: 'proses-order' },
        { kind: 'steps', title: 'Memproses order', items: [
          'Buka menu Order. Tab Masuk berisi order yang masih berjalan, tab Riwayat berisi yang sudah selesai atau batal.',
          'Ketuk order berlencana Baru untuk membuka rinciannya: nama pelanggan, waktu masuk, catatan, dan daftar item dengan harga.',
          'Di kartu Item, satu produk bisa punya beberapa request. Tiap baris menulis jumlah porsinya di depan, misalnya 1× Tanpa Mie dan 2× Kuah Nyemek. Catatan pelanggan ada di bawah request itu.',
          'Kartu Progress menunjukkan sampai mana driver mengerjakan order ini beserta jamnya. Ketuk panahnya untuk melihat semua langkah.',
          'Ketuk Mulai Diproses saat Anda mulai menyiapkan pesanan. Lencana berubah menjadi Diproses.',
          'Setelah pesanan selesai dibungkus, ketuk Tandai Siap Diambil. Lencana menjadi Siap Diambil dan driver mengambil pesanan di toko Anda.',
        ] },
        { kind: 'list', title: 'Dua lencana pada kartu order', items: [
          'Lencana tahap persiapan (Baru, Diproses, Siap Diambil) adalah pekerjaan Anda.',
          'Lencana status order di sebelahnya (misalnya pencarian driver, dalam perjalanan, selesai, batal) mengikuti perjalanan pesanan secara keseluruhan.',
        ] },
        { kind: 'steps', title: 'Menolak order', items: [
          'Buka rincian order, ketuk Tolak Order.',
          'Tulis Alasan Penolakan (minimal 3 karakter). Alasan dikirim ke Admin sebagai catatan pembatalan.',
          'Ketuk Tolak Order. Order langsung dibatalkan tanpa biaya untuk pelanggan.',
        ] },
        { kind: 'note', tone: 'warn', title: 'Tolak hanya bila perlu', text: 'Penolakan membatalkan order seketika dan tidak dikembalikan ke Admin. Bila stok habis atau toko harus tutup, lebih baik tutup toko sementara sebelum pesanan berikutnya masuk.' },
        { kind: 'p', text: 'Order selesai, dibatalkan, atau gagal tidak lagi punya tombol proses atau tolak. Daftar dibagi per halaman: ketuk nomor halaman untuk order yang lebih lama, atau pakai Filter tanggal, layanan, dan driver.' },
      ],
      faq: [
        { q: 'Bagaimana saya tahu ada order baru?', a: 'Lihat angka Order Baru di Beranda atau tab Masuk di menu Order. Biasakan membuka aplikasi selama jam buka toko.' },
        { q: 'Saya salah mengetuk Mulai Diproses, bisa dibatalkan?', a: 'Tidak ada tombol untuk mundur satu tahap. Lanjutkan ke Tandai Siap Diambil seperti biasa, atau hubungi Admin bila ada masalah dengan pesanan.' },
        { q: 'Apa yang terjadi setelah saya menandai Siap Diambil?', a: 'Driver Cak Ed mengambil pesanan di toko Anda dan mengantarkannya ke pelanggan. Status order di kartu mengikuti perjalanannya sampai selesai.' },
        { q: 'Muncul "Lengkapi Profil Dulu" di menu Order, kenapa?', a: 'Profil usaha belum dibuat. Buka menu Saya dan isi formulir Lengkapi Profil Usaha, lalu kembali ke Order.' },
        { q: 'Pelanggan membatalkan pesanan, di mana saya melihatnya?', a: 'Order yang batal pindah ke tab Riwayat dengan status batal. Tidak ada tindakan yang perlu Anda lakukan.' },
      ],
    },
    {
      id: 'produk', title: 'Produk, Foto, Dan Variasi', summary: 'Menambah dan mengubah produk, foto, variasi harga, dan pilihan tambahan.', routes: ['/produk'], checked: '2026-11-16',
      features: ['Daftar produk dengan foto kecil, harga, kategori, lencana Nonaktif', 'Tambah Produk', 'Ubah produk', 'Foto Produk sampai 9 foto', 'Variasi & Harga sampai 3 grup dan 200 kombinasi', 'Pilihan Tambahan (grup, pilihan, tambahan harga, aktif atau nonaktif, hapus grup)', 'Status Aktif atau Nonaktif', 'Pilih Cabang bila lebih dari satu'],
      blocks: [
        { kind: 'demo', id: 'tambah-produk' },
        { kind: 'steps', title: 'Menambah produk', items: [
          'Buka menu Produk, ketuk Tambah Produk.',
          'Isi Nama Produk dan Harga (Rp). Kategori dan Deskripsi boleh dikosongkan. Bila usaha punya lebih dari satu cabang, pilih Cabang dulu.',
          'Ketuk Tambah Produk. Formulir terbuka lagi sebagai Ubah Produk supaya Anda bisa langsung mengisi foto, variasi, dan pilihan tambahan.',
        ] },
        { kind: 'list', title: 'Foto Produk', items: [
          'Ketuk Tambah Foto, pilih gambar. Sampai 9 foto per produk dan foto pertama menjadi foto utama.',
          'Ketuk ikon silang pada foto untuk menghapus.',
          'Produk yang belum punya foto tampil dengan kotak kosong di daftar.',
        ] },
        { kind: 'list', title: 'Variasi & Harga', items: [
          'Untuk produk yang punya beberapa varian, misalnya Rasa dan Ukuran. Sampai 3 grup, dan jumlah kombinasi maksimal 200.',
          'Isi Nama Grup dan Opsi dipisah koma (contoh: Original, Keju, Coklat). Tabel kombinasi muncul otomatis.',
          'Isi harga setiap kombinasi. Kombinasi yang tidak dijual cukup diubah dari Dijual menjadi Nonaktif.',
          'Ketuk Simpan Variasi & Harga. Bila ada kombinasi tanpa harga, muncul pesan "Harga Belum Diisi Untuk … Kombinasi".',
        ] },
        { kind: 'list', title: 'Pilihan Tambahan', items: [
          'Untuk tambahan yang bisa dipilih pelanggan, misalnya Topping. Ketuk + Tambah Grup Pilihan.',
          'Isi Nama Grup Pilihan, Tipe Pilihan (Pilih Satu atau Pilih Beberapa), dan apakah Wajib atau Opsional dipilih.',
          'Di dalam grup, ketuk + Tambah Pilihan, isi Nama Pilihan dan Tambahan Harga (Rp, boleh 0).',
          'Setiap pilihan bisa Dinonaktifkan atau Diaktifkan lagi. Hapus Grup menghapus seluruh grup.',
        ] },
        { kind: 'note', tone: 'info', title: 'Variasi atau Pilihan Tambahan?', text: 'Variasi mengubah harga dasar produk (setiap kombinasi punya harga sendiri). Pilihan Tambahan menambah biaya di atas harga produk, dan pelanggan bisa memilih satu atau beberapa.' },
        { kind: 'p', text: 'Untuk menyembunyikan produk tanpa menghapusnya (misalnya stok habis), ketuk Ubah, ubah Status menjadi Nonaktif, lalu Simpan Produk. Lencana Nonaktif tampil di daftar.' },
      ],
      faq: [
        { q: 'Kenapa saya tidak bisa menambah foto saat membuat produk baru?', a: 'Foto, variasi, dan pilihan tambahan membutuhkan produk yang sudah tersimpan. Ketuk Tambah Produk dulu, lalu formulir terbuka lagi dengan bagian itu aktif.' },
        { q: 'Bagaimana menghapus produk?', a: 'Tidak ada tombol hapus produk. Ubah Status menjadi Nonaktif supaya produk tidak tampil di Marketplace tetapi datanya tetap tersimpan.' },
        { q: 'Foto saya ditolak, kenapa?', a: 'Pesan "Foto Tidak Dapat Diproses." biasanya karena berkas bukan gambar JPG atau PNG, atau tidak bisa dibaca. Pilih foto lain atau kecilkan ukurannya.' },
        { q: 'Muncul "Kombinasinya … Terlalu Banyak", apa solusinya?', a: 'Jumlah kombinasi opsi melebihi 200. Kurangi opsi pada salah satu grup, atau pecah menjadi produk terpisah.' },
        { q: 'Kenapa kolom Cabang tidak ada di formulir produk?', a: 'Kolom itu hanya muncul bila usaha punya lebih dari satu cabang. Dengan satu cabang, produk otomatis masuk ke cabang itu.' },
      ],
    },
    {
      id: 'promo', title: 'Promo Diskon', summary: 'Diskon persen, nominal, atau gratis ongkir yang berlaku otomatis.', routes: ['/promosi', '/promo'], checked: '2026-12-22',
      features: ['Tab Promo dan Banner Iklan', 'Daftar promo dengan ringkasan diskon dan lencana Aktif atau Nonaktif', 'Tambah Promo', 'Jenis Diskon Persen, Nominal Tetap, Gratis Ongkir', 'Maks. Potongan', 'Minimal Belanja', 'Mulai dan Berakhir (opsional)', 'Berlaku Untuk Produk (opsional)', 'Ubah dan nonaktifkan promo'],
      blocks: [
        { kind: 'demo', id: 'tambah-promo' },
        { kind: 'p', text: 'Promo berlaku otomatis saat checkout pelanggan memenuhi syarat. Pelanggan tidak perlu memasukkan kode apa pun.' },
        { kind: 'note', tone: 'info', title: 'Promo ditanggung toko', text: 'Tagihan pelanggan berkurang sebesar promo, dan driver membayar toko sebesar harga belanja dikurangi promo. Angkanya tampil di detail order sebagai Dibayar Driver.' },
        { kind: 'steps', title: 'Membuat promo', items: [
          'Buka menu Promosi, pastikan tab Promo aktif, lalu ketuk Tambah Promo.',
          'Isi Nama Promo. Nama ini tampil ke pelanggan, misalnya "Diskon Akhir Bulan".',
          'Pilih Jenis Diskon lalu isi besarannya (lihat daftar di bawah).',
          'Isi Minimal Belanja (Rp). Isi 0 bila tanpa syarat.',
          'Jika perlu, isi Mulai dan Berakhir. Kosongkan bila promo tidak dibatasi waktu.',
          'Jika perlu, centang produk di Berlaku Untuk Produk. Kosongkan semua untuk berlaku ke seluruh cabang.',
          'Ketuk Simpan. Pesan "Promo Disimpan." muncul.',
        ] },
        { kind: 'list', title: 'Tiga jenis diskon', items: [
          'Persen: isi Besar Diskon (%) dan, bila perlu, Maks. Potongan (Rp) sebagai batas atas. Kosongkan bila tidak ada batas.',
          'Nominal Tetap: isi Besar Diskon (Rp), potongan yang sama untuk setiap order yang memenuhi syarat.',
          'Gratis Ongkir: isi Nominal Gratis Ongkir (Rp, minimal 1.000). Potongan diambil dari ongkos kirim, bukan harga produk, dan dibatasi sebesar ongkir atau total belanja, mana yang lebih kecil.',
        ] },
        { kind: 'note', tone: 'info', text: 'Untuk mengubah atau mematikan promo, ketuk Ubah pada promo itu. Pada formulir ubah ada pilihan Status Aktif atau Nonaktif.' },
      ],
      faq: [
        { q: 'Apakah pelanggan harus memasukkan kode promo?', a: 'Tidak. Promo berlaku otomatis bila isi keranjang memenuhi syarat Minimal Belanja dan produknya sesuai.' },
        { q: 'Bagaimana menghentikan promo sementara?', a: 'Ketuk Ubah pada promo, ubah Status menjadi Nonaktif, lalu Simpan. Bisa diaktifkan lagi kapan saja.' },
        { q: 'Apa bedanya Maks. Potongan dengan Minimal Belanja?', a: 'Minimal Belanja adalah syarat agar promo berlaku. Maks. Potongan adalah batas rupiah dari diskon persen, supaya diskon tidak membesar pada belanja yang sangat besar.' },
        { q: 'Promo saya tidak berlaku untuk semua produk, kenapa?', a: 'Bila Anda mencentang produk di Berlaku Untuk Produk, promo hanya berlaku untuk produk itu. Kosongkan semua centang untuk berlaku ke seluruh cabang.' },
        { q: 'Bisa membuat beberapa promo sekaligus?', a: 'Bisa. Buat promo satu per satu dengan Tambah Promo. Setiap promo tampil di daftar dengan ringkasannya.' },
      ],
    },
    {
      id: 'banner', title: 'Banner Iklan Berbayar', summary: 'Menampilkan toko di halaman depan Marketplace: pilih penempatan, transfer, unggah bukti.', routes: ['/banner'], checked: '2026-11-16',
      features: ['Cara Kerja', 'Ajukan Banner Baru', 'Pilih Penempatan dengan harga dan durasi', 'Gambar Banner', 'Bukti Transfer Pembayaran', 'Kirim Pengajuan', 'Konfirmasi lewat WhatsApp', 'Status Menunggu Verifikasi, Aktif, Ditolak', 'Unggah Ulang bukti transfer'],
      blocks: [
        { kind: 'steps', title: 'Mengajukan banner', items: [
          'Buka menu Promosi lalu tab Banner Iklan, ketuk Ajukan Banner Baru.',
          'Pilih Penempatan. Setiap pilihan menampilkan nama, harga, dan lama tayang (hari).',
          'Transfer sesuai nominal ke rekening Cak Ed.',
          'Unggah Gambar Banner dan Bukti Transfer Pembayaran, lalu ketuk Kirim Pengajuan.',
          'WhatsApp terbuka dengan pesan konfirmasi siap kirim ke Admin. Kirim pesannya supaya verifikasi lebih cepat.',
        ] },
        { kind: 'list', title: 'Status pengajuan', items: [
          'Menunggu Verifikasi: Admin sedang memeriksa pembayaran.',
          'Aktif: banner tayang otomatis setelah pembayaran diverifikasi.',
          'Ditolak: tampil tombol Unggah Ulang. Alasan penolakan ditulis di lembar itu. Unggah bukti transfer yang benar lalu ketuk Kirim Ulang.',
        ] },
        { kind: 'note', tone: 'warn', text: 'Banner tayang hanya setelah Admin memverifikasi pembayaran secara manual. Pengajuan tanpa bukti transfer tidak bisa dikirim.' },
      ],
      faq: [
        { q: 'Muncul "Belum Ada Opsi Penempatan Banner Yang Tersedia", kenapa?', a: 'Admin belum membuka penempatan banner. Hubungi Admin Cak Ed.' },
        { q: 'WhatsApp tidak terbuka setelah mengirim pengajuan?', a: 'Pengajuan tetap terkirim. Hubungi Admin lewat WhatsApp secara manual dan sebutkan nama penempatan serta nominal transfer Anda.' },
        { q: 'Berapa lama banner tayang?', a: 'Sesuai durasi hari pada penempatan yang Anda pilih, dihitung sejak banner aktif.' },
        { q: 'Pengajuan saya ditolak, apakah uangnya hilang?', a: 'Baca Alasan Ditolak di lembar Unggah Ulang. Bila hanya bukti transfer yang kurang jelas, unggah ulang. Untuk pertanyaan soal uang, hubungi Admin.' },
      ],
    },
    {
      id: 'cabang', title: 'Cabang Dan Jadwal', summary: 'Jam buka harian, jadwal per hari, dan status buka atau tutup tiap cabang.', routes: ['/cabang'], checked: '2026-11-16',
      features: ['Daftar cabang (nama, alamat, jam buka, lencana Buka atau Tutup Sementara)', 'Tambah Cabang', 'Ubah cabang', 'Jam Buka dan Jam Tutup otomatis', 'Status Buka Sementara', 'Jadwal Mingguan per hari', 'Pesan Lengkapi Profil Dulu'],
      blocks: [
        { kind: 'p', text: 'Kebanyakan merchant hanya punya satu lokasi, dan cabang pertama dibuat otomatis saat profil dibuat. Menu ini dibuka dari Saya, Cabang Dan Jadwal. Tombol kembali di pojok kiri atas membawa Anda ke Saya.' },
        { kind: 'steps', title: 'Menambah atau mengubah cabang', items: [
          'Ketuk Tambah Cabang, atau Ubah pada cabang yang ada.',
          'Isi Nama Cabang dan Alamat.',
          'Isi Jam Buka dan Jam Tutup bila ingin pesanan Marketplace ditutup otomatis di luar jam itu. Kosongkan bila tidak ingin dijadwalkan.',
          'Pada cabang yang sudah ada, atur Status Buka Sementara (Buka atau Tutup).',
          'Ketuk Simpan. Pesan "Cabang Disimpan." muncul.',
        ] },
        { kind: 'steps', title: 'Jadwal berbeda tiap hari', items: [
          'Ketuk Jadwal pada cabang.',
          'Centang hari yang jamnya berbeda dari jadwal harian, lalu isi Buka dan Tutup untuk hari itu.',
          'Hari yang tidak dicentang tetap memakai Jam Buka dan Jam Tutup harian.',
          'Ketuk Simpan Jadwal. Pesan "Jadwal Mingguan Disimpan." muncul.',
        ] },
        { kind: 'note', tone: 'info', title: 'Jam buka tidak sama dengan Tutup Sementara', text: 'Jam Buka dan Jam Tutup mengatur penutupan otomatis harian. Status Tutup Sementara dipakai terpisah untuk libur atau tutup mendadak, dan bisa digeser juga dari Beranda.' },
      ],
      faq: [
        { q: 'Kapan saya perlu menambah cabang?', a: 'Bila usaha yang sama punya lebih dari satu lokasi. Setiap cabang punya alamat, jam, dan status sendiri. Produk dan promo bisa dipilihkan cabangnya.' },
        { q: 'Toko saya buka sampai tengah malam, bagaimana mengisinya?', a: 'Isi Jam Tutup sesuai jam tutup Anda. Bila ragu apakah jam tengah malam diterima, hubungi Admin.' },
        { q: 'Toko tutup padahal belum jam tutup, kenapa?', a: 'Cek Status Buka Sementara pada cabang itu: bila Tutup, toko tidak menerima pesanan. Geser ke Buka dari Beranda atau dari Ubah Cabang.' },
        { q: 'Bisa menghapus cabang?', a: 'Tidak ada tombol hapus cabang. Bila sudah tidak dipakai, ubah Status Buka Sementara menjadi Tutup atau hubungi Admin.' },
      ],
    },
    {
      id: 'keuangan', title: 'Ringkasan Penjualan Dan Tagihan', summary: 'Membaca laporan penjualan 30 hari, tagihan mingguan, dan saldo berjalan.', routes: ['/ringkasan', '/tagihan'], checked: '2026-12-22',
      features: ['Ringkasan Penjualan: Order Selesai, Total Penjualan, Biaya Admin, Perkiraan Pendapatan Bersih', 'Tagihan Mingguan: Saldo Berjalan, riwayat tagihan dan koreksi Admin Keuangan'],
      blocks: [
        { kind: 'p', text: 'Kedua halaman ada di menu Saya: Ringkasan Penjualan dan Tagihan Mingguan. Keduanya hanya untuk dibaca.' },
        { kind: 'list', title: 'Ringkasan Penjualan (30 hari)', items: [
          'Order Selesai (30 Hari): jumlah order yang selesai.',
          'Total Penjualan: harga belanja yang dibayar driver, sudah dikurangi promo toko.',
          'Biaya Admin: potongan Cak Ed dari order selesai, tampil bertanda minus.',
          'Perkiraan Pendapatan Bersih: Total Penjualan dikurangi Biaya Admin. Ini perkiraan, bukan bukti uang sudah dibayarkan.',
        ] },
        { kind: 'list', title: 'Tagihan Mingguan', items: [
          'Saldo Berjalan di bagian atas.',
          'Riwayat berisi dua jenis baris: Tagihan Mingguan (rekap otomatis per periode, lengkap dengan tanggal) dan Koreksi Admin Keuangan (penyesuaian manual, lengkap dengan catatan).',
          'Angka plus berarti menambah saldo, angka minus berarti mengurangi.',
        ] },
        { kind: 'note', tone: 'info', text: 'Laporan ini tidak mencatat transfer atau pencairan. Bila ada selisih dengan catatan Anda, tanyakan ke Admin Cak Ed dengan menyebut periode dan nominalnya.' },
      ],
      faq: [
        { q: 'Kenapa pendapatan bersih disebut "perkiraan"?', a: 'Angkanya dihitung dari penjualan dikurangi Biaya Admin. Koreksi atau penyesuaian dari Admin Keuangan dicatat terpisah di Tagihan Mingguan.' },
        { q: 'Tagihan Mingguan saya kosong, wajar?', a: 'Wajar bila usaha baru atau belum ada periode yang direkap. Tulisan "Belum Ada Riwayat Tagihan." muncul sampai tagihan pertama dibuat.' },
        { q: 'Saldo Berjalan di Beranda dan di Tagihan sama?', a: 'Ya, keduanya menampilkan saldo berjalan usaha Anda.' },
        { q: 'Ada koreksi di riwayat yang saya tidak paham, bagaimana?', a: 'Baca catatan di baris koreksi. Bila masih belum jelas, hubungi Admin Cak Ed.' },
      ],
    },
    {
      id: 'saya', title: 'Menu Saya Dan Profil Usaha', summary: 'Profil, foto, rating, saldo, dan pintu ke menu lain.', routes: ['/saya', '/profil'], checked: '2026-11-16',
      features: ['Kartu profil dengan jenis usaha dan lencana verifikasi', 'Kartu Rating dan Saldo Berjalan', 'Status Usaha Aktif atau Nonaktif', 'Ringkasan Penjualan, Tagihan Mingguan, Profil Usaha, Foto Usaha, Cabang Dan Jadwal, Banner Iklan', 'Ubah Profil Usaha (Nama Usaha, Nomor WhatsApp Usaha)', 'Foto Usaha (Logo, Foto Depan)', 'Pasang Aplikasi', 'Keluar', 'Formulir Lengkapi Profil Usaha', 'Panduan Dan FAQ'],
      blocks: [
        { kind: 'list', title: 'Isi menu Saya', items: [
          'Kartu profil: logo atau inisial, nama usaha, jenis usaha (Resto / Warung atau Toko), dan lencana verifikasi.',
          'Kartu Rating (angka, bintang, jumlah penilaian) dan Saldo Berjalan beserta status Usaha Aktif atau Nonaktif.',
          'Daftar menu: Ringkasan Penjualan, Tagihan Mingguan, Profil Usaha, Foto Usaha, Cabang Dan Jadwal, Banner Iklan, Panduan Dan FAQ, dan Pasang Aplikasi (bila belum terpasang).',
          'Keluar di paling bawah.',
        ] },
        { kind: 'steps', title: 'Mengubah profil usaha', items: [
          'Ketuk Profil Usaha.',
          'Ubah Nama Usaha atau Nomor WhatsApp Usaha. Nomor ini hanya ditampilkan ke tim Cak Ed untuk koordinasi, bukan ke pelanggan.',
          'Ketuk Simpan. Pesan "Profil Usaha Diperbarui." muncul.',
        ] },
        { kind: 'steps', title: 'Mengganti logo dan foto depan', items: [
          'Ketuk Foto Usaha.',
          'Pilih Logo Usaha (tampil sebagai avatar di Marketplace) dan/atau Foto Depan Outlet (tampil sebagai sampul toko). JPG atau PNG.',
          'Ketuk Simpan Foto. Isi setidaknya satu foto, kalau tidak muncul pesan "Unggah Setidaknya Logo Atau Foto Depan."',
        ] },
        { kind: 'note', tone: 'info', title: 'Belum punya profil usaha?', text: 'Bila akun Anda belum punya profil, menu Saya menampilkan formulir Lengkapi Profil Usaha: Nama Usaha, Jenis Usaha, Area Operasional, Alamat Usaha, dan Nomor WhatsApp Usaha (opsional). Isi lalu ketuk Buat Profil Usaha. Menu Order, Produk, dan lainnya baru bisa dipakai setelah itu.' },
      ],
      faq: [
        { q: 'Lencana saya "Menunggu Verifikasi", apakah bisa berjualan?', a: 'Admin masih memeriksa data usaha Anda. Anda bisa menyiapkan produk lebih dulu. Hubungi Admin bila terlalu lama.' },
        { q: 'Lencana saya "Ditolak", apa yang dilakukan?', a: 'Hubungi Admin Cak Ed untuk mengetahui alasan dan data yang perlu dilengkapi.' },
        { q: 'Apakah nomor WhatsApp usaha dilihat pelanggan?', a: 'Tidak. Nomor itu hanya ditampilkan ke tim Cak Ed untuk koordinasi.' },
        { q: 'Kenapa tidak ada baris Pasang Aplikasi?', a: 'Baris itu hanya muncul bila aplikasi belum terpasang. Bila sudah terpasang dari layar utama, baris disembunyikan.' },
        { q: 'Bagaimana mengganti email atau nomor login?', a: 'Tidak bisa diubah sendiri. Hubungi Admin Cak Ed.' },
      ],
    },
    {
      id: 'masalah', title: 'Bila Ada Masalah', summary: 'Pesan yang sering muncul dan cara menanganinya.', routes: [], checked: '2026-11-16',
      features: ['Pesan Lengkapi Profil Dulu', 'Data tidak dapat dimuat dan tombol coba lagi', 'Foto tidak dapat diproses', 'Tidak bisa masuk', 'Menghubungi Admin'],
      blocks: [
        { kind: 'list', title: 'Pesan yang sering muncul', items: [
          '"Lengkapi Profil Dulu": profil usaha belum dibuat. Buka menu Saya dan isi formulirnya.',
          '"… Tidak Dapat Dimuat": biasanya sinyal. Ketuk tombol coba lagi atau muat ulang halaman.',
          '"Foto Tidak Dapat Diproses.": pakai foto JPG atau PNG lain, atau kecilkan ukurannya.',
          '"Login Dengan … Belum Aktif": cara masuk itu dimatikan Admin. Pakai cara lain yang tersedia.',
        ] },
        { kind: 'steps', title: 'Bila halaman terasa macet', items: [
          'Tutup lalu buka lagi aplikasinya.',
          'Pastikan sinyal internet ada.',
          'Bila masih bermasalah, catat pesan di layar atau ambil tangkapan layar, lalu kirim ke Admin Cak Ed lewat WhatsApp.',
        ] },
      ],
      faq: [
        { q: 'Siapa yang dihubungi bila ada masalah dengan pesanan atau pembayaran?', a: 'Admin Cak Ed. Sebutkan kode order (misalnya CED-0142), nama usaha, dan masalahnya.' },
        { q: 'Apakah data saya hilang bila ganti HP?', a: 'Tidak. Data tersimpan di server. Pasang aplikasi lagi di HP baru, lalu masuk dengan akun yang sama.' },
        { q: 'Aplikasi tidak bisa dibuka sama sekali, apa yang dicek?', a: 'Pastikan sinyal ada, lalu coba buka alamat portal Merchant lewat browser. Bila tetap gagal, hubungi Admin.' },
      ],
    },
  ],
};
