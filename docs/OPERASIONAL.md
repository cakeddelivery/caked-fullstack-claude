# Operasional: Live Tracking dan Dashboard Operasional

## Potongan kehadiran driver (konfirmasi Owner)

- Minggu kerja adalah Senin–Minggu, zona `Asia/Jakarta`; kuota OFF pertama kembali pada Senin.
- OFF pertama Senin–Sabtu bebas Denda Bolos maupun iuran, denda target, dan BPJSTK untuk hari OFF itu.
- Jika satu-satunya OFF adalah Minggu, bebas Denda Bolos hanya bila setiap Senin–Sabtu mempunyai ON BID dan minimal satu order selesai. Jika syarat gagal, hanya Denda Bolos lama yang berlaku; tidak menambahkan tiga biaya harian tanpa konfirmasi Owner.
- Setiap OFF kedua dan berikutnya dikenai Denda Bolos (default Rp6.000), iuran operasional, serta BPJSTK bagi peserta aktif dengan batas bulanan yang sama seperti hari ON. Rule nonaktif tidak dipotong. Denda target TIDAK dikenakan pada hari OFF penuh; denda target hanya untuk hari ada ON BID (revisi Owner, 12 Nov 2026).
- Contoh Selasa/Sabtu/Minggu OFF: Selasa bebas; Sabtu dan Minggu masing-masing tiga komponen (BPJSTK tetap tergantung status peserta dan sisa batas bulanan).
- Driver baru (selesai training atau langsung aktif): potongan hari OFF tidak berlaku sebelum Top-up Saldo pertama terverifikasi. Hari yang dihitung mulai sehari setelah top-up pertama; OFF pertama sesudahnya yang gratis. Driver yang belum pernah top-up tidak dipotong hari OFF (revisi Owner, 12 Nov 2026). Aturan ini tampil di halaman Saldo driver (kartu Aturan Potongan Saldo).
- Setelah 7 hari OFF penuh berturut-turut potongan hari OFF berhenti (hari ke-8 dan seterusnya tidak dipotong) sampai driver ON BID lagi atau di-resign. Pada hari ke-7 admin (izin drivers.manage) mendapat pemberitahuan. Saldo minus menjadi tunggakan: wajib dilunasi lewat top-up terverifikasi sebelum driver dinonaktifkan/resign atau diaktifkan kembali (revisi Owner, 12 Nov 2026).
- BREAK bukan OFF. Hari dengan bukti shift ON/BREAK tetap bukan absen sehari penuh, termasuk OFF otomatis saat penutupan; tidak ada persyaratan durasi ON.
- Penutupan harian mengisi biaya OFF hanya setelah hari berakhir (jadwal 23:59 WIB); penutupan mingguan merekonsiliasi minggu selesai dengan kunci ledger driver/tanggal/jenis yang sama. Retry, termasuk run FAILED, tidak menggandakan debit. Ringkasan potongan adalah jumlah posting baru pada run itu.
- Perilaku lama pengecualian driver yang bergabung di tengah minggu tetap dipertahankan. Tidak ada migrasi saldo atau backfill otomatis. Run COMPLETED historis tidak dihitung ulang. Jangan menjalankan penutupan historis di produksi tanpa persetujuan terpisah.
- Tidak ada deployment dalam perubahan ini. Pengujian menggunakan database terisolasi `_auth_test`, bukan database produksi.

Menu **Operasional** (Owner dan Ops, izin `operations.read`) berisi dua halaman.

## Dashboard Operasional (`/operasional`)
Order hari ini menurut tahap, beban driver (ON, STAY, ON PROGRESS, BREAK, OFF BID, jumlah driver yang terblokir saldo minus), merchant (jumlah outlet, produk, order per outlet hari ini), dan **order yang perlu perhatian** (order aktif tanpa progres lebih dari 30 menit). Angka uang dan saldo driver tetap di menu Keuangan.

## Live Tracking (`/live`)
Total driver ON, **antrean STAY** (siapa yang paling lama menunggu di urutan pertama, per area), driver menurut tahap order (Order diterima, Menuju pickup, Tiba di pickup, Pesanan diambil, Menuju customer, Tiba di customer), daftar driver BREAK beserta lamanya, dan denah posisi. Halaman memuat ulang sendiri tiap 30 detik selama terbuka.

