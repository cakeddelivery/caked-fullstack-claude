# Panduan dan FAQ di dalam aplikasi

Satu berkas isi per role (`driver.ts`, `merchant.ts`, dan `admin.ts` untuk portal Admin: bab OPS di `admin-ops.ts`, bab Finance di `admin-finance.ts`, bab Owner dan Master Data di `admin-owner.ts`; tiap bab Admin punya `permission` dan hanya tampil untuk akun yang berizin), dirender oleh `view.ts` di dalam portal masing-masing (Driver: Profil, Panduan Dan FAQ, rute `#/panduan`).

## Aturan agar panduan tidak ketinggalan
- Mengubah atau menambah layar, tombol, atau aturan sebuah portal berarti mengubah bab terkait di berkas isi role itu, dan memperbarui tanggal `checked`.
- `tests/guide-coverage.test.ts` gagal bila ada rute portal yang belum punya bab, bila bab merujuk rute yang sudah tidak ada, atau bila bab tanpa fitur, isi, atau FAQ.
- Teks tombol dan pesan ditulis persis seperti di layar. Gunakan "Gender" (bukan "Jenis Kelamin"). Panggil pembaca langsung tanpa "Bapak/Ibu".
- Contoh bergambar (`mockup.ts`) digambar dari potongan DOM kecil, bukan gambar. Data pada layar contoh hanya contoh.

## Tab Video
Tab "Video" di Panduan Dan FAQ tiap portal (`video-view.ts`) memutar video tutorial. Daftar video ada di `src/shared/tutorial-videos.ts`; berkas MP4 tidak ada di kode melainkan di bucket media (`tutorial-video/<id>-<hp|desktop>.mp4`, `src/adapters/video-storage.ts`), diunggah Owner lewat tombol Unggah Video di portal Admin. Server (`src/modules/tutorial/routes.ts`) menentukan video yang boleh dilihat: Driver hanya video Driver, Merchant hanya video Merchant, staf Admin semuanya. Video yang sedang ditahan diberi `hold: true`.
