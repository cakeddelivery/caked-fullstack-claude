# Panduan dan FAQ di dalam aplikasi

Satu berkas isi per role (`driver.ts`, `merchant.ts`, dan `admin.ts` untuk portal Admin: bab OPS di `admin-ops.ts`, bab Finance di `admin-finance.ts`, bab Owner dan Master Data di `admin-owner.ts`; tiap bab Admin punya `permission` dan hanya tampil untuk akun yang berizin), dirender oleh `view.ts` di dalam portal masing-masing (Driver: Profil, Panduan Dan FAQ, rute `#/panduan`).

## Aturan agar panduan tidak ketinggalan
- Mengubah atau menambah layar, tombol, atau aturan sebuah portal berarti mengubah bab terkait di berkas isi role itu, dan memperbarui tanggal `checked`.
- `tests/guide-coverage.test.ts` gagal bila ada rute portal yang belum punya bab, bila bab merujuk rute yang sudah tidak ada, atau bila bab tanpa fitur, isi, atau FAQ.
- Teks tombol dan pesan ditulis persis seperti di layar. Gunakan "Gender" (bukan "Jenis Kelamin"). Panggil pembaca langsung tanpa "Bapak/Ibu".
- Contoh bergambar (`mockup.ts`) digambar dari potongan DOM kecil, bukan gambar. Data pada layar contoh hanya contoh.

## Panduan pelanggan
`customer.ts` dibuka dari Beranda dan Profil app.caked.id (`/marketplace#/panduan`) serta dari halaman invoice, tanpa masuk. Videonya kelompok `pelanggan`, satu-satunya kelompok yang keluar lewat `/api/v1/public/tutorial-videos`. Rumus reward Gratis Ongkir tidak boleh ditulis di sini. Dijaga `tests/customer-guide.test.ts`.

## Video di dalam bab
Video tutorial tampil di dalam bab Panduan yang relevan (`video-view.ts`), bukan di tab sendiri. Daftar video dan peta video ke bab (`VIDEO_CHAPTERS`) ada di `src/shared/tutorial-videos.ts`; `tests/tutorial-videos.test.ts` memastikan tiap bab yang dituju ada. Menambah bab atau video baru: tambahkan juga petanya. Di HP (layar sentuh) video diketuk lalu diputar langsung di bab dengan tombol Layar Penuh; di desktop hanya popup pratinjau tanpa layar penuh. Thumbnail adalah gambar 1:1 berisi judul di `public/icons/tutorial/<id>.webp` (320 px, potongan sampul video); video baru wajib punya berkas ini (dijaga tes). Jangan memakai elemen video sebagai thumbnail: belasan elemen video menahan semua koneksi dan video yang diketuk menjadi hitam. Berkas MP4 ada di bucket media (`tutorial-video/<id>-<hp|desktop>.mp4`, `src/adapters/video-storage.ts`), diunggah Owner lewat bagian Unggah Video Tutorial di bawah daftar bab portal Admin. Server (`src/modules/tutorial/routes.ts`) menentukan video yang boleh dilihat: Driver hanya video Driver, Merchant hanya video Merchant, staf Admin semuanya (video Driver dan Merchant ada di bagian Video Untuk Driver Dan Merchant di bawah daftar bab). Video yang ditahan diberi `hold: true`.

Bab dengan `only: 'mitra'` atau `only: 'collector'` hanya tampil untuk driver yang dipilih Admin (`driver-view.ts` membaca penugasannya). Jangan merujuk bab itu dari bab lain.
