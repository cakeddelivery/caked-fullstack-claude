# Pantau Rilis (Owner)

Halaman: portal admin > Pengaturan > **Pantau Rilis** (`/pantau-rilis`), atau tab **Pantau Rilis** di Monitoring Sistem. Izin `owner.users.manage` (hanya Owner).
API: `GET /api/v1/admin/release`, `POST /api/v1/admin/release/deploy-production`, `POST /api/v1/admin/release/retry-staging`. Kode: `src/modules/release/`, `src/web/views/admin-release.ts`.

## Isi halaman
- Kartu besar: proses yang sedang berjalan (tes, pemasangan Staging, pemasangan aplikasi asli) dengan waktu berjalan, tahap, dan perkiraan sisa. Waktu berdetak tiap detik di layar.
- Kartu **Menunggu Keputusan**: tombol **Deploy Production** (hanya bila Staging sudah memakai commit main terbaru dan produksi tertinggal) dan **Coba Ulang** (hanya bila pemasangan Staging terakhir gagal). Kedua tombol meminta verifikasi tambahan (PIN) dan konfirmasi.
- Tiga kotak posisi: Antre Dites, Staging, Produksi, lalu rincian (antrean PR, kejadian terbaru, arti istilah).

## Realtime
Selama halaman dibuka, server membaca GitHub tiap 10 detik (berhenti 90 detik setelah halaman ditutup) dan langsung memberi tahu layar lewat saluran realtime (topik `release`) begitu ada perubahan. Layar juga memuat ulang sendiri tiap 15 detik sebagai cadangan. Jeda sebenarnya sekitar 10 detik.

## Pasang token GitHub (sekali)
1. Buka https://github.com/settings/personal-access-tokens/new (login `cakeddelivery`).
2. Token name: `pantau-rilis`. Expiration: 90 hari (catat tanggalnya; ganti sebelum habis).
3. Repository access: **Only select repositories** > `caked-fullstack-claude`.
4. Repository permissions:
   - **Actions: Read and write** (membaca proses dan menjalankan deploy)
   - **Contents: Read-only** (membandingkan versi)
   - **Pull requests: Read-only** (daftar perubahan)
   - **Administration: Read-only** (status runner; boleh dilewati, halaman tetap jalan)
5. Generate token, salin (hanya tampil sekali).
6. Pasang di server sebagai `RELEASE_GITHUB_TOKEN=...` di `.env.production` (produksi) dan `staging.env` (Staging), lalu deploy ulang aplikasi supaya terbaca. Opsional `RELEASE_GITHUB_REPO` (bawaan `cakeddelivery/caked-fullstack-claude`).

Token tidak pernah dikirim ke browser. Tanpa token, halaman menampilkan pesan "belum aktif".

## Keamanan
- Hanya Owner. Deploy dan Coba Ulang memerlukan sesi terverifikasi (`ELEVATION_REQUIRED`) dan dicatat di Log Audit (`release.production_deploy_requested`, `release.staging_retry_requested`).
- Deploy Production hanya untuk commit yang sama dengan head main yang sudah sukses di Staging; workflow `production.yml` memeriksa ulang hal itu.

# Uji Staging (tab ketiga)

Halaman: Pengaturan > **Uji Staging** (`/uji-staging`) atau tab **Uji Staging** di Monitoring Sistem. Menampilkan empat aplikasi staging (Pelanggan, Merchant, Driver, Admin/Owner) dalam frame, sudah login sebagai akun uji, dengan tombol Layar Penuh (Esc untuk keluar), Daftar Cek di kanan, dan tombol keputusan di bawah. Semua aplikasi memakai satu database dan satu saluran realtime staging, jadi data saling terhubung.

## Daftar cek
Diambil otomatis dari bagian `## Daftar cek staging` di deskripsi tiap PR yang sudah di Staging tetapi belum di Produksi. Format baris: `- [ ] <alamat/role/halaman>: <indikator berhasil>`. Tanda ✓ (lolos) dan ✗ (gagal) tersimpan di `app_settings` (`release.checks`). Deploy Production tetap bisa ditekan, tetapi konfirmasinya menyebut poin yang belum dicek atau gagal.

## Cara kerja login otomatis
Halaman admin meminta satu tiket sekali pakai (berlaku 60 detik, ditandatangani HMAC) per aplikasi. Server staging menukarnya dengan sesi biasa untuk akun uji (`GET /api/v1/auth/staging-login`), lalu frame memuat aplikasi seperti habis login. Endpoint penukar hanya ada bila `STAGING_LOGIN_ACCOUNTS` terisi, dan konfigurasi menolak variabel itu di host non-staging.

## Pengaturan server (sekali)
Buat satu kunci acak panjang (minimal 32 karakter), mis. `openssl rand -hex 32`.

| Di mana | Variabel |
|---|---|
| `.env.production` (produksi, penerbit tiket) | `STAGING_LOGIN_SECRET=<kunci>` |
| `staging.env` (staging) | `STAGING_LOGIN_SECRET=<kunci yang sama>` |
| `staging.env` | `STAGING_LOGIN_ACCOUNTS=customer=<nomor WA akun uji pelanggan>,merchant=stg-merchant,driver=rhafa,admin=stg-owner` |
| `staging.env` | `EMBED_ANCESTORS=https://admin.caked.id,https://staging-admin.caked.id` |
| `.env.production` saja (disarankan) | `RELEASE_GITHUB_TOKEN=<token>`. Token ini bisa menjalankan deploy production, jadi jangan dipasang di `staging.env` (server staging lebih longgar). Tanpa token, Pantau Rilis di staging menampilkan "belum aktif"; pakai halaman Pantau Rilis di admin.caked.id. |

Setelah mengubah env, jalankan ulang aplikasi (staging: deploy staging; produksi: deploy). Tanpa `STAGING_LOGIN_SECRET` tab menampilkan "Uji Staging Belum Aktif".

Catatan keamanan (audit 19 Des 2026): kunci tiket dipakai bersama produksi dan staging, jadi ganti berkala (mis. tiap 90 hari, bersamaan dengan token GitHub) dan bersihkan data driver asli dari staging, karena akun `stg-owner` adalah Owner penuh di staging.
