# CI/CD GitHub Actions

Workflow ini mengikuti urutan yang disetujui Owner:

1. Perbaikan dikerjakan dan diverifikasi di local.
2. Perubahan diajukan lewat Pull Request ke `main` (CI berjalan di PR).
3. Setelah approval akun `cakeddelivery` dan merge ke `main`, GitHub Actions menjalankan CI lalu deploy staging otomatis untuk commit itu.
4. Setelah staging direview, production hanya bisa dijalankan manual (`workflow_dispatch` dengan SHA ujung `main` yang sudah sukses di staging) melalui GitHub Environment approval.

Sejak 20 Okt 2026 (keputusan Owner) staging dan production sama-sama mengikuti `main`. Branch `migration/vps-source-20261016-195308` sudah digabung ke `main` dan tidak lagi di-deploy.

## Status verifikasi (18 Okt 2026)

Trigger otomatis `push → CI → workflow_run → Deploy staging` **terbukti menyala end-to-end**, dibuktikan dengan push verifikasi ke `migration/vps-source-20261016-195308` (CI sukses → job `deploy` di `staging.yml` benar-benar jalan dengan `DEPLOY_SHA` yang benar, bukan `skipped`). `production.yml` masih belum pernah di-`workflow_dispatch` — pola login GHCR-nya belum teruji, lihat catatan di PR #24.

Staging (`https://staging.caked.id`) berhasil dibuat hidup pertama kalinya hari ini lewat deploy manual di VPS, setelah menemukan dan memperbaiki 4 masalah berurutan yang sebelumnya selalu bikin deploy gagal diam-diam (container tidak pernah hidup, health-check `wget` ke `172.18.0.1` selalu `connection refused`):

1. **`.env.production` tidak pernah ada** di `~/cak-ed-staging/app` di VPS — cuma `.env.production.example` (template). Ini penyebab utama kenapa 3+ percobaan deploy GitHub Actions sebelumnya selalu gagal di langkah health-check.
2. **`docker compose` butuh `--env-file .env.production` eksplisit** di setiap command — tanpa flag itu, Compose diam-diam cuma baca file bernama `.env` (yang tidak ada), bukan `.env.production`, jadi semua variabel dianggap kosong walau file-nya ada dan terisi benar.
3. **Nilai kosong (`VAR=`) bukan sama dengan variabel tidak ada** untuk field `.optional()` di `src/config/env.ts` — `FONNTE_TOKEN`, `R2_*`, `ANTHROPIC_API_KEY` di `.env.production.example` dulu dibiarkan tanpa `#` dengan nilai kosong, jadi divalidasi sebagai string kosong (gagal `.min()`/`.url()`) alih-alih dianggap benar-benar unset. Sudah diperbaiki di `.env.production.example` (dikomentari `#` semua, dengan catatan jelas) — kalau `.env.production` di server dibuat dari template lama, sinkronkan manual.
4. **`POSTGRES_PASSWORD` cuma diterapkan sekali saat volume data Postgres pertama kali di-inisialisasi** — mengubah `.env.production` setelah itu tidak otomatis mengubah password di database yang sudah berjalan. Perlu `ALTER USER` manual atau reset volume (aman sebelum go-live sungguhan, destruktif untuk data).

Setelah keempatnya diperbaiki: `migrate`, `app`, `db`, `caddy`, `backup` semua `Healthy`/`Started`, Caddy berhasil dapat sertifikat Let's Encrypt otomatis untuk `staging.caked.id` begitu DNS A record dibuat, dan endpoint publik `https://staging.caked.id/health/live` terverifikasi merespons normal dari browser.

## Required GitHub configuration

Repository variable/secret yang diperlukan:

- `STAGING_SSH_PRIVATE_KEY`
- `STAGING_KNOWN_HOSTS`
- `STAGING_HOST`
- `STAGING_USER`
- `STAGING_HEALTH_URL`
- `PRODUCTION_SSH_PRIVATE_KEY`
- `PRODUCTION_KNOWN_HOSTS`
- `PRODUCTION_HOST`
- `PRODUCTION_USER`
- `PRODUCTION_HEALTH_URL`

Login GHCR di server tidak memakai secret sendiri: kedua workflow mengirim token workflow (`github.token`, izin `packages: read`) ke `sudo docker login`, karena adapter berjalan sebagai root lewat `sudo` dan karena itu membaca kredensial dari `/root/.docker/config.json`, bukan milik user SSH.

Gerbang "staging sukses untuk commit ini" di `production.yml` mencocokkan judul run staging (`Deploy staging <sha>`), bukan `head_sha` run. Run `workflow_dispatch` mencatat `head_sha` = ujung ref tempat ia dijalankan (biasanya `main`), bukan commit yang di-deploy, sehingga pencocokan lewat `--commit` bisa lolos padahal staging menjalankan commit lain (terjadi 20 Okt 2026: run staging #14 tercatat `1fcd71c` tapi men-deploy `1698eb1`).

`docker-compose.prod.yml` membaca `APP_IMAGE` (bawaan `cak-ed-app:latest`, jadi deploy manual `up -d --build` tidak berubah) agar adapter produksi bisa menjalankan image GHCR yang tidak berubah-ubah.

Runtime secrets such as `POSTGRES_PASSWORD`, `TOKEN_SECRET`, R2 credentials, backup passphrase, email credentials, and provider tokens remain on their respective servers. They are not copied into GitHub Actions.

## Required server adapters

The workflows deliberately call two root-owned server adapters so the deployment procedure remains explicit and reviewable:

- `/usr/local/bin/cak-ed-staging-deploy <commit-sha> <image>`
- `/usr/local/bin/cak-ed-production-deploy <commit-sha> <image>`

The staging adapter must preserve the documented `/home/ubuntu/cak-ed-staging` backup, file allowlist, `staging.env`, messaging/job protections, and `cak-ed-staging.service` restart boundary.

The production adapter must:

1. verify the requested image digest/tag;
2. create and validate a pre-deploy backup;
3. run the Compose `migrate` service;
4. start the Compose stack with `APP_IMAGE` set to the requested immutable image;
5. verify `/health/live` and `/health/ready`;
6. retain the previous image reference for manual rollback.

The adapters are intentionally not created or executed by these workflow changes. They require server-side review and installation before enabling deployment.

## Branch protection

Configure `main` so direct pushes are disabled, CI is required, and the production environment requires approval from `cakeddelivery`. Staging deploys every successful CI run on `main`.
