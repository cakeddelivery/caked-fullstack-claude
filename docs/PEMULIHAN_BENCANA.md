# Pemulihan bencana dan ketahanan data

Dibuat 8 Nov 2026 dari audit kesiapan rilis. Tujuan: kalau VPS rusak total, sistem hidup lagi di server baru dalam **kurang dari 2 jam** dengan kehilangan data sekecil mungkin. Sejak arsip WAL aktif (9 Nov 2026), kehilangan data hanya **sekitar 5 menit** dan database bisa dikembalikan ke menit tertentu.

## Yang sudah berjalan
| Hal | Detail |
|---|---|
| Arsip WAL (pulih ke menit tertentu) | Setiap perubahan database dikirim terus-menerus (maksimal tertunda 5 menit) ke R2 `caked-backup/db-wal`, terenkripsi AES-256. Cadangan dasar harian 03:15 WIB, disimpan 7 hari. Lihat bagian *Arsip WAL* di bawah. |
| Cadangan database (dump) | Terenkripsi AES-256, **tiap 4 jam** (02:30, 06:30, 10:30, 14:30, 18:30, 22:30 WIB) ke R2 `caked-backup`. Jaring pengaman kedua yang tidak bergantung arsip WAL. |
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
8. Ubah DNS Cloudflare (`app`, `admin`, `driver`, `merchant`, `www`) ke IP baru. Portal memakai DNS only (tanpa proxy), jadi perubahan terasa sesuai TTL; turunkan TTL ke 1 menit sebelum latihan.
9. Cek `https://app.caked.id/health/ready`, login Owner, cek saldo beberapa driver, kirim satu WhatsApp uji.
10. Catat berapa menit yang dipakai dan apa yang tersangkut; perbarui dokumen ini.

## Foto di R2 (`caked-media`)
Cadangan database tidak berisi foto. Pastikan salah satu ini aktif:
- **Salinan media**: isi `MEDIA_MIRROR_SOURCE` di `.env.production` (skrip cadangan menyalin bucket foto ke folder `<BACKUP_OFFSITE_PATH>-media` di bucket cadangan tiap kali jalan, tanpa menghapus), **dan/atau**
- **Versioning**: di Cloudflare R2 belum ada versioning bawaan, jadi salinan media di atas adalah cara yang tersedia. Pastikan bucket `caked-backup` juga privat.
Cek berkala: jumlah objek di `caked-media` harus sama dengan jumlah di folder salinan.

## Arsip WAL: pulih ke menit tertentu
**Cara kerja.** PostgreSQL menulis semua perubahan ke catatan WAL. Container `db` menyalin tiap segmen WAL yang selesai (atau paling lama 5 menit sekali, `archive_timeout`) ke volume `walspool`. Container `wal` (`deploy/backup/wal-agent.sh`) mengompres, mengenkripsi (AES-256, `BACKUP_PASSPHRASE`, sama dengan cadangan lain), lalu mengunggahnya ke R2. Setiap hari 03:15 WIB container `wal` juga mengambil **cadangan dasar** (`pg_basebackup`) dan menghapus cadangan dasar serta segmen yang lebih tua dari 7 hari. Jaringan R2 yang lambat atau mati tidak pernah menghambat database: segmen menunggu di antrean `walspool` dan dikirim begitu R2 pulih.

| Lokasi di R2 | Isi |
|---|---|
| `caked-backup/db-wal/segments/` | Segmen WAL terenkripsi (`<nama>.gz.enc`) dan berkas riwayat timeline |
| `caked-backup/db-wal/base/<stempel>/` | Cadangan dasar terenkripsi + `SHA256SUMS`, `START_WAL`, dan penanda `DONE` (ditulis terakhir; cadangan tanpa `DONE` diabaikan) |
| `caked-backup/db-wal/status.json` | Denyut jantung untuk halaman Monitoring Owner |

Hal yang dijaga otomatis:
- Segmen dengan nama yang sudah ada di R2 tetapi **isi berbeda** tidak pernah menimpa. Disimpan di `/wal-spool/conflict`, alarm Monitoring menyala (misalnya dua server menulis ke arsip yang sama).
- Pemulihan yang gagal membaca R2 atau salah kunci **berhenti dengan galat**, tidak diam-diam berhenti di titik lebih lama.
- Monitoring Owner (kartu *Arsip WAL*, WhatsApp ke Owner): container berhenti lebih dari 10 menit, antrean segmen menumpuk lebih dari 20 menit, cadangan dasar lebih dari 32 jam, atau konflik. Opsional isi `WAL_PING_URL` (healthchecks.io, jadwal 5 menit) di `.env.production`.
- Biaya: ±300 berkas kecil per hari plus satu cadangan dasar, jauh di bawah batas gratis R2.

### Pasang di produksi (sekali, Cak Ed di VPS)
Lakukan di jam sepi (±1 menit database mati sebentar saat `db` dibuat ulang; aplikasi tersambung lagi otomatis). Data di volume `pgdata` tidak disentuh.

