import type { Chapter } from './types.js';

/** Bab Admin OPS (dan HRD, yang wewenangnya sama kecuali menu Pengaturan). Teks tombol dan pesan disalin dari layar asli (src/web/views/admin-*.ts, staff-attendance.ts).
 * `permission` mengikuti izin yang dipakai menu di src/web/shell/admin.ts: bab hanya tampil bila akun punya izin itu. */
export const adminOpsChapters: readonly Chapter[] = [
  {
    id: 'mulai', title: 'Mengenal Portal Admin', summary: 'Masuk, menu samping, menu bawah di HP, dan profil.', routes: ['/menu', '/menu/:group', '/profil'], checked: '2026-12-22',
    features: ['Menu samping (layar lebar) dan bilah bawah (HP)', 'Menu samping HP (drawer) dan grup menu', 'Kotak pencarian menu', 'Tab filter satu baris dan pencarian ikon', 'Mode gelap', 'Profil Saya', 'Verifikasi Tambahan dan PIN 6 digit', 'Email Login dan Akun Google', 'Perangkat dan sesi', 'Peran Admin OPS dan HRD'],
    blocks: [
      { kind: 'p', text: 'Portal Admin dipakai Admin OPS, HRD, Admin Keuangan, dan Owner. Menu yang tampil mengikuti izin akun Anda, jadi sebagian menu yang disebut di panduan ini tidak muncul di akun lain. Panduan ini juga hanya menampilkan bab untuk menu yang bisa Anda buka.' },
      { kind: 'list', title: 'Cara berpindah halaman', items: [
        'Layar lebar: menu ada di samping kiri, dikelompokkan menjadi Order, Driver, Mitra, Keuangan, Laporan, Tim, dan Pengaturan. Ketuk nama grup untuk membuka atau menutup isinya.',
        'HP: bilah bawah berisi empat tab sesuai peran Anda (misalnya Dashboard, Order, Absensi, dan Live). Menu lainnya ada di drawer: ketuk ikon tiga garis di kiri atas, lalu ketuk sebuah grup untuk membuka daftar halamannya. Halaman yang sudah ada di bilah bawah tidak diulang di drawer.',
        'Di drawer ada kotak pencarian: ketik nama halaman, hasilnya langsung muncul dari semua grup yang boleh Anda buka.',
        'Titik oranye pada ikon Absensi di bilah bawah berarti Anda belum absen hari ini.',
        'Angka merah pada menu, grup, tab bilah bawah, dan ikon tiga garis adalah jumlah yang menunggu keputusan Anda, misalnya pendaftaran, izin, atau top-up. Angkanya muncul begitu pengajuan masuk dan hilang begitu diputuskan, tanpa memuat ulang halaman.',
      ] },
      { kind: 'list', title: 'Tab filter, pencarian, dan mode gelap', items: [
        'Tab filter di tiap daftar selalu satu baris. Bila lebih lebar dari layar, geser ke samping; tab yang aktif otomatis terlihat.',
        'Di HP, pencarian berupa ikon kaca pembesar di baris yang sama dengan tab. Ketuk ikonnya: tab diganti kolom pencarian. Ketuk X untuk menutup pencarian dan menampilkan tab lagi. Di layar lebar, kolom pencarian selalu terlihat.',
        'Mode gelap: ketuk foto profil di kanan atas, lalu geser saklar Mode Gelap. Pilihan tersimpan di perangkat ini.',
      ] },
      { kind: 'list', title: 'Profil Saya (grup Akun Dan Keamanan)', items: [
        'Verifikasi Tambahan: aksi sensitif meminta PIN 6 digit. Permintaannya muncul di atas halaman yang sedang dibuka; masukkan PIN dan aksi tadi langsung lanjut, tidak perlu diulang. PIN cukup sekali untuk 12 jam selama Anda tidak keluar dari akun. Bila belum punya PIN, verifikasi sekali dengan cara lama (Google atau kata sandi), lalu buat PIN.',
        'Lupa PIN: ketuk Lupa PIN? saat PIN diminta, atau buka Pengaturan lalu PIN Verifikasi. Verifikasi dengan cara lama, lalu buat PIN baru.',
        'Email Login: alamat email untuk masuk lewat kode email. Mengubah email, kata sandi, PIN, atau akun Google meminta PIN yang baru dimasukkan (paling lama 10 menit), supaya HP yang tertinggal tidak bisa dipakai mengambil alih akun.',
        'Akun Google: hubungkan atau putuskan tautan akun Google. Putuskan hanya bila ingin mengganti akun Google.',
        'Perangkat dan sesi: daftar perangkat dan sesi yang pernah masuk. Ketuk Cabut Perangkat atau Cabut Sesi bila ada yang tidak Anda kenal.',
      ] },
      { kind: 'note', tone: 'warn', title: 'Keamanan', text: 'Jangan bagikan PIN, kode OTP, atau kata sandi ke siapa pun. Bila perangkat hilang, cabut perangkatnya dari Profil Saya.' },
    ],
    faq: [
      { q: 'Kenapa menu di akun saya tidak sama dengan yang disebut teman?', a: 'Menu mengikuti peran dan izin akun. Admin OPS dan HRD punya pekerjaan harian yang sama, tetapi pengaturan umum tidak terbuka untuk Admin OPS dan hanya bagian Tarif Dan Layanan yang terbuka untuk HRD. Menu Keuangan dan Akuntansi hanya untuk Admin Keuangan dan Owner.' },
      { q: 'Muncul "Akses Tidak Tersedia", apa artinya?', a: 'Akun Anda tidak punya izin untuk halaman itu. Hubungi Owner bila Anda memang memerlukannya.' },
      { q: 'Di mana saya mencari sebuah halaman bila lupa grupnya?', a: 'Buka drawer menu (ikon tiga garis di kiri atas, HP) atau kotak Cari Menu di menu samping, lalu ketik namanya, atau gunakan panduan ini: ketuk bab yang sesuai lalu ketuk Buka halaman bila tersedia.' },
      { q: 'PIN saya salah terus, bagaimana?', a: 'Ketuk Lupa PIN? di permintaan PIN: verifikasi dulu dengan cara lama, lalu buat PIN 6 digit yang baru. Setelah lima kali salah, PIN terkunci 15 menit.' },
    ],
  },
  {
    id: 'dashboard', title: 'Dashboard', summary: 'Ringkasan hari ini: order, antrean driver, hal yang perlu ditangani, dan keuangan.', routes: ['/dashboard', '/operasional'], checked: '2026-12-15',
    features: ['Sapaan dan ringkasan operasional hari ini', 'Angka Order Hari Ini, Driver ON BID, Order Selesai, Dokumen ≤30 Hari', 'Perlu Perhatian (pendaftaran, perubahan data, top-up, klaim, resign, keluhan, pesan gagal)', 'Peta Live Tracking', 'Progres Order Hari Ini dan saringan status', 'Antrean STAY', 'Jam Sibuk, Order Per Layanan, Kapasitas Driver', 'Keuangan Hari Ini dan Driver Teratas', 'Dokumen SIM/STNK perlu diperpanjang', 'Penutupan Harian 23:59', 'Bagian Ringkasan, Live Tracking, Order & Antrean, Analitik, Keuangan & Lainnya'],
    blocks: [
      { kind: 'p', text: 'Dashboard adalah halaman pertama saat Anda masuk. Tab Ringkasan menampilkan Order Terbaru di kiri, lalu Perlu Perhatian dan Operasional Langsung di kanan, dan di bawahnya grafik. Peta, antrean, analitik, dan keuangan ada di tab Live Tracking, Order & Antrean, Analitik, dan Keuangan & Lainnya.' },
      { kind: 'list', title: 'Yang tampil', items: [
        'Angka utama: Order Hari Ini, Driver ON BID, Order Selesai, dan Dokumen ≤30 Hari (SIM/STNK driver yang akan kedaluwarsa).',
        'Perlu Perhatian: pendaftaran driver menunggu, perubahan data driver menunggu, top-up saldo menunggu verifikasi, klaim transfer menunggu, resign driver menunggu refund, keluhan pelanggan belum selesai, dan pesan WhatsApp gagal terkirim. Ketuk barisnya untuk membuka halaman yang sesuai. Bila kosong tampil "Semua Aman".',
        'Order dengan status Menunggu Admin lebih dari beberapa menit ditandai "Segera Tugaskan Driver".',
        'Order Terbaru: daftar order terakhir. Saring dengan Semua, Menunggu Admin, Berjalan, atau Selesai. Di sebelahnya, Operasional Langsung menampilkan progres order hari ini beserta jumlah Selesai, Berjalan, dan Dibatalkan.',
        'Ikon speaker di bagian atas membisukan atau menyalakan suara notifikasi di perangkat itu saja.',
        'Antrean STAY: driver ON BID yang menunggu order, yang paling lama menunggu di urutan pertama (angka = urutan antrean).',
        'Grafik: Jam Sibuk Hari Ini, Order Per Layanan, dan Kapasitas Driver (ON BID, ON PROGRESS, BREAK).',
        'Keuangan Hari Ini: Omset (Ongkir + Charge), Komisi, dan Driver Teratas. Bila belum ada penutupan, tampil "Belum Ada Penutupan Harian"; sistem menutup hari otomatis pukul 23:59.',
      ] },
      { kind: 'note', tone: 'info', title: 'Dashboard mudah dibaca di HP', text: 'Di HP bagian dibagi menjadi tab supaya tidak terlalu panjang. Ketuk tab di bagian atas untuk berpindah.' },
    ],
    faq: [
      { q: 'Angka Driver ON BID di Dashboard berbeda dengan di Live Tracking, kenapa?', a: 'Dashboard menghitung driver yang ON BID hari ini; Live Tracking hanya menampilkan posisi driver yang aplikasinya sedang terbuka dan izin lokasinya aktif.' },
      { q: 'Apa yang harus saya lakukan bila ada "Perlu Perhatian"?', a: 'Ketuk barisnya. Setiap baris membuka halaman tempat urusan itu diselesaikan, misalnya Verifikasi Pendaftaran atau Bantuan Pelanggan.' },
      { q: 'Dashboard tidak bisa dimuat, bagaimana?', a: 'Muat ulang halaman. Bila tetap gagal, periksa sambungan internet lalu hubungi Owner.' },
    ],
  },
  {
    id: 'live', title: 'Live Tracking', summary: 'Peta posisi driver ON BID dan BREAK, antrean, dan progres order.', routes: ['/live'], checked: '2026-11-16', permission: 'operations.read',
    features: ['Peta posisi driver', 'Saringan Area dan Cari Driver', 'Pusatkan Peta', 'Ringkasan Total Driver ON, Antrean, Mengantar, Istirahat', 'Antrean STAY', 'Driver Berdasarkan Progres Order', 'Driver BREAK dan lama BREAK', 'Semua Driver ON', 'Muat Ulang', 'Denah jarak bila peta tidak tersedia'],
    blocks: [
      { kind: 'list', title: 'Cara membaca peta', items: [
        'Setiap pin adalah driver. Angka pada pin adalah urutan antrean STAY, huruf P berarti ON PROGRESS (sedang mengantar), dan huruf B berarti BREAK.',
        'Geser dan zoom peta sebebasnya, lalu ketuk pin untuk melihat detail. Ketuk Pusatkan Peta untuk kembali ke pusat.',
        'Pilih Area di bagian atas untuk melihat satu area saja, atau ketik nama atau kode driver di kotak Cari Driver.',
      ] },
      { kind: 'list', title: 'Tabel di bawah peta', items: [
        'Antrean STAY (Siapa Duluan): driver yang menunggu order. Yang paling lama menunggu di urutan pertama, ditandai Berikutnya.',
        'Driver Berdasarkan Progres Order: driver yang sedang mengantar, rute, status order, dan sudah berapa lama di status itu.',
        'Driver BREAK: kode, lama BREAK, dan tombol WhatsApp untuk menghubungi.',
        'Semua Driver ON: status dan posisi terakhir tiap driver.',
      ] },
      { kind: 'note', tone: 'info', title: 'Tentang posisi', text: 'Posisi hanya tampil untuk driver yang ON BID atau BREAK, saat aplikasi driver terbuka dan izin lokasi diberikan. Riwayat perjalanan tidak disimpan; posisi dihapus saat driver OFF BID.' },
    ],
    faq: [
      { q: 'Kenapa driver ON BID tidak muncul di peta?', a: 'Posisi baru muncul bila aplikasi driver terbuka dan izin lokasi diberikan. Anda bisa menghubungi driver lewat tombol WhatsApp di tabel.' },
      { q: 'Peta tidak tampil, hanya denah?', a: 'Itu terjadi bila server peta belum diatur atau peta jalan tidak bisa dimuat. Denah jarak dari titik pusat tetap menunjukkan posisi relatif driver.' },
      { q: 'Apakah perjalanan driver kemarin bisa dilihat?', a: 'Tidak. Sistem tidak menyimpan riwayat perjalanan, hanya posisi terakhir saat driver aktif.' },
    ],
  },
  {
    id: 'order', title: 'Order Dan Invoice', summary: 'Daftar order, order manual, menugaskan driver, mengoreksi, dan membatalkan.', routes: ['/order'], checked: '2026-11-16', permission: 'orders.read.all',
    features: ['Daftar order dengan saringan Aktif, Selesai, Dibatalkan, Semua', 'Cari kode order atau pelanggan', 'Order Manual (Ed Food, Ed Bike, Ed Send, Ed Shop, Ed Car)', 'Isi Form Otomatis dari chat WhatsApp', 'Estimasi tagihan sebelum dibuat', 'Link invoice ke pelanggan', 'Detail order, tagihan, pembayaran, bukti transfer, riwayat', 'Tugaskan Driver', 'Koreksi Data Order', 'Batalkan Order', 'Validasi Region: kartu, tanda, dan saringan', 'Selesai Otomatis dan Driver Dipilih Pelanggan'],
    blocks: [
      { kind: 'list', title: 'Daftar order', items: [
        'Saring dengan Aktif, Selesai, Dibatalkan, atau Semua. Cari dengan kode order atau nama pelanggan. Ketuk nomor halaman di bawah daftar untuk pindah halaman. Buka Filter untuk menyaring menurut tanggal, layanan, atau driver.',
        'Kartu order memuat kode, status, pelanggan, tujuan, dan nama driver. Tanda "Tanpa Driver" berarti order belum punya driver.',
        'Ketuk Detail untuk melihat progress, ringkasan, tagihan, pembayaran, bukti transfer, dan riwayat order. Progress menampilkan paling banyak lima langkah dengan jamnya; ketuk panahnya untuk semua langkah lengkap dengan nama outlet.',
      ] },
      { kind: 'list', title: 'Membaca Validasi Region', items: [
        'Saat driver menekan Tiba, Pesanan Diambil, dan Selesai, posisi HP dicocokkan dengan region tempat itu, dengan toleransi 500 meter di perbatasan. Hasilnya ada di kartu Validasi Region pada detail order, satu baris per tempat.',
        'Sesuai: driver terbaca di region order. Berbeda: driver terbaca di region lain. Dikonfirmasi Driver: posisi di region lain, tetapi driver memastikan region order benar.',
        'Diganti Driver: driver memilih region lain dan ongkir sudah dihitung ulang. Kartu menulis region lama, region baru, dan perubahan ongkirnya.',
        'Belum Divalidasi dan Tidak Di Peta berarti belum ada bukti: GPS tidak terbaca, GPS kurang akurat, atau region belum ada di Peta Region. Ini bukan kesalahan driver.',
        'Ketuk titik koordinat untuk membuka posisi driver di Google Maps. Angka ± adalah ketepatan GPS.',
        'Daftar order memberi tanda Region Berbeda atau Region Diganti. Buka saringan di samping tanggal, lalu pilih Validasi Region untuk menampilkan yang perlu dicek saja.',
      ] },
      { kind: 'demo', id: 'order-manual' },
      { kind: 'steps', title: 'Membuat order manual', items: [
        'Ketuk + Order Manual (di halaman Order, atau di bilah atas layar lebar).',
        'Pilih layanan: Ed Food, Ed Bike, Ed Send, Ed Shop, atau Ed Car. Kolom di bawahnya menyesuaikan layanan.',
        'Isi Nomor WhatsApp Pelanggan, Nama Pelanggan, Alamat Tujuan, dan Region Tujuan. Ongkir dihitung dari region tujuan. Isian lain (Alamat Jemput atau Pembelian, Total Pembelian, Nama Penerima, Detail Pesanan (Food), Detail Belanja (Shop), Barang Yang Dikirim (Send), Jumlah Penumpang (Bike dan Car), Jadwal Jemput, Metode Pembayaran Tunai (COD) atau Transfer, Catatan) muncul sesuai layanan. Untuk Ed Food dan Ed Shop dari beberapa tempat, tekan Tambah Tempat; chat yang menyebut beberapa tempat mengisinya sendiri.',
        'Lihat kartu estimasi tagihan: Ongkos Kirim, Biaya Tambahan, Pembelian, Voucher Pelanggan, dan Total Tagihan. Voucher atau Gratis Ongkir yang tersimpan di nomor WhatsApp itu dipakai otomatis. Kolom yang ditandai merah harus diperbaiki dulu.',
        'Ketuk Buat Order. Muncul Order Dibuat dengan status Menunggu Admin, dan link invoice yang berlaku sampai waktu tertentu untuk dikirim ke pelanggan.',
      ] },
      { kind: 'steps', title: 'Isi Form Otomatis dari chat', items: [
        'Tempel chat WhatsApp pelanggan (minimal 10 karakter) di kotak Chat WhatsApp Pelanggan, lalu ketuk Isi Form Otomatis. Chat boleh berupa kalimat bebas, beberapa pesan sekaligus, atau singkatan; tidak perlu memakai format.',
        'Baca kotak hasil di bawah tombol. Perlu Dicek berarti isian terisi tetapi masih meragukan. Tidak Ada Di Chat berarti harus ditanyakan ke pelanggan. Belum Terbaca berisi potongan chat yang tidak masuk ke kolom mana pun.',
        'Bila muncul Region Belum Pasti, ketuk region yang benar. Region dari order sebelumnya diberi keterangan jumlah ordernya. Region menentukan ongkir, jadi tidak pernah ditebak diam-diam.',
        'Bila layanannya belum jelas atau salah, pilih layanan yang benar lalu ketuk Baca Ulang Chat Sebagai layanan itu. Isian yang sudah Anda ketik tetap dipertahankan.',
        'Cocokkan semua isian dengan chat, lalu proses order. Pesanan Ed Food dan Ed Shop, uang parkir, dan jam antar masuk ke Catatan. Chat tidak disimpan.',
        'Setelah form terisi, mengubah kotak chat membacanya lagi sendiri dan kolom mengikuti chat terbaru, termasuk yang sempat Anda ketik. Menghapus chat mengosongkan kolomnya.',
      ] },
      { kind: 'demo', id: 'tugaskan-driver' },
      { kind: 'steps', title: 'Menugaskan driver', items: [
        'Buka Detail order yang berstatus Menunggu Admin dan tanpa driver.',
        'Di kartu Tindakan Admin ketuk Tugaskan Driver, lalu pilih driver (biasanya yang antriannya paling depan).',
        'Ketuk Tugaskan. Order pindah ke status Order Diterima atas nama driver itu dan muncul pesan "Driver Berhasil Ditugaskan."',
      ] },
      { kind: 'list', title: 'Tindakan lain di Detail order', items: [
        'Koreksi Data Order: ubah Nama Pelanggan, Alamat Jemput, Alamat Tujuan, atau isi detail order (Detail Pesanan, Detail Belanja, atau Barang Yang Dikirim). Isi Alasan Koreksi lalu Simpan Koreksi. Hanya data teks yang berubah; ongkir, produk, driver, dan status tetap. Koreksi tercatat di riwayat order.',
        'Batalkan Order: pilih Alasan Pembatalan (alasan Lain wajib diberi catatan). Pembatalan tidak bisa dibatalkan kembali dan driver dibebaskan dari order itu.',
        'Label "Selesai Otomatis" dan "Driver Dipilih Pelanggan" menunjukkan cara order itu terselesaikan atau cara driver didapat.',
        'Bila rute berubah pada order yang sudah selesai, selisih komisi tercatat di saldo driver.',
        'Kartu Charge Hujan: siapa yang menyalakan atau mematikan, jamnya, foto driver, titik lokasinya, catatan satelit di titik itu, dan penilaian AI atas fotonya. Ketuk Cek Hujan Di Tiap Langkah untuk melihat hujan di posisi driver pada setiap langkah order, juga untuk order lama. Nyalakan atau Matikan Charge Hujan wajib diberi alasan.',
      ] },
    ],
    faq: [
      { q: 'Order sudah dibuat tapi salah alamat, bagaimana?', a: 'Buka Detail order lalu ketuk Koreksi Data Order, isi alasan, dan simpan. Ongkir tidak ikut berubah; bila ongkir harus berubah, batalkan lalu buat order baru.' },
      { q: 'Apakah pembatalan bisa dikembalikan?', a: 'Tidak. Pastikan alasan dan catatan benar sebelum mengetuk Batalkan.' },
      { q: 'Kapan harus menugaskan driver manual?', a: 'Untuk order bertanda Tanpa Driver dengan status Menunggu Admin, misalnya order manual atau order yang ditolak atau diabaikan driver sampai diserahkan ke Admin.' },
      { q: 'Pelanggan belum menerima invoice, bagaimana?', a: 'Salin link invoice dari layar Order Dibuat dan kirim manual. Cek juga halaman Pesan WhatsApp: pesan yang gagal bisa dikirim ulang dari sana.' },
      { q: 'Kenapa sebuah order tidak punya hasil Validasi Region?', a: 'Driver belum tiba di tempat itu, atau order dikerjakan Akun Uji Coba (Owner, Admin OPS, HRD, atau driver yang ditandai Akun Uji Coba) yang memang tidak divalidasi.' },
      { q: 'Tombol Buat Order tidak bisa diketuk?', a: 'Lengkapi semua kolom yang ditandai merah. Region Tujuan harus dipilih dari daftar supaya estimasi tagihan muncul.' },
    ],
  },
  {
    id: 'cek-ongkir', title: 'Cek Ongkir', summary: 'Menghitung ongkir dan charge tanpa membuat order.', routes: ['/cek-ongkir'], checked: '2026-11-16', permission: 'orders.read.all',
    features: ['Layanan Ed Food, Ed Shop, Ed Send, Ed Bike, Ed Car', 'Region Tujuan dan Tipe Tarif (LAMKOT, NO LAMKOT)', 'Region Asal dan Rute (Beda Arah, Searah, Sejalan) untuk NO LAMKOT', 'Jumlah, Satuan, dimensi, dan berat', 'Charge Hujan dan Pulang-pergi', 'Jam malam dan jam operasional', 'Rincian Total Tagihan Pelanggan', 'Hapus Isian'],
    blocks: [
      { kind: 'steps', items: [
        'Pilih Layanan, lalu ketik Region Tujuan dan pilih dari daftar.',
        'Untuk tarif NO LAMKOT isi juga Region Asal dan pilih Rute: Beda Arah, Searah, atau Sejalan.',
        'Isi detail barang bila ada (Jumlah Item untuk Ed Shop, Satuan, Panjang, Lebar, Tinggi, Berat) serta Charge Hujan dan Pulang-pergi (PP). Info Cuaca di bawah Charge Hujan dibaca dari satelit untuk region yang diisi; Charge Hujan tetap Anda pilih sendiri.',
        'Rincian muncul otomatis: komponen, nominal, dan Total Tagihan Pelanggan. Ketuk Hapus Isian untuk mengulang.',
      ] },
      { kind: 'note', tone: 'info', title: 'Jam malam', text: 'Tampil keterangan "Jam Malam Berlaku" atau "Bukan Jam Malam", dan "Di Luar Jam Operasional" atau "Dalam Jam Operasional", karena keduanya memengaruhi charge.' },
    ],
    faq: [
      { q: 'Apakah Cek Ongkir membuat order?', a: 'Tidak. Halaman ini hanya menghitung. Untuk membuat order gunakan Order Manual di halaman Order.' },
      { q: 'Kenapa muncul "Ongkir Belum Dapat Dihitung"?', a: 'Region Tujuan belum dipilih dari daftar, atau untuk NO LAMKOT Region Asal belum diisi.' },
      { q: 'Apa beda rute Beda Arah, Searah, dan Sejalan?', a: 'Beda arah: ongkir dijumlahkan. Searah: setengah dari yang lebih kecil ditambah yang lebih besar. Sejalan: yang lebih besar ditambah tambahan sejalan.' },
    ],
  },
  {
    id: 'pesan', title: 'Pesan WhatsApp Dan Informasi', summary: 'Memantau pesan terkirim atau gagal, mengubah template, dan broadcast ke driver.', routes: ['/pesan', '/informasi'], checked: '2026-11-16', permission: 'notifications.manage',
    features: ['Status pesan Gagal, Menunggu Kirim, Terkirim, Kedaluwarsa', 'Kirim Ulang pesan gagal', 'Template Pesan Ke Pelanggan', 'Informasi Driver: Kirim Informasi Baru ke semua driver', 'Gambar informasi', 'Riwayat informasi'],
    blocks: [
      { kind: 'p', text: 'Invoice pelanggan, kabar top-up diverifikasi, dan kabar klaim transfer dibayar dikirim otomatis lewat WhatsApp. Pesan yang gagal dicoba ulang beberapa kali oleh sistem.' },
      { kind: 'steps', title: 'Menangani pesan gagal', items: [
        'Buka Pesan WhatsApp lalu pilih status Gagal.',
        'Lihat Penerima, Percobaan, dan Aksi pada tiap pesan.',
        'Periksa apakah perangkat WhatsApp di Fonnte masih terhubung, lalu ketuk Kirim Ulang. Muncul "Pesan Dijadwalkan Ulang."',
      ] },
      { kind: 'list', title: 'Template pesan', items: [
        'Ubah teks pesan ke pelanggan (Link Invoice Ke Pelanggan, dan seterusnya) lewat tombol Ubah.',
        'Isi dalam kurung kurawal diganti otomatis dengan data order. Jangan menghapus tanda kurung itu.',
        'Ketuk Simpan. Muncul "Template Disimpan."',
      ] },
      { kind: 'steps', title: 'Mengirim informasi ke semua driver', items: [
        'Buka Informasi Driver lalu ketuk Kirim Informasi Baru.',
        'Isi Judul dan Isi Informasi (wajib). Gambar PNG bersifat opsional dan tampil di bawah teks.',
        'Ketuk Kirim Ke Semua Driver. Informasi tampil di beranda semua driver dan tercatat di daftar.',
      ] },
    ],
    faq: [
      { q: 'Semua pesan saya gagal, apa yang dicek?', a: 'Periksa perangkat WhatsApp di Fonnte: bila terputus, hubungkan lagi, lalu ketuk Kirim Ulang pada pesan yang gagal.' },
      { q: 'Bisakah informasi yang sudah terkirim ditarik kembali?', a: 'Tidak. Informasi tampil di semua driver; periksa isi dan gambar sebelum mengetuk Kirim Ke Semua Driver.' },
      { q: 'Apa arti status Kedaluwarsa?', a: 'Pesan tidak terkirim dalam batas waktunya sehingga tidak dicoba lagi. Pesan serupa bisa dikirim manual bila masih relevan.' },
    ],
  },
  {
    id: 'driver-data', title: 'Data Driver', summary: 'Mencari driver, melihat profil, mengelola status akun, BPJSTK, dan mengaktifkan driver training.', routes: ['/driver'], checked: '2026-11-16', permission: 'drivers.read.all',
    features: ['Cari nama, nama Stay, atau kode driver', 'Saringan status akun (Aktif, Training, Nonaktif, Ditangguhkan, Blacklist, Semua)', 'Detail driver (profil, kode, area, bergabung, status BID)', 'Kelola Akun: Status Akun, Nama Stay, BPJS Ketenagakerjaan, alasan', 'Aktifkan Driver (Training Selesai)', 'Dokumen foto'],
    blocks: [
      { kind: 'list', title: 'Daftar dan pencarian', items: [
        'Ketik nama, nama Stay, atau kode driver di kotak pencarian, atau saring Status Akun.',
        'Setiap kartu menampilkan akun, status BID (ON BID atau OFF BID), dan tombol Detail.',
      ] },
      { kind: 'steps', title: 'Mengelola akun driver', items: [
        'Buka Detail driver lalu ketuk Ubah Status Atau BPJSTK.',
        'Pilih Status Akun: Aktif, Ditangguhkan (Suspend), Nonaktif, atau Blacklist (kabur, tidak bisa diaktifkan lagi).',
        'Atur BPJS Ketenagakerjaan: Terdaftar (iuran harian dipotong) atau Tidak Terdaftar. Nama Stay bisa diubah di sini; kosongkan untuk memakai nama lengkap.',
        'Isi Alasan (tercatat di audit log), lalu ketuk Simpan. Muncul "Akun Driver Diperbarui."',
      ] },
      { kind: 'note', tone: 'warn', title: 'Perhatikan', text: 'Menonaktifkan atau menangguhkan akun otomatis mengubah status driver menjadi OFF BID. Driver dengan order aktif tidak dapat dinonaktifkan. Driver nonaktif dengan saldo minus harus melunasi dulu sebelum resign atau diaktifkan kembali.' },
      { kind: 'steps', title: 'Mengaktifkan driver training', items: [
        'Cari driver berstatus Training lalu buka Detail.',
        'Ketuk Aktifkan Driver (Training Selesai), lalu Aktifkan. Muncul "Driver Diaktifkan."',
      ] },
      { kind: 'p', text: 'Driver training tetap bisa bekerja, tetapi bebas dari iuran, denda, BPJSTK, dan hadiah sampai diaktifkan.' },
    ],
    faq: [
      { q: 'Apa beda Ditangguhkan dan Blacklist?', a: 'Ditangguhkan (Suspend) bersifat sementara dan bisa diaktifkan kembali. Blacklist untuk driver yang kabur dan tidak bisa diaktifkan lagi.' },
      { q: 'Kenapa driver tidak bisa saya nonaktifkan?', a: 'Driver masih punya order aktif. Tunggu order selesai atau tangani order itu lebih dulu.' },
      { q: 'Apa dampak mengaktifkan BPJSTK?', a: 'Iuran BPJS Ketenagakerjaan dipotong harian dari saldo driver. Pastikan driver sudah diberi tahu.' },
      { q: 'Bisakah saya mengubah data pribadi driver di sini?', a: 'Tidak. Perubahan data pribadi, rekening, kendaraan, dan dokumen diajukan driver sendiri dan Anda setujui di Verifikasi Perubahan.' },
    ],
  },
  {
    id: 'pendaftaran-staf', title: 'Pendaftaran Staf Baru', summary: 'Membagikan satu link pendaftaran staf, memeriksa data pelamar, mengatur posisi, lalu menyetujui.', routes: ['/pendaftaran-staf'], checked: '2026-12-14', permission: 'staff.applications.review',
    features: ['Satu link pendaftaran staf yang tetap (Salin Link)', 'Daftar pelamar Menunggu Verifikasi dan Sudah Diterima', 'Periksa data diri, NIK, alamat, foto SIM, dan masa berlaku SIM', 'Atur Posisi: Admin OPS, HRD, atau Admin Keuangan', 'Setujui, Tolak, dan Ubah Posisi setelah diterima'],
    blocks: [
      { kind: 'steps', title: 'Menerima staf baru', items: [
        'Buka Pendaftaran Staf lalu ketuk Salin Link, dan kirim link itu ke calon staf. Link ini tetap dan sama untuk semua posisi.',
        'Calon staf memilih Posisi sendiri, mengisi data lengkap, dan mengunggah foto SIM. Tidak perlu membuat kata sandi.',
        'Pelamar tampil di tab Menunggu Verifikasi. Ketuk Verifikasi, periksa data dan foto SIM, lalu sesuaikan Posisi bila perlu.',
        'Ketuk Setujui. Akun dibuat dan staf menerima WhatsApp berisi link masuk, email, dan kata sandi awal; saat masuk pertama ia wajib memasang kata sandi baru. Untuk menolak, tulis alasan lalu ketuk Tolak.',
      ] },
      { kind: 'steps', title: 'Mengubah posisi staf yang sudah diterima', items: [
        'Buka tab Sudah Diterima lalu ketuk Ubah Posisi pada stafnya.',
        'Pilih Posisi baru lalu ketuk Simpan Posisi. Posisi lama dicabut dan posisi baru berlaku pada akun yang sama.',
      ] },
    ],
    faq: [
      { q: 'Apakah link pendaftaran bisa kedaluwarsa?', a: 'Tidak. Link tetap sama sampai Owner menekan Ganti Link, lalu link lama langsung tidak berlaku.' },
      { q: 'Apakah pendaftar langsung punya akun?', a: 'Belum. Akun baru dibuat setelah Owner atau HRD menyetujui pendaftarannya.' },
    ],
  },
  {
    id: 'verifikasi', title: 'Verifikasi Pendaftaran Dan Interview', summary: 'Meninjau pelamar, mengundang interview, menyetujui, dan membuat akun driver.', routes: ['/driver/verifikasi', '/interview'], checked: '2026-11-16', permission: 'drivers.applications.review',
    features: ['Daftar pelamar dengan saringan Perlu Diverifikasi, Interview, Disetujui, Ditolak', 'Jadwal Interview dan Kirim Undangan Interview', 'Kirim Ulang undangan', 'Konfirmasi pelamar (Hadir, Tidak Bisa Hadir, Minta Jadwal Lain)', 'Tandai Datang dan Tandai Tidak Datang', 'Tinjau Pendaftaran: data diri, kendaraan, rekening, dokumen', 'Setujui dan Buat Akun Driver (Area Operasional, Nama Stay, Mulai Sebagai)', 'Tolak Pendaftaran'],
    blocks: [
      { kind: 'steps', title: 'Mengundang interview', items: [
        'Buka Jadwal Interview (atau Verifikasi Pendaftaran lalu tab Interview) dan Tinjau pelamar.',
        'Isi Tanggal Interview, Jam (WIB), dan Lokasi. Lokasi bawaan adalah Kantor Cak Ed Delivery di Jl. Sunan Giri, Lamongan, lengkap dengan link peta.',
        'Ketuk Kirim Undangan Interview. Undangan dikirim lewat WhatsApp; ketuk Kirim Ulang bila perlu mengirim lagi.',
        'Konfirmasi pelamar tampil di daftar: Hadir, Tidak Bisa Hadir, Minta Jadwal Lain, atau Menunggu Konfirmasi. Setelah interview, ketuk Tandai Datang atau Tandai Tidak Datang.',
      ] },
      { kind: 'demo', id: 'verifikasi-driver' },
      { kind: 'steps', title: 'Menyetujui pelamar', items: [
        'Buka Tinjau pada pelamar berstatus Perlu Diverifikasi (idealnya sudah melewati interview).',
        'Periksa Data Diri, Kendaraan Dan Rekening, dan foto Dokumen (Selfie, KTP, SIM, STNK, Motor).',
        'Pilih Area Operasional, isi Nama Stay (3–30 karakter: huruf, angka, titik, atau garis bawah, tanpa spasi), dan pilih Mulai Sebagai: Training (Tahap Awal, Tetap Bisa Bekerja) atau Aktif Langsung.',
        'Ketuk Setujui Dan Buat Akun Driver lalu Setujui. Kata sandi awal dibuat otomatis dan dikirim lewat WhatsApp ke pelamar.',
      ] },
      { kind: 'steps', title: 'Menolak pelamar', items: [
        'Di layar Tinjau ketuk Tolak Pendaftaran.',
        'Tulis alasan penolakan (minimal 3 karakter), lalu ketuk Tolak. Pelamar tidak dapat masuk sebagai driver.',
      ] },
    ],
    faq: [
      { q: 'Pelamar tidak membalas undangan interview, bagaimana?', a: 'Ketuk Kirim Ulang pada undangannya, atau ubah jadwal lalu kirim undangan baru. Status konfirmasi pelamar tampil di daftar.' },
      { q: 'Apa beda Training dan Aktif Langsung?', a: 'Training adalah tahap awal: driver tetap bisa bekerja tetapi bebas iuran, denda, BPJSTK, dan hadiah. Aktif Langsung berlaku penuh sejak awal.' },
      { q: 'Nama Stay ditolak, kenapa?', a: 'Nama Stay harus 3–30 karakter berupa huruf, angka, titik, atau garis bawah tanpa spasi, dan belum dipakai driver lain.' },
      { q: 'Apakah penolakan bisa dibatalkan?', a: 'Keputusan tercatat di audit log. Pelamar yang ditolak perlu mendaftar ulang bila ingin mencoba lagi.' },
    ],
  },
  {
    id: 'perubahan', title: 'Verifikasi Perubahan Data Driver', summary: 'Menyetujui atau menolak pengajuan ubah data pribadi, rekening, kendaraan, dan dokumen.', routes: ['/driver/perubahan'], checked: '2026-11-16', permission: 'drivers.changes.review',
    features: ['Daftar permintaan dengan saringan status', 'Perbandingan Sebelumnya dan Menjadi', 'Data Pribadi, Rekening, Kendaraan, Dokumen Baru', 'Setujui Perubahan', 'Tolak Perubahan dengan alasan'],
    blocks: [
      { kind: 'p', text: 'Driver tidak bisa mengubah data pribadi, rekening, kendaraan, atau dokumen sendiri. Mereka mengajukan perubahan dan baru berlaku setelah Anda menyetujui.' },
      { kind: 'steps', items: [
        'Buka Verifikasi Perubahan dan pilih status Menunggu Verifikasi.',
        'Ketuk Tinjau pada permintaan. Bandingkan nilai Sebelumnya dengan Menjadi, termasuk foto dokumen baru.',
        'Ketuk Setujui Perubahan: data driver diperbarui sesuai permintaan. Atau tulis alasan (minimal 3 karakter) lalu ketuk Tolak Perubahan: data driver tidak berubah.',
      ] },
      { kind: 'note', tone: 'warn', title: 'Periksa rekening dengan teliti', text: 'Perubahan rekening menentukan tujuan pembayaran klaim dan hadiah. Pastikan nama rekening sesuai nama driver.' },
    ],
    faq: [
      { q: 'Apakah driver diberi tahu hasilnya?', a: 'Status pengajuan tampil di aplikasi driver. Alasan penolakan sebaiknya ditulis jelas supaya driver bisa memperbaiki.' },
      { q: 'Permintaan sudah diproses tapi saya ingin melihat lagi?', a: 'Ubah saringan ke Disetujui atau Ditolak, lalu ketuk Lihat pada permintaannya.' },
    ],
  },
  {
    id: 'pantau-driver', title: 'Papan Risiko Dan Anomali', summary: 'Driver yang perlu perhatian dan pola janggal yang perlu diperiksa.', routes: ['/driver/risiko', '/driver/anomali'], checked: '2026-12-23', permission: 'drivers.read.all',
    features: ['Papan Risiko Driver (Tinggi, Sedang, Aman)', 'Alasan risiko: saldo, denda, pembatalan, ulasan, absen, keluhan', 'Buka Driver', 'Peringatan Anomali: Bukti TF Dobel, Order Terlalu Cepat, Pelanggan Berulang', 'Muat Ulang'],
    blocks: [
      { kind: 'list', title: 'Papan Risiko', items: [
        'Saring Tingkat Risiko: Tinggi (perlu ditindak segera), Sedang (pantau minggu ini), atau Aman.',
        'Tiap baris menampilkan Alasan, Saldo, Order, Rating, dan tombol Buka Driver. Penilaian, pembatalan, dan keluhan yang bukan tentang driver tidak dihitung.',
        'Gunakan untuk menghubungi driver sebelum masalah membesar, misalnya saldo hampir habis atau banyak pembatalan.',
      ] },
      { kind: 'list', title: 'Peringatan Anomali', items: [
        'Bukti TF Dobel: foto bukti top-up yang sama dipakai lebih dari sekali.',
        'Order Terlalu Cepat: order selesai hanya beberapa menit setelah dibuat.',
        'Pelanggan Berulang: banyak order driver yang sama ke nomor yang sama.',
        'Ketuk Buka Driver untuk melihat detail, lalu hubungi driver atau tinjau order terkait.',
      ] },
      { kind: 'note', tone: 'info', title: 'Peringatan bukan vonis', text: 'Anomali hanya penanda pola. Periksa dulu buktinya sebelum menindak driver.' },
    ],
    faq: [
      { q: 'Berapa sering papan ini diperbarui?', a: 'Setiap dibuka, dan tampil waktu pembaruan terakhir. Ketuk Muat Ulang untuk data terbaru.' },
      { q: 'Driver berisiko tinggi, apa tindakannya?', a: 'Buka driver, lihat alasan risiko, lalu hubungi lewat WhatsApp. Penonaktifan atau suspend dilakukan di Data Driver dengan alasan tertulis.' },
    ],
  },
  {
    id: 'gacor', title: 'Gacor Dan Rating Driver', summary: 'Driver pilihan yang ditawari order lebih dulu, rekomendasi, dan skor rating.', routes: ['/driver/gacor', '/driver/rating'], checked: '2026-12-23', permission: 'drivers.read.all',
    features: ['Tab Daftar, Rekomendasi, Performa di Gacor', 'Tambah Driver Gacor dan Jadikan Gacor', 'Hapus Dari Gacor', 'Terima dan Abaikan rekomendasi', 'Turunkan dengan penilaian (Baik, Perlu Evaluasi) dan catatan', 'Rating Driver: skor gabungan dan ulasan pelanggan'],
    blocks: [
      { kind: 'p', text: 'Driver Gacor ditawari order lebih dulu (untuk ongkir di atas batas tertentu). Admin OPS dapat menambahkan driver Gacor; penurunan selalu keputusan admin.' },
      { kind: 'list', title: 'Gacor', items: [
        'Daftar: driver Gacor beserta Order, Omset Ongkir, Rating, dan Sejak kapan. Ketuk Tambah Driver, cari driver, lalu Jadikan Gacor. Ketuk Hapus lalu Hapus Dari Gacor untuk mengeluarkan.',
        'Rekomendasi: driver reguler berprestasi bulan ini. Ketuk Terima untuk menjadikannya Gacor atau Abaikan untuk menyingkirkan rekomendasinya.',
        'Performa: nilai driver Gacor. Pilih Penilaian (Baik atau Perlu Evaluasi), tulis Catatan, lalu Turunkan bila kurang baik.',
      ] },
      { kind: 'list', title: 'Rating Driver', items: [
        'Skor Driver: Skor Gabungan dari Penilaian Pelanggan, Performa (ON BID, order selesai, hari reward), dan Profesionalitas (jaket, absensi lengkap, order tidak dibatalkan). Driver melihat angka yang sama di Rating Saya.',
        'Kolom Pelanggan adalah rating yang dilihat pelanggan. Kolom Skor Mutu (0 sampai 100) menentukan urutan di Pilih Driver dan di ronde rating dispatch.',
        'Target driver yang baru mulai mengikuti jumlah harinya, dan hari yang masih berjalan tidak menurunkan skor.',
        'Order yang dibatalkan driver karena toko tutup, outlet tidak ditemukan, produk kosong, merchant menolak, alamat tidak ditemukan, atau pelanggan berubah pikiran atau tidak merespons tidak menurunkan skor. Alasan lain dihitung sebagai pembatalan driver.',
        'Ulasan Pelanggan: ulasan dari halaman invoice beserta nilai, tanggal, dan order terkait. Ketuk Sembunyikan pada penilaian yang tidak wajar: rating driver dihitung ulang. Ketuk Tampilkan untuk mengembalikannya.',
        'Perlu Dicek: pola bintang 5 yang janggal dalam 30 hari terakhir. Cek ulasan driver lalu sembunyikan bila perlu.',
        'Alasan penilaian rendah di luar kendali driver (Merchant Lama, Cuaca Atau Jalan, Alamat Kurang Jelas, Ongkir Mahal) tidak dihitung. Yang dihitung: Driver Lambat, Driver Kurang Ramah, dan Masalah Lain Dari Driver.',
        'Porsi, target, dan periode Skor Gabungan diatur Owner di menu Pengaturan, Pengaturan Rating.',
      ] },
      { kind: 'note', tone: 'info', title: 'Rating yang dilihat pelanggan', text: 'Rating dihaluskan: dimulai dari 4,5 dengan bobot 30, penilaian 90 hari terakhir lebih berat, dan satu pelanggan dihitung maksimal 3 penilaian terbaru per driver. Di Pilih Driver tertulis Driver Baru sampai driver menyelesaikan 30 order, setelah itu angka rating dan jumlah penilaiannya, atau Belum Ada Penilaian. Ronde rating dispatch hanya memilih driver ACTIVE dengan 30 penilaian atau lebih dan rating 4,5 atau lebih, diurutkan menurut Skor Mutu (50% rating, 30% ketepatan dan order selesai, 20% komplain dan penolakan penawaran). Driver Training tidak memiliki Skor Mutu.' },
    ],
    faq: [
      { q: 'Apa untungnya driver Gacor?', a: 'Driver Gacor ditawari order lebih dulu sehingga peluang mendapat order bernilai lebih besar.' },
      { q: 'Apakah driver otomatis turun dari Gacor bila performanya buruk?', a: 'Tidak. Penurunan selalu keputusan admin lewat tombol Turunkan dengan catatan.' },
      { q: 'Skor rating driver baru kosong, kenapa?', a: 'Skor Gabungan tampil setelah 50 order selesai dan tujuh hari berjalan sejak driver mulai. Kolom Skor Gabungan menulis berapa order yang sudah selesai atau tanggal skor mulai tampil.' },
      { q: 'Kapan saya perlu menyembunyikan sebuah penilaian?', a: 'Bila penilaian jelas tidak wajar, misalnya pola bintang 5 yang janggal di tab Perlu Dicek. Penyembunyian bisa dibatalkan dengan Tampilkan.' },
    ],
  },
  {
    id: 'klasemen', title: 'Klasemen Dan Hadiah Bulanan', summary: 'Juara bulanan, verifikasi klaim hadiah, dan penutupan bulan.', routes: ['/driver/klasemen', '/driver/klasemen/:month'], checked: '2026-11-16', permission: 'drivers.read.all',
    features: ['Tab Klasemen, Klaim Hadiah, Pengaturan', 'Pilih Bulan', 'Peringkat sementara dan hasil akhir', 'Tutup Bulan Dan Kirim Pemenang', 'Verifikasi hadiah (Tandai Sudah Ditransfer, Tambahkan Ke Saldo)', 'Kembalikan Klaim', 'Batalkan Hadiah', 'Pengaturan hadiah (hanya Owner atau Admin Keuangan)'],
    blocks: [
      { kind: 'list', title: 'Isi halaman', items: [
        'Klasemen: pilih Bulan untuk melihat peringkat. Bulan berjalan berstatus peringkat sementara; bulan lewat adalah hasil akhir. Ketuk Lihat Detail Klasemen atau Pratinjau PDF untuk rincian.',
        'Juara tiap bulan: Order Terbanyak, Ongkir Terbanyak, dan Order Mitra RS Terbanyak. Satu driver maksimal satu hadiah; bila juara dua kategori, hadiah Ongkir Terbanyak diberikan ke peringkat 2 dengan rating tertinggi.',
        'Penutupan bulan berjalan otomatis tanggal 1; tombol Tutup Bulan Dan Kirim Pemenang dipakai untuk menutup manual dan mengabari pemenang lewat WhatsApp.',
      ] },
      { kind: 'steps', title: 'Memverifikasi klaim hadiah', items: [
        'Buka tab Klaim Hadiah. Klaim berstatus menunggu muncul dengan metode Saldo atau Transfer.',
        'Ketuk Verifikasi. Untuk Transfer, isi nomor atau catatan bukti transfer lalu Tandai Sudah Ditransfer. Untuk Saldo, ketuk Tambahkan Ke Saldo.',
        'Bila data salah (misalnya nomor rekening), ketuk Kembalikan dan tulis alasan: driver bisa klaim ulang setelah memperbaiki.',
        'Hadiah yang tidak jadi dibayar bisa dibatalkan dengan Batalkan dan alasan pembatalan.',
      ] },
      { kind: 'note', tone: 'info', title: 'Batas klaim', text: 'Driver punya batas hari untuk mengklaim; lewat batas hadiah hangus. Nominal hadiah dan batas klaim hanya bisa diubah Owner atau Admin Keuangan di tab Pengaturan.' },
    ],
    faq: [
      { q: 'Kapan pemenang bulan ini diumumkan?', a: 'Otomatis tanggal 1 bulan berikutnya, lalu pemenang dikabari lewat WhatsApp dan klaim bisa diajukan driver.' },
      { q: 'Driver training dapat hadiah?', a: 'Tidak. Driver training bebas dari iuran dan denda tetapi juga tidak mendapat hadiah.' },
      { q: 'Beda hadiah Saldo dan Transfer?', a: 'Hadiah Saldo masuk saldo driver dan tercatat sebagai Reward di Laba Rugi. Hadiah Transfer dibayar ke rekening dan tercatat sebagai Biaya Operasional.' },
    ],
  },
  {
    id: 'absensi-driver', title: 'Riwayat Absensi Driver', summary: 'Absen masuk dan pulang driver, lokasi, dan foto berjaket.', routes: ['/driver/absensi'], checked: '2026-11-16', permission: 'drivers.attendance.read.all',
    features: ['Pilih Tanggal', 'Satu baris per driver dengan jam Masuk dan Pulang', 'Status lokasi (Dalam Jangkauan, Di Luar Jangkauan, Tanpa Lokasi)', 'Dresscode Berjaket atau Tanpa Jaket', 'Popup detail dengan foto absen dan foto profil', 'Ukur Ulang Jaket 14 Hari'],
    blocks: [
      { kind: 'steps', items: [
        'Pilih Tanggal di bagian atas.',
        'Tiap baris adalah satu driver: foto absen, nama, jam Masuk dan Pulang, status lokasi, dan jaket.',
        'Ketuk baris untuk membuka detail. Bandingkan Foto Absen Masuk dengan Foto Profil untuk memastikan wajahnya sama dan jaketnya dipakai. Ketuk foto untuk memperbesar.',
        'Ketuk Lihat Lokasi Di Peta di dalam detail untuk melihat tempat driver absen.',
      ] },
      { kind: 'list', title: 'Arti status lokasi', items: [
        'Dalam Jangkauan: absen dilakukan di area yang diizinkan.',
        'Di Luar Jangkauan: posisi di luar area geofence.',
        'Tanpa Lokasi: absen lama sebelum GPS diwajibkan. Sekarang absen masuk ditolak bila GPS HP mati.',
        'Tidak ada tanda lokasi: area driver tidak memakai batas lokasi.',
        'Pulang Otomatis Saat OFF BID: dicatat aplikasi tanpa foto saat driver mematikan ON BID.',
      ] },
      { kind: 'list', title: 'Arti tanda jaket', items: [
        'Berjaket: jaket ungu Cak Ed terbaca di foto absen masuk.',
        'Tanpa Jaket: jaket tidak terbaca setelah foto ulang. Menurunkan nilai Profesionalitas di Rating.',
        'Hari libur tidak punya absen, jadi tidak dihitung.',
      ] },
    ],
    faq: [
      { q: 'Driver tidak muncul di tanggal tertentu, kenapa?', a: 'Driver belum absen pada tanggal itu. Tidak ada baris berarti tidak ada catatan absensi.' },
      { q: 'Apakah absensi tanpa jaket menimbulkan denda?', a: 'Tidak ada denda otomatis. Hari Tanpa Jaket menurunkan rating driver. Aturan denda ditetapkan oleh Owner; tanyakan Owner bila ada keraguan.' },
    ],
  },
  {
    id: 'izin-driver', title: 'Izin Driver Dan Hak Khusus', summary: 'Izin acara keluarga, sakit, musibah, checklist potongan, dan saklar bebas iuran atau denda.', routes: ['/driver/izin'], checked: '2026-11-22', permission: 'drivers.read.all',
    features: ['Tab Menunggu Verifikasi, Disetujui, Ditolak', 'Foto bukti izin', 'Verifikasi dengan checklist per hari', 'Ubah Checklist izin yang sudah disetujui', 'Ajukan Izin Untuk Driver Ini (Detail Driver)', 'Saklar Bebas Iuran Operasional dan Bebas Semua Denda'],
    blocks: [
      { kind: 'p', text: 'Driver mengajukan izin dari Profil > Izin. Admin OPS bisa mengajukan atas nama driver lewat Data Driver > Detail > Izin Dan Hak Khusus. Izin hanya untuk hari ini atau setelahnya, dengan 1 sampai 3 foto dari kamera.' },
      { kind: 'steps', title: 'Memverifikasi izin (HRD, Admin Keuangan, Owner)', items: [
        'Buka Driver > Izin Driver, tab Menunggu Verifikasi.',
        'Ketuk Verifikasi, periksa alasan, keterangan, dan foto.',
        'Centang potongan yang tetap dibayar tiap hari izin: Iuran Operasional, Denda Target, BPJSTK, Denda Bolos. Bawaan: iuran dan BPJSTK dicentang, kedua denda tidak.',
        'Total yang tetap ditagih tampil di bawah. Ketuk Setujui Izin, atau isi catatan lalu Tolak.',
      ] },
      { kind: 'list', title: 'Aturan', items: [
        'Izin 1 hari hanya bisa diajukan bila jatah libur minggu itu sudah dipakai.',
        'Izin yang sudah disetujui tidak bisa dibatalkan. Checklist potongannya masih bisa diubah; hari yang sudah ditutup disesuaikan otomatis ke saldo driver.',
        'Saklar Bebas Iuran Operasional dan Bebas Semua Denda ada di Detail Driver dan hanya bisa diubah HRD, Admin Keuangan, atau Owner. BPJSTK tetap ditagih.',
      ] },
    ],
    faq: [
      { q: 'Admin OPS bisa memverifikasi izin?', a: 'Tidak. Admin OPS bisa melihat dan mengajukan izin untuk driver, verifikasi oleh HRD, Admin Keuangan, atau Owner.' },
      { q: 'Izin disetujui setelah hari itu sudah ditutup, bagaimana potongannya?', a: 'Potongan yang tidak dicentang dikembalikan otomatis ke saldo driver sebagai penyesuaian.' },
    ],
  },
  {
    id: 'collector', title: 'Collector Dan Outlet', summary: 'Menunjuk collector, menyetujui data outlet yang dikumpulkan, dan mengelola daftar outlet.', routes: ['/driver/collector', '/merchant', '/merchant/pendaftaran'], checked: '2026-11-16', permission: 'catalog.manage',
    features: ['Tambah Collector dan Fee Per Outlet', 'Ubah dan Cabut akses collector', 'Data Outlet Masuk dengan status Menunggu, Disetujui, Ditolak', 'Setujui dan Tolak data outlet', 'Daftar Outlet dengan kategori status klaim', 'Ubah data outlet (jam buka, tutup, WhatsApp, status)', 'Pendaftaran Merchant: Tinjau, Setujui Dan Buat Akun Merchant, Tolak'],
    blocks: [
      { kind: 'steps', title: 'Menunjuk collector', items: [
        'Buka Collector Outlet lalu ketuk Tambah Collector.',
        'Pilih driver dari daftar dan isi Fee Per Outlet yang disetujui (maksimal Rp 1.000.000). Ketuk Simpan.',
        'Ketuk Ubah untuk mengganti fee atau Cabut untuk mencabut akses collector.',
      ] },
      { kind: 'steps', title: 'Menyetujui data outlet', items: [
        'Pada bagian Data Outlet Masuk, pilih status Menunggu lalu ketuk data outlet.',
        'Periksa titik lokasi di peta, foto tampak depan, menu, dan catatan.',
        'Ketuk Setujui: fee masuk saldo driver. Atau isi Alasan Penolakan dan ketuk Tolak.',
      ] },
      { kind: 'list', title: 'Daftar Outlet dan pendaftaran merchant', items: [
        'Daftar Outlet: kelompokkan menurut Semua, Belum Diklaim, Menunggu Klaim, Sudah Diklaim, atau Nonaktif. Cari dengan nama atau alamat. Ketuk Ubah untuk jam buka, jam tutup, WhatsApp outlet, WhatsApp pemilik, dan status Aktif.',
        'Pendaftaran Merchant: ketuk Tinjau pada pendaftar berstatus Menunggu Verifikasi. Bila pendaftar mengaku memiliki outlet yang sudah terdata, outlet itu ditautkan saat disetujui. Isi Area Operasional dan Region Ongkir Cabang, tentukan Jenis Tarif (LAMKOT atau NO LAMKOT), lalu ketuk Setujui Dan Buat Akun Merchant. Untuk menolak, tulis alasan (minimal 3 karakter).',
      ] },
      { kind: 'note', tone: 'info', title: 'Menu collector', text: 'Hanya driver yang ditunjuk yang melihat menu Collect Data Outlet. Fee masuk ke saldo driver setelah data outlet disetujui.' },
    ],
    faq: [
      { q: 'Fee collector kapan masuk ke driver?', a: 'Setelah Anda menyetujui data outlet yang dikumpulkan, fee langsung masuk ke saldo driver.' },
      { q: 'Apa yang terjadi bila akses collector dicabut?', a: 'Menu Collect Data Outlet hilang dari aplikasi driver. Data yang sudah dikirim tetap bisa Anda setujui atau tolak.' },
      { q: 'Apa itu status Menunggu Klaim pada outlet?', a: 'Pemilik sudah mendaftar sebagai merchant dan mengaku sebagai outlet itu; Admin memverifikasi lewat Pendaftaran Merchant.' },
    ],
  },
  {
    id: 'pelanggan', title: 'Pelanggan Dan Bantuan', summary: 'Data pelanggan, reward, dan membalas keluhan dari halaman invoice.', routes: ['/pelanggan', '/bantuan'], checked: '2026-12-27', permission: 'orders.read.all',
    features: ['Daftar Pelanggan dengan pencarian dan saringan (akun, order, reward, desa)', 'Detail pelanggan (akun, alamat, bergabung, order selesai, terakhir order)', 'Progres Loyalty dan Reward Siap Diklaim atau Diklaim', 'Lihat Order', 'Bantuan Pelanggan: saringan Baru, Diproses, Selesai', 'Balas keluhan dan Tandai Selesai'],
    blocks: [
      { kind: 'list', title: 'Daftar Pelanggan', items: [
        'Cari nama atau nomor WhatsApp. Saring Akun (Terdaftar atau Tamu), Order (Pernah atau Belum Pernah Order), Reward (Siap Diklaim atau Sudah Diklaim), dan desa.',
        'Ketuk Detail untuk melihat WhatsApp, akun, alamat, region, tanggal bergabung, Order Selesai, dan Terakhir Order, serta progres loyalty dan reward. Ketuk Lihat Order untuk riwayat order pelanggan.',
        'Pelanggan berstatus Tamu belum mendaftar akun tetapi pernah memesan lewat invoice.',
      ] },
      { kind: 'p', text: 'Program gratis ongkir: pelanggan yang menyelesaikan order sesuai target mendapat reward yang diklaim lewat link invoice dan dipakai otomatis di order berikutnya. Aturannya diatur Owner.' },
      { kind: 'steps', title: 'Membalas keluhan', items: [
        'Buka Bantuan Pelanggan dan pilih Baru atau Diproses.',
        'Ketuk Buka pada keluhan. Lihat pelanggan, order, driver terkait, dan riwayat status. Ketuk Buka Order atau Buka Driver bila perlu memeriksa.',
        'Tulis balasan (minimal 5 karakter) lalu ketuk Kirim Balasan. Pelanggan membaca balasan di halaman invoice dan dikabari lewat WhatsApp.',
        'Setelah masalah beres, isi Catatan Penyelesaian lalu ketuk Tandai Selesai. Pelanggan ikut membaca catatan ini.',
      ] },
      { kind: 'note', tone: 'warn', title: 'Hak membalas', text: 'Hanya Owner dan Admin OPS yang dapat membalas keluhan.' },
    ],
    faq: [
      { q: 'Pelanggan bertanya soal reward gratis ongkir, di mana saya cek?', a: 'Buka Daftar Pelanggan, cari pelanggannya, lalu lihat Progres Loyalty dan status Reward Siap Diklaim atau Diklaim di detailnya.' },
      { q: 'Catatan penyelesaian wajib diisi?', a: 'Ya. Ringkas apa yang sudah dilakukan; pelanggan ikut membacanya di halaman invoice.' },
      { q: 'Keluhan yang selesai bisa dibuka lagi?', a: 'Keluhan selesai tampil di saringan Selesai untuk dilihat. Bila pelanggan mengeluh lagi, biasanya muncul sebagai keluhan baru.' },
    ],
  },
  {
    id: 'mitra-rs', title: 'Mitra Rumah Sakit', summary: 'Transaksi tiap mitra (RSINU, RSIM, Prodia), koreksi, dan Master Mitra.', routes: ['/mitra/:id', '/mitra-master'], checked: '2026-12-27', permission: 'orders.read.all',
    features: ['Transaksi Mitra dengan rentang tanggal', 'Status Selesai, Berjalan, Dibatalkan', 'Perlu Dicek Admin', 'Koreksi order (waktu, parkir, lama tunggu)', 'Batalkan Order mitra', 'Total Klaim Ke Mitra dan Dibayar Ke Driver', 'Master Mitra: Tambah Mitra, Ubah Mitra, Hapus Mitra (Owner atau HRD)', 'Tujuan dan ongkir pasien dan driver', 'Driver Terpilih (koordinator)', 'Pengaturan komisi, cara lapor, bebas komisi', 'Persentase Setoran Driver per mitra (Owner atau Admin Keuangan)', 'Reward Driver per mitra: reward minimal dan bebas denda (Owner atau Admin Keuangan)', 'Laporan Klaim Ke Mitra: Unduh PDF dan Unduh JPG', 'Send Tambahan di luar perjanjian'],
    blocks: [
      { kind: 'list', title: 'Transaksi tiap mitra', items: [
        'Menu Rumah Sakit di grup Mitra berisi satu halaman per mitra. Pilih periode lewat tombol tanggal (tekan tanggal awal lalu tanggal akhir, lalu Terapkan). Ketuk baris order untuk membuka detailnya.',
        'Ringkasan: Total Klaim Ke Mitra (Ongkir Pasien + Charge + Parkir), Dibayar Ke Driver (setelah komisi), dan Komisi Cak Ed.',
        'Tiap order menampilkan tempat yang dilaporkan driver, foto, dan status. Tanda "Perlu Dicek Admin" menandai laporan yang perlu Anda periksa.',
        'Ketuk Koreksi untuk memperbaiki Tanggal Dan Jam Mulai, Parkir, dan Lama Tunggu (charge Rp5.000 tiap 30 menit, maksimal Rp20.000). Ketuk Batalkan Order untuk membatalkan order mitra.',
      ] },
      { kind: 'list', title: 'Laporan klaim dan Send Tambahan', items: [
        'Di halaman mitra, pilih periode, lalu ketuk Unduh PDF atau Unduh JPG. Pratinjau terbuka dengan kop surat, tabel, dan kolom tanda tangan; isi No. Invoice bila perlu, lalu ketuk Unduh atau Cetak. Ukuran halaman A4 mendatar; JPG satu berkas per halaman. Laporan memuat order selesai saja dan tidak memuat uang driver maupun setoran.',
        'Tanda tangan QR Admin Keuangan dan Owner tercetak otomatis di setiap pratinjau dan unduhan. QR yang dipindai membuka halaman verifikasi berisi nama, pengunduh, periode, jumlah transaksi, dan total. Bila data order berubah, halaman itu memberi tahu dan unduhan baru mendapat QR baru.',
        'Send Tambahan adalah order di luar perjanjian yang diinput driver dengan isian Alamat, Region, dan Barang. Hanya ongkirnya yang ditagih, dan masuk laporan klaim yang sama.',
        'Persentase Setoran Driver per mitra diubah Owner atau Admin Keuangan lewat Master Mitra, tab Pengaturan, Atur Setoran. Prodia mulai 10%.',
        'Reward Driver per mitra diubah di tempat yang sama lewat Atur Reward. Awalnya RSINU dan RSIM: bila driver menyelesaikan order mitra dan minimal 1 order reguler di hari itu, reward minimal 5% dari omset reguler dan bebas denda target. Order mitra tidak menambah jumlah order atau omset. Hari yang hanya berisi order mitra tetap dihitung hari kerja.',
      ] },
      { kind: 'list', title: 'Master Mitra', items: [
        'Admin OPS melihat mitra, tujuan, dan ongkirnya, serta memilih driver. Tambah, ubah, dan hapus mitra atau tujuan hanya oleh Owner atau HRD.',
        'Tambah Mitra: isi Nama Mitra, Kode Mitra (huruf besar tanpa spasi), Awalan Nomor Invoice, Jenis Tarif, dan pilihan Memakai Parkir, Memakai Charge Tunggu, serta Aktif.',
        'Tujuan: tambah atau ubah tujuan beserta Ongkir Pasien (ditagih ke mitra, kelipatan Rp1.000), Ongkir Driver, dan Charge Luar Operasional (berlaku di luar jam 07.00–22.00).',
        'Cara Lapor: Tiba + Foto atau Ada / Kosong. Isi tempat yang dilaporkan satu per baris, atau kosongkan agar mengikuti nama tujuan.',
        'Komisi Cak Ed (%) dan Order Bebas Komisi Per Bulan diatur per mitra.',
        'Driver: hanya driver yang dicentang yang bisa input order mitra ini. Ketuk Atur Driver untuk memilih.',
      ] },
      { kind: 'note', tone: 'warn', title: 'Menghapus', text: 'Hapus Mitra atau Hapus Tujuan menyembunyikan data dari pilihan baru. Transaksi lama tetap tersimpan untuk laporan.' },
    ],
    faq: [
      { q: 'Driver tidak bisa input order mitra, kenapa?', a: 'Driver belum dicentang di Master Mitra, bagian Driver. Tanpa driver terpilih tidak ada yang bisa input order mitra itu.' },
      { q: 'Berapa komisi Cak Ed di order mitra?', a: 'Persentase komisi diatur per mitra dan dihitung dari ongkir driver ditambah charge luar operasional dan tunggu, tanpa parkir.' },
      { q: 'Apa arti "Perlu Dicek Admin"?', a: 'Laporan driver (misalnya waktu atau foto) perlu Anda periksa. Perbaiki lewat Koreksi bila ada yang janggal.' },
    ],
  },
  {
    id: 'absensi-staf', title: 'Absensi Staf Dan Laporan Akhir Shift', summary: 'Absen masuk dan pulang Anda sendiri, dan laporan akhir shift.', routes: ['/absensi'], checked: '2026-12-27', permission: 'staff.attendance.submit.own',
    features: ['Jam Kerja dan Absen Masuk', 'Memulai tugas di HP Cak Ed dengan PIN pribadi', 'Verifikasi top-up driver di HP Cak Ed', 'Laporan akhir shift di HP Cak Ed, lalu Absen Pulang', 'Data website otomatis (order selesai, batal)', 'Save Contact, Cancel dengan alasan, Order Ditolak, Order Pending', 'Komplain dengan bukti dan Tandai Selesai', 'Salin Laporan WhatsApp', 'Riwayat Absensi'],
    blocks: [
      { kind: 'demo', id: 'absen-staf' },
      { kind: 'steps', title: 'Absen masuk', items: [
        'Buka Absensi di bilah bawah, lalu ketuk Absen Masuk.',
        'Jam masuk tampil dan tombol berganti menjadi Absen Pulang.',
      ] },
      { kind: 'note', tone: 'info', title: 'Absen hanya di kantor', text: 'Bila Owner sudah mengatur Lokasi Kantor, Absen Masuk dan Absen Pulang hanya diterima di dalam radius kantor. Nyalakan GPS HP dan izinkan Lokasi. Pakai HP, karena lokasi komputer sering tidak akurat. Bila ditolak, ketuk Izin Lokasi di halaman Absensi: tampil status izin, GPS, akurasi, jarak ke kantor, dan cara memperbaikinya.' },
      { kind: 'steps', title: 'Mulai bertugas di HP Cak Ed', items: [
        'Setelah Absen Masuk di akun pribadi, buka aplikasi di HP Cak Ed. Nama Anda muncul di "Siapa Yang Bertugas?".',
        'Ketuk nama Anda, masukkan PIN pribadi 6 digit (sama dengan PIN Verifikasi Tambahan di akun Anda), lalu ketuk Mulai Bertugas. Cukup sekali per shift.',
        'Belum punya PIN? Buat dulu di Profil Saya pada akun pribadi.',
        'Nama petugas tampil di atas. Bila yang bertugas berganti, ketuk Ganti dan petugas berikutnya memasukkan PIN-nya sendiri.',
      ] },
      { kind: 'steps', title: 'Memverifikasi top-up driver di HP Cak Ed', items: [
        'Buka tab Top-up, atau ketuk tautan pada pesan WhatsApp top-up. Ketuk Tinjau.',
        'Cocokkan nominal dan foto Bukti Transfer dengan mutasi bank, lalu ketuk Verifikasi. Bila uang yang masuk berbeda, ubah Uang Masuk sesuai mutasi dulu. Bila uangnya tidak ada, isi Catatan lalu ketuk Tolak.',
        'Nama Anda tercatat sebagai "Diverifikasi Oleh" atau "Ditolak Oleh" dan terlihat oleh Admin Keuangan dan Owner. Klaim transfer dan refund tetap dikerjakan Admin Keuangan atau Owner.',
      ] },
      { kind: 'steps', title: 'Laporan shift dan absen pulang', items: [
        'Di HP Cak Ed buka tab Laporan Shift, lalu ketuk Isi Laporan Akhir Shift. Data order selesai dan batal dari website terisi otomatis.',
        'Isi jumlah Save Contact (isi 0 bila tidak ada), Order Ditolak, dan Order Pending bila ada.',
        'Pilih alasan Cancel (misalnya Tiba-Tiba, Pelanggan Batal, Driver Tidak Ada, Lainnya) lalu isi jumlahnya. Alasan yang sudah dipilih tidak muncul lagi.',
        'Tambahkan Komplain bila ada: ketik nomor WhatsApp pelanggan lalu pilih dari daftar (muncul mulai angka ke-4), pilih Order pelanggan itu (yang terbaru di atas), pilih Target Komplain (Driver, Admin, atau Sistem), unggah bukti, lalu isi Alasan Komplain. Nama driver (dari order) dan admin yang bertugas terisi sendiri.',
        'Ketuk Kirim Laporan, lalu Salin Laporan WhatsApp dan tempel di grup. Tugas Anda di HP Cak Ed selesai dan petugas berikutnya bisa masuk.',
        'Buka Absensi di akun pribadi. Laporan Shift bertanda "Sudah Dikirim"; ketuk Absen Pulang.',
      ] },
      { kind: 'note', tone: 'info', title: 'Telat, lembur, dan insentif', text: 'Telat lebih dari 10 menit memotong 50% gaji harian; lebih dari 30 menit dianggap tidak hadir dan dipotong senilai gaji satu hari. Lembur dihitung per 30 menit penuh sesudah jam shift, dari waktu Absen Pulang. Bila order selesai sehari lebih dari batas (370), tiap order sesudahnya bernilai Rp1.000 yang dibagi rata Admin OPS yang bertugas. Tanggal mulai berlaku diatur Owner.' },
      { kind: 'note', tone: 'info', title: 'Jam kerja', text: 'Shift 1 pukul 07.00–14.30 dan Shift 2 pukul 14.30–22.00; Jumat ada Break Jum\'at. Laporan akhir shift diisi di HP Cak Ed sebelum absen pulang. Bila akun HP Cak Ed sedang tidak aktif, laporan muncul di akun pribadi saat Absen Pulang diketuk.' },
    ],
    faq: [
      { q: 'Saya lupa absen pulang, bagaimana?', a: 'Buka Absensi dan ketuk Absen Pulang saat teringat. Bila sudah lewat hari, hubungi HRD atau Owner untuk koreksi.' },
      { q: 'Tombol Absen Pulang tidak bisa ditekan?', a: 'Laporan shift Anda belum dikirim dari HP Cak Ed. Setelah laporan masuk, tombolnya langsung terbuka.' },
      { q: 'Nama saya tidak muncul di HP Cak Ed?', a: 'Anda belum Absen Masuk hari ini, atau sudah Absen Pulang. Absen dulu di akun pribadi.' },
      { q: 'PIN salah terus di HP Cak Ed?', a: 'Lima kali salah mengunci PIN itu 15 menit. Bila lupa, atur ulang lewat Lupa PIN di Profil Saya pada akun pribadi.' },
      { q: 'Tidak ada komplain di shift saya, apa yang diisi?', a: 'Biarkan kosong; komplain bersifat opsional. Tampil keterangan "Tidak Ada Komplain Pada Shift Ini."' },
      { q: 'Laporan tidak bisa disimpan?', a: 'Pastikan jumlah Save Contact terisi (0 bila tidak ada) dan setiap komplain yang ditambahkan sudah lengkap dengan target, alasan, dan bukti.' },
    ],
  },
  {
    id: 'kasbon', title: 'Kasbon Karyawan Dan Driver', summary: 'Mengajukan kasbon gaji, serta memverifikasi dan menyetujui kasbon driver.', routes: ['/kasbon'], checked: '2026-12-27',
    features: ['Kasbon Saya untuk Admin OPS dan HRD', 'Persetujuan Kasbon Karyawan', 'Verifikasi HRD untuk kasbon driver', 'Persetujuan Admin Keuangan: nominal, cara cicil, jatuh tempo, bukti transfer', 'Ubah Jatuh Tempo', 'Aturan Syarat (Owner)', 'Izin Driver dengan pencarian (Owner)', 'Progress bar pembayaran'],
    blocks: [
      { kind: 'list', title: 'Kasbon karyawan (Admin OPS dan HRD)', items: [
        'Batas kasbon adalah 50% dari gaji pokok yang sudah terkumpul bulan ini, sesudah potongan telat Admin OPS; insentif dan lembur tidak dihitung.',
        'Ketuk Ajukan Kasbon, isi nominal dan keperluan. Admin Keuangan atau Owner menyetujui dengan bukti transfer.',
        'Kasbon dipotong sekaligus dari gaji bulan itu, dibayarkan pada gajian tanggal 2 bulan berikutnya.',
      ] },
      { kind: 'steps', title: 'Memproses kasbon driver', items: [
        'HRD memeriksa daftar syarat lalu ketuk Verifikasi, atau Tolak dengan alasan. Owner hanya melihat.',
        'Admin Keuangan ketuk Setujui, isi nominal, cara cicil Harian atau Mingguan, jatuh tempo, dan bukti transfer.',
        'Cicilan dipotong otomatis dari saldo driver pukul 23:59. Jatuh tempo bisa diubah lewat Ubah Jatuh Tempo.',
      ] },
      { kind: 'note', tone: 'info', title: 'Aturan syarat driver', text: 'Hanya Owner: Aturan Syarat mengubah syarat dan batas, Izin Driver mengizinkan atau memblokir driver tertentu dan bisa dicari dengan nama atau kode.' },
    ],
    faq: [
      { q: 'Kenapa tombol Ajukan Kasbon tidak bisa ditekan?', a: 'Masih ada pengajuan yang menunggu persetujuan, atau sisa batas bulan ini di bawah Rp10.000.' },
      { q: 'Kenapa driver belum bisa kasbon?', a: 'Ada syarat yang belum terpenuhi. Owner melihat syarat yang kurang di Izin Driver.' },
      { q: 'Apakah driver yang punya kasbon bisa resign?', a: 'Belum. Refund saldo dan penonaktifan akun tertahan sampai kasbon lunas.' },
    ],
  },
  {
    id: 'masalah', title: 'Bila Ada Masalah', summary: 'Halaman tidak bisa dimuat, akses ditolak, dan cara menghubungi Owner.', routes: [], checked: '2026-12-22',
    features: ['Pesan "Tidak Dapat Dimuat"', 'Akses Tidak Tersedia', 'Sesi habis atau perangkat hilang', 'Menghubungi Owner'],
    blocks: [
      { kind: 'list', items: [
        'Pesan "… Tidak Dapat Dimuat": periksa internet lalu muat ulang halaman. Bila berulang, catat halaman dan waktunya lalu laporkan ke Owner.',
        'Akses Tidak Tersedia: akun tidak punya izin untuk halaman itu. Hubungi Owner bila Anda memerlukannya.',
        'Perangkat hilang atau dipakai orang lain: buka Profil Saya lalu Cabut Perangkat atau Cabut Sesi, dan ganti PIN.',
        'Aksi sensitif meminta PIN 6 digit: masukkan PIN dan aksi tadi langsung lanjut. Bila jendela PIN ditutup, aksinya belum dijalankan; tekan tombolnya sekali lagi.',
      ] },
    ],
    faq: [
      { q: 'Aksi saya gagal tapi tidak ada pesan, bagaimana?', a: 'Muat ulang halaman dan periksa hasilnya sebelum mencoba lagi supaya tidak terjadi dobel. Bila ragu, cek riwayat order atau audit dengan Owner.' },
      { q: 'Siapa yang saya hubungi untuk izin tambahan?', a: 'Owner. Izin akun diatur Owner di menu Data Pengguna.' },
    ],
  },
];
