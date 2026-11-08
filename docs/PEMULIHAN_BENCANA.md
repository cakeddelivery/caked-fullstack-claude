# Pemulihan bencana dan ketahanan data

Dibuat 8 Nov 2026 dari audit kesiapan rilis. Tujuan: kalau VPS rusak total, sistem hidup lagi di server baru dalam **kurang dari 2 jam** dengan kehilangan data sekecil mungkin.

## Yang sudah berjalan
| Hal | Detail |
|---|---|
| Cadangan database | Terenkripsi AES-256, **tiap 4 jam** (02:30, 06:30, 10:30, 14:30, 18:30, 22:30 WIB) ke R2 `caked-backup`. Kehilangan data maksimal sekitar 4 jam. |
| Retensi | Cadangan 02:30 disimpan 30 hari; yang lain 3 hari (`BACKUP_KEEP_INTERMEDIATE_DAYS`). |
| Uji pulih | Otomatis tiap Minggu 05:00 WIB, kabar lewat WhatsApp. |
| Pencocokan saldo | Tiap malam 02:00 WIB, WhatsApp ke Owner kalau saldo driver/merchant tidak cocok dengan mutasinya. |
| Peringatan disk | WhatsApp harian saat sisa disk di bawah 20%, darurat di bawah 10%. |

## Setelah deploy jadwal 4 jam: yang dilakukan Cak Ed sekali
1. Di healthchecks.io, ubah jadwal check cadangan menjadi **tiap 4 jam**, toleransi 1 jam. Kalau tetap "harian", tidak ada alarm saat cadangan sore gagal.
2. (Opsional) tambahkan di `.env.production`: `BACKUP_EVERY_HOURS=4` (bawaan sudah 4). Pakai `24` untuk kembali ke sekali sehari.
3. Terapkan `docker compose --env-file .env.production -f docker-compose.prod.yml up -d backup` (jangan `up -d app`).

## Latihan "VPS mati total" (lakukan sekali, catat waktunya)
Bahan yang harus ada **di luar VPS**: `.env.production` (di pengelola kata sandi), `BACKUP_PASSPHRASE`, akses R2, akses GitHub/GHCR, akses DNS Cloudflare.

1. Buat VPS baru (Ubuntu 24.04, minimal 2 vCPU / 4 GB / 40 GB). Pasang Docker + Compose. Firewall: 22, 80, 443.
2. `git clone` repo ke `/home/ubuntu/cak-ed`, salin `.env.production` dari pengelola kata sandi.
3. `docker login ghcr.io`, lalu tarik image aplikasi yang sama dengan produksi (`APP_IMAGE=ghcr.io/cakeddelivery/caked-fullstack-claude:<sha>`).
4. Jalankan hanya database: `docker compose --env-file .env.production -f docker-compose.prod.yml up -d db`.
5. Unduh cadangan terbaru dari R2: `rclone copy offsite:<BACKUP_OFFSITE_PATH>/<folder-terbaru> ./pulih` (atau lewat dasbor Cloudflare).
6. Pulihkan: `docker compose ... run --rm --no-deps --entrypoint restore.sh -v $PWD/pulih:/pulih backup /pulih/db.dump.enc cak_ed`
   (ganti sasaran `cak_ed` hanya karena ini server baru yang kosong).
7. Jalankan semuanya: `APP_IMAGE=... docker compose ... up -d`.
8. Ubah DNS Cloudflare (`app`, `admin`, `driver`, `merchant`, `www`) ke IP baru. Dengan proxy Cloudflare aktif, perubahan terasa dalam hitungan menit.
9. Cek `https://app.caked.id/health/ready`, login Owner, cek saldo beberapa driver, kirim satu WhatsApp uji.
10. Catat berapa menit yang dipakai dan apa yang tersangkut; perbarui dokumen ini.

## Foto di R2 (`caked-media`)
Cadangan database tidak berisi foto. Pastikan salah satu ini aktif:
- **Salinan media**: isi `MEDIA_MIRROR_SOURCE` di `.env.production` (skrip cadangan menyalin bucket foto ke folder `<BACKUP_OFFSITE_PATH>-media` di bucket cadangan tiap kali jalan, tanpa menghapus), **dan/atau**
- **Versioning**: di Cloudflare R2 belum ada versioning bawaan, jadi salinan media di atas adalah cara yang tersedia. Pastikan bucket `caked-backup` juga privat.
Cek berkala: jumlah objek di `caked-media` harus sama dengan jumlah di folder salinan.

## Pemulihan ke titik waktu (opsional, tahap berikutnya)
Cadangan tiap 4 jam berarti kehilangan maksimal ±4 jam. Untuk "kembali ke menit tertentu" dibutuhkan pengarsipan WAL (alat: WAL-G atau pgBackRest ke R2). Ini mengubah konfigurasi PostgreSQL produksi, jadi **harus diuji dulu di staging** dan tidak boleh dipasang sembarangan. Langkah rencana:
1. Di staging: ganti image `postgres:16-alpine` dengan image yang memuat WAL-G, set `archive_mode=on` dan `archive_command='wal-g wal-push %p'`, kredensial R2 khusus bucket baru `caked-wal`.
2. Backup dasar (`wal-g backup-push`) tiap malam, simpan 7 hari.
3. Latihan pulih ke titik waktu (`wal-g backup-fetch` + `recovery_target_time`) dan ukur waktunya.
4. Baru setelah sukses di staging, terapkan di produksi di jam sepi dengan cadangan penuh sebelumnya.
Dikerjakan sebagai PR dan latihan terpisah bila Cak Ed memutuskan jeda 4 jam masih terlalu longgar.

## Cloudflare (dicek Cak Ed)
- Proxy (awan oranye) aktif untuk `app`, `admin`, `driver`, `merchant`, `www`; SSL mode **Full (strict)**.
- Firewall VPS (ufw) hanya menerima 80/443 dari rentang IP Cloudflare, SSH dibatasi.
- Bucket `caked-media` dan `caked-backup` berstatus privat (tanpa domain publik / r2.dev dimatikan).
- Verifikasi 2 langkah aktif di akun Cloudflare dan GitHub.
