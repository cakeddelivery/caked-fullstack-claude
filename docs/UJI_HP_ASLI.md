# Panduan uji di HP asli (checklist 1.8)

Ini pengujian fisik — jalankan langsung di HP Anda terhadap `https://app.caked.id` (produksi, versi terbaru sudah di-deploy). Untuk tiap poin, catat: **berhasil / gagal**, dan kalau gagal, screenshot + langkah yang Anda lakukan. Kirim hasilnya ke saya, saya perbaiki yang bermasalah.

**Sebelum mulai**: ikon PWA di aplikasi masih placeholder (logo generik, bukan logo Cak Ed asli). Ini tidak menghalangi pengujian fungsional di bawah, tapi kalau Anda punya file logo (PNG persegi, minimal 512×512), kirim ke saya dan saya pasang sebelum pilot benar-benar dilepas — supaya ikon di layar utama HP driver terlihat profesional.

## A. Android murah (Chrome)

1. **Pasang sebagai PWA**: buka `app.caked.id` di Chrome → menu titik tiga → **Tambahkan ke layar Utama** (atau muncul otomatis banner "Instal aplikasi"). Buka dari ikon di layar utama (bukan dari Chrome) untuk pengujian berikutnya.
2. **Login**: masuk dengan email/OTP seperti biasa. Berhasil?
3. **Kamera absen**: masuk sebagai driver → coba **Absen/Check-in** → izinkan akses kamera saat diminta → ambil foto selfie. Berhasil ambil foto langsung dari kamera (bukan galeri)?
4. **GPS**: saat absen, izinkan akses lokasi → pastikan lokasi ikut tersimpan (tanya admin untuk cek di dashboard, atau lihat konfirmasi di layar).
5. **ON BID**: aktifkan status ON BID → biarkan HP di kantong / layar mati 2-3 menit → cek di dashboard admin (Live Tracking) apakah titik lokasi driver masih update. Kalau berhenti update begitu layar mati, itu **keterbatasan yang sudah diketahui** (dicatat di risiko aplikasi) — laporkan saja supaya tercatat, bukan bug baru.
6. **Jaringan lambat**: aktifkan mode jaringan lambat (Chrome DevTools tidak perlu — cukup pakai HP di area sinyal lemah, atau matikan WiFi dan pakai data seluler 3G/4G lemah). Buka beberapa halaman (Beranda, Riwayat Order) — apakah ada pesan error yang jelas kalau lambat/timeout, atau malah macet tanpa penjelasan?
7. **Service worker offline**: setelah pernah membuka aplikasi sekali (online), aktifkan **mode pesawat**, buka lagi ikon PWA dari layar utama. Kerangka aplikasi (logo, menu) harus tetap muncul walau data tidak bisa dimuat (ini yang dimaksud "app-shell" — bukan mode kerja offline penuh). Muncul kerangka tanpa layar putih kosong?

## B. iPhone (Safari)

1. **Pasang sebagai PWA**: buka `app.caked.id` di Safari → tombol **Share** (kotak dengan panah ke atas) → **Tambah ke Layar Utama**. Buka dari ikon tersebut.
2. Ulangi langkah 2-4 dari bagian Android di atas.
3. **Kamera absen (perhatian khusus)**: Safari kadang menolak akses kamera langsung dari PWA yang di-pasang ke layar utama. Kalau kamera tidak muncul, aplikasi seharusnya otomatis menawarkan **pilih file** sebagai cadangan (ambil foto lewat aplikasi Kamera bawaan, lalu pilih dari situ) — cek apakah cadangan ini muncul dan berfungsi.
4. **GPS di Safari**: iOS kadang meminta izin lokasi berulang kali untuk PWA (beda dari Android). Catat kalau izin lokasi diminta berulang-ulang secara mengganggu.

## C. Umum (kedua platform)

1. Coba **logout lalu login lagi** — sesi tersimpan dengan benar?
2. Coba **putar HP ke mode landscape** sebentar di satu dua layar — tidak ada elemen yang terpotong/tumpang tindih?
3. Kalau memungkinkan, minta **satu driver asli** mencoba proses pendaftaran penuh (termasuk checkbox persetujuan yang baru) dari HP-nya sendiri, dari awal sampai "Pendaftaran Terkirim".

## Setelah selesai

Kirim ke saya:
- Daftar yang **berhasil** (cukup disebut singkat).
- Daftar yang **gagal**, dengan screenshot dan HP/browser yang dipakai (mis. "Xiaomi Redmi, Chrome, Android 12").

Saya akan perbaiki temuan yang merupakan bug, dan menandai yang memang keterbatasan platform (sudah ada di bagian "Risiko" `docs/RELEASE_CHECKLIST.md`) sebagai sudah diketahui, bukan hal baru yang perlu dikerjakan.