Catatan cara kerja:
- **Order dibuat oleh driver**, jadi tidak ada status "menunggu driver". Antrean STAY saat ini informatif (untuk memantau dan kelak dispatch), belum dipakai untuk membagikan order.
- **Antrean STAY** dihitung dari `drivers.stay_since`: diisi saat driver menjadi STAY (ON BID tanpa order, atau selesai/batal order) dan dikosongkan saat ON PROGRESS, BREAK, atau OFF BID.

## Posisi driver dan privasi
- Aplikasi driver mengirim posisi tiap 30 detik ke `POST /api/v1/driver/location` **hanya** saat status ON BID atau BREAK dan aplikasi terbuka di depan (browser menghentikan halaman di latar belakang). ON BID dan Absen Masuk ditolak server tanpa posisi GPS HP (Cak Ed, 22 Des 2026).
- Bila GPS dimatikan atau izinnya dicabut selama ON BID, aplikasi melapor ke `POST /api/v1/driver/location/off`: kolom `drivers.gps_off_at` terisi, order baru dikunci (tidak ditawari, tidak bisa menerima atau membuat order), order berjalan tetap bisa diselesaikan, tempat di Antrian Stay tetap. Posisi berikutnya membuka kunci. Live Tracking menampilkan lencana "GPS Mati".
- Yang disimpan hanya **posisi terakhir** per driver (`driver_locations`, satu baris). **Tidak ada riwayat perjalanan.** Baris dihapus saat driver OFF BID.
- Server menolak laporan saat OFF BID, terlalu sering (< 8 detik, kecuali laporan pertama setelah GPS mati), atau akurasi lebih buruk dari 1,5 km.
- Posisi yang lebih tua dari 3 menit ditandai "belum diperbarui".
- Driver melihat catatan di Beranda: lokasi dibagikan ke admin operasional selama ON BID atau BREAK.
- Keterbatasan: tanpa aplikasi native, posisi tidak terkirim saat layar mati atau aplikasi ditutup. Untuk pelacakan terus-menerus perlu aplikasi Android (di luar cakupan saat ini).

## Peta (MapLibre + OpenStreetMap)
Live Tracking memakai **MapLibre GL JS** (BSD-3, disalin ke `public/vendor/maplibre` lewat `npm run vendor:maplibre`, tidak memakai CDN) dengan ubin raster dari `MAP_TILE_URL` (bawaan `https://tile.openstreetmap.org/{z}/{x}/{y}.png`). CSP hanya membuka origin ubin itu untuk gambar dan permintaan ubin; skrip pihak ketiga tetap dilarang. Bila pustaka atau WebGL tidak bisa dimuat, halaman jatuh ke denah SVG (jarak asli dari titik pusat).

**Kebijakan ubin OSM:** server publik OSM untuk pemakaian ringan (beberapa admin), wajib atribusi (sudah tampil), tanpa jaminan layanan, dan bisa memblokir pemakaian berat. Sebelum ramai, ganti `MAP_TILE_URL` ke layanan ubin atau ubin sendiri tanpa mengubah kode.

Perbandingan penyedia:

| | Google Maps Platform | OpenStreetMap (MapLibre) |
|---|---|---|
| Biaya | Pay-as-you-go per pemuatan peta setelah kuota gratis bulanan; wajib akun penagihan dan kartu | Pustaka gratis (MapLibre). Ubin peta: layanan gratis dengan batas (MapTiler, Stadia, dll.) atau **PMTiles di Cloudflare R2** sendiri, biaya hampir hanya penyimpanan |
| Skala kecil (puluhan driver, beberapa admin) | Biasanya masih dalam kuota gratis, tetapi wajib pantau | Gratis atau hampir gratis |
| Jangka panjang | Biaya naik seiring jumlah pemuatan; harga dan kuota bisa berubah sepihak | Biaya stabil dan terkendali; tidak terkunci ke satu vendor |
| Kualitas data | Sangat baik, lalu lintas dan ETA | Bagus di kota, kadang kurang rinci di pelosok Indonesia |
| Fitur tambahan | Pencarian alamat, rute, lalu lintas siap pakai | Pencarian alamat dan rute perlu layanan terpisah |
| CSP dan keamanan | Perlu membuka `script-src` untuk domain Google | Pustaka bisa disalin ke `public/` (sesuai CSP ketat); hanya `img-src` ubin yang dibuka |

Harga dan kuota berubah; selalu cek halaman harga resmi sebelum memutuskan.