1. Ambil berkas terbaru dari `main` ke `/home/ubuntu/cak-ed` (`git pull`, atau salin `docker-compose.prod.yml` dan folder `deploy/` seperti biasa). Pastikan ada `deploy/db/` dan `deploy/backup/wal-agent.sh`.
2. Bangun image: `docker compose --env-file .env.production -f docker-compose.prod.yml build db backup wal`
3. Cadangan penuh dulu (jaring pengaman): `docker compose --env-file .env.production -f docker-compose.prod.yml exec backup backup.sh`, tunggu "backup complete".
4. Pasang: `docker compose --env-file .env.production -f docker-compose.prod.yml up -d --no-deps db` lalu `... up -d --no-deps backup wal`. **Jangan** `up -d app`. Tunggu `db` Healthy (`docker compose ... ps`).
5. Cek arsip jalan:
   - `docker compose ... exec db psql -U cak_ed -c "show archive_mode" -c "select archived_count, failed_count, last_archived_wal from pg_stat_archiver"`: `on`, `failed_count` 0.
   - `docker compose ... logs --tail 30 wal`: ada "WAL agent started" lalu "base backup ... done".
   - Paksa satu segmen: `docker compose ... exec db psql -U cak_ed -c "select pg_switch_wal()"`, dalam ±1 menit file baru muncul di R2 `caked-backup/db-wal/segments/`.
6. Latihan pulih (wajib, ±2 menit): lihat *Latihan uji pulih* di bawah. Selesai hanya kalau hasilnya `PITR RESTORE OK` dan jumlah data masuk akal.
7. Setelah kartu *Arsip WAL* di halaman Monitoring Owner berstatus Normal, selesai. (Sebelum langkah 4 selesai kartu itu menampilkan peringatan "Arsip WAL belum aktif": normal.)

Mundur bila ada masalah: kembalikan `docker-compose.prod.yml` lama dan `docker compose ... up -d --no-deps db`. Data aman karena formatnya sama dengan image PostgreSQL biasa.
Staging atau server tanpa R2: isi `WAL_ARCHIVE=off` di `.env.production` agar arsip tidak berjalan.
Pengaturan opsional di `.env.production`: `WAL_ARCHIVE_TIMEOUT` (detik, bawaan 300), `WAL_KEEP_DAYS` (bawaan 7), `WAL_BASE_HOUR` / `WAL_BASE_MINUTE` (bawaan 3:15), `WAL_OFFSITE_PATH` (bawaan `<BACKUP_OFFSITE_PATH>-wal`).

### Latihan uji pulih (tanpa menyentuh data hidup)
Memulihkan ke folder sementara di dalam container, mencetak jumlah baris, lalu menghapusnya:
```
docker compose --env-file .env.production -f docker-compose.prod.yml run --rm --no-deps --entrypoint pitr-restore.sh backup --drill
# ke menit tertentu (jam WIB; harus ≥ 30 menit setelah cadangan dasar terpakai):
docker compose ... run --rm --no-deps --entrypoint pitr-restore.sh backup --drill --target-time "2026-11-10 14:30"
```
Keluaran akhir `PITR RESTORE OK in NNs`. Catat NN di bagian *Hasil latihan* bawah.

### Pulihkan ke titik waktu (kejadian nyata, mis. salah hapus data pukul 14:32)
Data lama di volume `pgdata` **tidak disentuh**: hasil pemulihan ditulis ke volume baru, jadi mundur selalu mungkin.
1. Hentikan aplikasi dulu agar tidak ada data baru yang tercampur: `docker compose --env-file .env.production -f docker-compose.prod.yml stop app wal db`.
2. Buat volume kosong: `docker volume create cak-ed_pgdata_pulih`
3. Pulihkan ke volume itu (contoh titik 14:31 WIB, satu menit sebelum kejadian):
   ```
   docker compose --env-file .env.production -f docker-compose.prod.yml run --rm --no-deps -v cak-ed_pgdata_pulih:/pgdata --entrypoint pitr-restore.sh backup --live --publish-timeline --target-dir /pgdata --target-time "2026-11-10 14:31"
   ```
   `--publish-timeline` mengunggah berkas riwayat timeline baru ke arsip supaya pemulihan berikutnya bisa mengikutinya. Pakai **hanya** untuk pemulihan sungguhan yang hasilnya menjadi produksi.
   Tanpa `--target-time` skrip mengulang semua WAL yang ada (kasus server mati: data terakhir ±5 menit sebelum mati). `--base <stempel>` memilih cadangan dasar tertentu (daftarnya ditampilkan skrip). Hasil akhir harus `PITR RESTORE OK` dengan jumlah baris yang masuk akal.
