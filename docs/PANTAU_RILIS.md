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