4. Arahkan database ke volume hasil pemulihan: tambahkan `PGDATA_VOLUME=cak-ed_pgdata_pulih` di `.env.production`, lalu `docker compose ... up -d --no-deps db wal`. Cek data (login Owner, saldo beberapa driver), baru `up -d --no-deps app`.
5. Minta cadangan dasar baru pada timeline baru: `docker compose ... exec wal touch /wal-spool/BASE_NOW` (diambil dalam 1 menit, lihat `logs wal`).
6. Mundur (batal): hapus baris `PGDATA_VOLUME` dan `up -d --no-deps db`; volume `pgdata` lama masih utuh. Hapus volume lama hanya setelah yakin.
Catatan: pemulihan ke titik waktu **membuang** semua perubahan sesudah titik itu, termasuk order/top-up yang sah. Putuskan titiknya bersama Owner dan catat data yang harus diinput ulang. Kalau salah pilih titik, ulangi langkah 2-4 dengan volume baru dan titik lain (selama cadangan dasar 7 hari masih ada).

### Latihan di server lain (bukan pemulihan sungguhan)
Pakai `--live` **tanpa** `--publish-timeline`. Dengan begitu tidak ada yang ditulis ke arsip produksi di R2. Jangan pernah memakai `--publish-timeline` di server latihan: berkas `00000002.history` di arsip membuat pemulihan berikutnya (timeline `latest`) mengikuti cabang latihan dan berhenti di titik cabang. Kalau sudah terlanjur, hapus `caked-backup/db-wal/segments/00000002.history.gz.enc` (jangan sentuh `00000001.history`) di R2.

### VPS mati total dengan arsip WAL
Ikuti *Latihan "VPS mati total"* di bawah sampai langkah 4, lalu ganti langkah 5-6 dengan: pasang `docker compose ... build db backup wal`, jalankan `pitr-restore.sh --live --publish-timeline --target-dir /pgdata` (tanpa `--target-time`) pada volume `pgdata` baru, lalu `up -d --no-deps db wal` dan sisanya. Kehilangan data ±5 menit, bukan ±4 jam. Bila arsip WAL tidak bisa dipakai, cadangan dump 4 jam di atas tetap jalan.

### Hasil latihan
| Tanggal | Jenis | Waktu | Catatan |
|---|---|---|---|
| 9 Nov 2026 | Produksi: `--drill` dari cadangan dasar 17.34 | 10 dtk | users 63, drivers 59, orders 10, invoices 10, ledger 168, cocok dengan data hidup. Gagal pertama kali karena objek R2 tidak ada dikembalikan sebagai sukses (diperbaiki #152) |
| 9 Nov 2026 | Server lain: `--live` (Stage B) | 10 dtk | Jumlah baris cocok. Temuan: `--live` mengunggah timeline history ke arsip produksi; sekarang hanya dengan `--publish-timeline` |
| 9 Nov 2026 | Uji lokal (PostgreSQL 16 asli, penyimpanan lokal sebagai pengganti R2) | 5 dtk | Pulih ke menit tertentu (10 dari 50 order) dan pulih penuh (50 order) benar; kunci salah ditolak; konflik segmen terdeteksi; pemangkasan benar |
| 9 Nov 2026 | **VPS mati total** di server kosong lain (2 core, 4 GB RAM), hanya berbekal kata sandi backup, `.env.production`, dan akses R2/GitHub | Pulih DB 10 dtk; image dibangun + aplikasi hidup ±8 mnt dari nol | `PITR RESTORE OK`, jumlah data sama dengan produksi (63 user, 59 driver, 168 mutasi saldo). Aplikasi jalan di jaringan internal tanpa internet: `/health/ready` 200, tutup buku harian `COMPLETED`; uji keluar ke internet gagal (sesuai rencana). Temuan: `--live` mengunggah `*.history` ke arsip produksi (lihat peringatan di bawah) |

**Peringatan latihan di server lain:** `pitr-restore.sh --live` mengunggah file `NNNNNNNN.history` (timeline baru) ke arsip WAL di R2 memakai kunci yang ada di `.env.production`. Pada latihan, itu mencemari arsip **produksi** dan harus dihapus manual (`rclone deletefile offsite:<WAL_OFFSITE_PATH>/segments/00000002.history.gz.enc`; jangan hapus `00000001.history`). Selama skrip belum punya opsi menahan unggahan itu, jalankan latihan di server lain dengan `WAL_OFFSITE_PATH` menunjuk folder lain, atau hapus file history timeline baru sesudahnya. Latihan juga jangan menjalankan `backup`/`wal`/pengiriman WA dengan kunci produksi, dan jangan mengubah DNS.

## Cloudflare (dicek Cak Ed)
- Proxy (awan oranye) hanya untuk `www` dan `staging*`; portal `app`, `admin`, `driver`, `merchant` memakai DNS only karena proxy lewat Singapura terlalu lambat (8 Nov 2026). SSL mode **Full (strict)**.
- Firewall VPS: pembatasan 80/443 ke rentang IP Cloudflare **belum** dipasang dan tidak boleh dipasang selama portal DNS only (portal jadi tidak terjangkau). SSH dibatasi.
- Bucket `caked-media` dan `caked-backup` berstatus privat (tanpa domain publik / r2.dev dimatikan).
- Verifikasi 2 langkah aktif di akun Cloudflare dan GitHub.
