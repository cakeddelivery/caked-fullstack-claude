# Panduan Deploy Produksi (VPS)

Stack: **Caddy** (HTTPS otomatis) → **app** (Node) → **PostgreSQL**, ditambah **backup terenkripsi harian** dan media di **Cloudflare R2**.
Semua dijalankan dengan `docker-compose.prod.yml`.

## 0. Yang perlu disiapkan

| Kebutuhan | Catatan |
|---|---|
| VPS 2 vCPU / 2–4 GB RAM, Ubuntu 22.04/24.04 | Lokasi Indonesia atau Singapura |
| Domain + akses DNS | Buat record **A** `app.domainanda.id` → IP VPS |
| Akun Cloudflare R2 | 2 bucket: `cak-ed-media` (foto) dan `cak-ed-backups` (cadangan). **Pisahkan** akun/token agar satu kebocoran tidak menghapus keduanya. |
| Password manager | Simpan `BACKUP_PASSPHRASE`, password Postgres, kunci R2 |

## 1. Siapkan server (sekali)

```bash
# sebagai user non-root dengan sudo
sudo apt update && sudo apt -y upgrade
sudo apt -y install ufw fail2ban unattended-upgrades
sudo ufw allow OpenSSH && sudo ufw allow 80 && sudo ufw allow 443 && sudo ufw --force enable
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER   # login ulang setelah ini
```

Matikan login SSH dengan password (pakai SSH key saja) di `/etc/ssh/sshd_config` → `PasswordAuthentication no`.
Port database **tidak** dibuka ke luar; Postgres hanya bisa dijangkau app di jaringan internal Docker.

## 2. Ambil kode dan isi konfigurasi

```bash
git clone <repo-anda> cak-ed && cd cak-ed        # atau salin folder project ke server
cp .env.production.example .env.production
nano .env.production                              # isi semua nilai
chmod 600 .env.production
```

Secret yang dibuat sendiri: `openssl rand -base64 48` (untuk `TOKEN_SECRET`, `POSTGRES_PASSWORD`, `BACKUP_PASSPHRASE`).

## 3. Jalankan

```bash
docker compose -f docker-compose.prod.yml --env-file .env.production up -d --build
docker compose -f docker-compose.prod.yml ps
curl -s https://app.domainanda.id/health/ready
```

`migrate` menjalankan migrasi dan seed otomatis sebelum `app` hidup. Sertifikat HTTPS dibuat Caddy saat pertama kali domain diakses.

## 4. Buat Owner pertama (sekali)

```bash
docker compose -f docker-compose.prod.yml --env-file .env.production run --rm app \
  node dist/scripts/create-first-owner.js --name "Nama Owner" --phone 081234567890
```

Script menolak jalan bila Owner sudah ada. Login lewat OTP WhatsApp, lalu Owner membuat akun Ops/Finance lewat alur persetujuan Owner.

## 5. Pindahkan data dari PC lokal (bila perlu)

1. Di PC: `npm run backup:local` (menghasilkan `backups/<tanggal>/db.dump` dan folder `storage`).
2. Salin `db.dump` ke server, restore ke database produksi **kosong** sebelum langkah 3–4:

```bash
docker compose -f docker-compose.prod.yml --env-file .env.production up -d db
docker cp db.dump $(docker compose -f docker-compose.prod.yml ps -q db):/tmp/db.dump
docker compose -f docker-compose.prod.yml --env-file .env.production exec db pg_restore -U cak_ed -d cak_ed --no-owner --clean --if-exists /tmp/db.dump
```

3. Foto lokal ke R2 (jalankan di PC dengan `R2_*` terisi): `npm run storage:to-r2` — kunci objek sama, jadi data di database tetap cocok.

## 5a. Pindahkan foto bukti yang sudah ada di disk VPS ke R2

Setelah `R2_*` terisi di `.env.production` dan aplikasi di-deploy ulang, foto **baru** langsung masuk bucket. Foto **lama** di volume `media` dipindahkan dari dalam container (kunci objek sama, database tidak perlu diubah):

```bash
cd /home/ubuntu/cak-ed
docker compose --env-file .env.production -f docker-compose.prod.yml exec app node dist/scripts/sync-storage-to-r2.js
# cek hasilnya (jumlah diunggah), lalu bebaskan disk: file lokal dihapus HANYA bila ukuran di bucket sama
docker compose --env-file .env.production -f docker-compose.prod.yml exec app node dist/scripts/sync-storage-to-r2.js --delete-local
```

Cadangan (tiap 4 jam, lihat `docs/PEMULIHAN_BENCANA.md`) sudah dienkripsi dan diunggah ke bucket cadangan (lihat `BACKUP_OFFSITE_PATH`); salinan lokal hanya disimpan `BACKUP_KEEP_LOCAL_DAYS` hari. Setelah media pindah ke R2, arsip media di cadangan otomatis kosong; isi bucket media bisa disalin ke bucket cadangan lewat `MEDIA_MIRROR_SOURCE` (opsional).

### Membersihkan image Docker lama (penyebab utama disk penuh)

`deploy/cleanup-docker-images.sh` menyisakan image yang dipakai container ditambah 3 image aplikasi terbaru (versi sekarang, versi sebelumnya untuk rollback, satu cadangan). Tanpa `--apply` hanya menampilkan rencana. Jangan memakai `docker image prune -a`.

## 5b. WhatsApp lewat Fonnte (OTP, invoice, kabar untuk driver)

Fonnte adalah gateway **tidak resmi** (memakai sesi WhatsApp Web di perangkat yang Anda sambungkan). Murah dan cepat dipasang, tetapi WhatsApp bisa memblokir nomor yang dipakai. Karena itu:

1. **Pakai nomor khusus aplikasi** (kartu/nomor baru), jangan nomor pribadi atau nomor bisnis utama. Jika suatu saat diblokir, hanya nomor itu yang hilang.
2. Sambungkan nomor ke Fonnte (scan QR di dashboard Fonnte), salin **token perangkat** ke `FONNTE_TOKEN` dan set `OTP_PROVIDER=fonnte`.
3. Biarkan nomor "hangat": pakai bertahap, jangan langsung ratusan pesan pada hari pertama. Aplikasi sudah mengatur jeda 2–6 detik antar pesan non-OTP dan mengirim ulang otomatis dengan jeda bila gagal.
4. Kirim hanya kepada yang berkepentingan: pelanggan yang memesan (invoice) dan driver Anda sendiri. Jangan dipakai untuk promosi massal.
5. Pantau menu **Pesan WhatsApp** (Ops/Finance): pesan gagal dan tombol *Kirim ulang*. Bila banyak yang gagal, cek apakah perangkat masih terhubung di dashboard Fonnte.
6. **Siapkan cadangan**: bila nomor terblokir, notifikasi (invoice, top-up, klaim) berhenti terkirim — login Admin/Driver tidak terpengaruh (sudah lewat Email/Google, lihat 5f/5g). Siapkan nomor Fonnte pengganti, atau pindah ke **WhatsApp Business Platform resmi** yang sudah bisa dipilih langsung di Pengaturan → WhatsApp (lihat 5h), tanpa ganti kode.

Pesan yang dikirim otomatis: OTP login/verifikasi; invoice pelanggan saat order **selesai** (link yang sama dengan yang dibagikan driver); hasil top-up, klaim TF, dan perubahan data untuk driver. Isi pesan dihapus dari database setelah terkirim.

## 5c. Sesi login dan PWA

- Login bertahan lewat cookie **httpOnly** `ce_rt` (SameSite=Strict, hanya dikirim ke `/api/v1/auth/*`, `Secure` di produksi). Token akses hanya di memori halaman dan berumur `ACCESS_TOKEN_TTL_SECONDS` (default 30 menit); cookie memperbaruinya otomatis dan berputar (rotasi) tiap pemakaian.
- Masa sesi: **driver** 30 hari tanpa aktivitas (maks. 90 hari), **Owner/Ops/Finance** 7 hari tanpa aktivitas (maks. 30 hari).
- Bila cookie yang sudah dirotasi dipakai lagi (indikasi tersalin), seluruh sesi dicabut. Menonaktifkan akun atau mencabut perangkat langsung menghentikan pembaruan.
- Aplikasi bisa dipasang ke layar utama (PWA): di Chrome Android buka situs → menu → *Pasang aplikasi*; di iPhone Safari → Bagikan → *Tambah ke Layar Utama*. Ikon saat ini placeholder (`npm run icons` / `scripts/make-icons.mjs`); ganti file di `public/icons/` dengan logo asli.
- Service worker (`public/sw.js`) hanya menyimpan aset aplikasi agar terbuka di sinyal lemah; API, berkas privat, dan halaman invoice pelanggan tidak pernah disimpan.
- Caddy/HTTPS wajib untuk PWA dan cookie `Secure`; `TRUST_PROXY=uniquelocal` sudah diatur di compose (hanya mempercayai hop dari jaringan privat Docker tempat Caddy berada — `app` sendiri tidak membuka port publik, jadi tak ada jalur langsung yang bisa memalsukan alamat IP untuk melewati rate limit).

## 5d. Impor master data massal (CSV)

Menu **Master Data → Impor Massal** (Owner, Ops, Finance sesuai izin). Untuk tiap tabel: **Unduh template** → isi → simpan **CSV UTF-8** → **Unggah CSV** → periksa pratinjau (baru / ubah / sama / dilewati / error) → **Terapkan**. Semua-atau-tidak: bila ada satu baris error, tidak ada data yang tersimpan. Tabel Owner (tarif, layanan, biaya, jam, geofence, loyalty, rating) dan aturan Finance (iuran, denda, BPJSTK, reward driver) butuh **verifikasi tambahan Owner/Finance** (Profil Saya). Header template sama dengan sheet lama, jadi ekspor Supabase bisa langsung dipakai; angka boleh `Rp 14.000`, `14000` atau `0,3`.

Urutan yang disarankan: Layanan → Biaya Tambahan → Rates → Jam Operasional → Geofence → Outlet → Produk → Loyalty → Reward Driver → Iuran/Denda/BPJSTK → Rating. Kolom `Area` (kode area, mis. LMG) wajib bila ada lebih dari satu area. Charge tidak diimpor (tidak ada padanan). Data transaksi, kata sandi, dan PIN lama tidak diimpor.

## 5e. Koneksi WhatsApp dan status sistem di Pengaturan

Owner dapat mengatur token Fonnte di **Pengaturan → WhatsApp (Fonnte)** tanpa mengubah file atau restart: token diperiksa ke Fonnte, disimpan **terenkripsi** di database (AES-256-GCM, kunci turunan `TOKEN_SECRET`) dan tidak pernah ditampilkan lagi. Token di sini menggantikan `FONNTE_TOKEN` di `.env`; **Hapus token** mengembalikan ke `.env`. Simpan/hapus butuh verifikasi tambahan Owner. Tombol *Periksa koneksi* memeriksa status perangkat WhatsApp dan dapat mengirim satu pesan tes. Jangan mengganti `TOKEN_SECRET` setelah token disimpan (token tersimpan tidak terbaca lagi; simpan ulang).

**Pengaturan → Sistem** hanya menampilkan status (baca-saja): database (terhubung, versi, ukuran, migrasi) dan penyimpanan media (jenis, jumlah berkas, terhubung atau tidak). `DATABASE_URL` dan kunci `R2_*` sengaja tetap di file konfigurasi server, karena dibutuhkan sebelum aplikasi bisa berjalan.

## 5f. Login Email (WAJIB untuk Admin/Driver — jalur utama, lepas dari WhatsApp)

Dibangun setelah nomor WhatsApp/Fonnte kehilangan SIM card dan mengunci Owner dari sistemnya sendiri. Nomor HP tetap dipakai untuk data driver dan pengiriman invoice pelanggan, tapi **login Owner/Ops/Finance/Driver sekarang lewat kode email**, bukan lagi OTP WhatsApp. Tanpa `EMAIL_*` di `.env.production`, layar login otomatis jatuh kembali ke OTP WhatsApp lama — jadi aman dipasang bertahap, server tidak pernah kehilangan satu-satunya jalur login.

1. Daftar di `resend.com` (paket gratis: 3.000 email/bulan, jauh lebih dari cukup untuk volume OTP).
2. **Domains**: tambahkan domain Anda (mis. `caked.id`) dan ikuti verifikasi DNS (rekam TXT/CNAME yang diminta) — perlu beberapa menit sampai terverifikasi. Tanpa domain terverifikasi, Resend hanya bisa kirim ke alamat email pemilik akun (cukup untuk uji, tidak cukup untuk produksi).
3. **API Keys → Create API Key**, salin key-nya (tampil sekali).
4. Isi tiga variabel di `.env.production`:
   ```
   EMAIL_PROVIDER=resend
   RESEND_API_KEY=...
   EMAIL_FROM=Cak Ed <noreply@caked.id>
   ```
   (`EMAIL_FROM` harus pakai domain yang sudah diverifikasi di langkah 2.)
5. `docker compose -f docker-compose.prod.yml --env-file .env.production up -d` untuk memuat ulang konfigurasi. Layar login otomatis berganti ke form email begitu server mendeteksi `EMAIL_*` aktif.
6. **Setiap akun butuh email tercatat** sebelum bisa memakai jalur ini:
   - Driver baru: email jadi wajib diisi saat mendaftar (form aplikasi driver), otomatis tersimpan saat Owner/Ops menyetujui.
   - Driver/staf lama tanpa email: minta mereka login dulu dengan cara apa pun yang masih berfungsi (WhatsApp bila nomor mereka sendiri masih hidup, atau Google bila sudah tertaut), buka **Profil → Email login**, isi emailnya (butuh verifikasi tambahan sekali).
   - Kalau seseorang benar-benar terkunci total (tidak ada jalur masuk sama sekali), hubungi saya untuk akses pemulihan manual — persis yang dilakukan untuk pemulihan Owner.
7. Verifikasi tambahan (Owner maupun peran lain) sekarang juga terkirim lewat email, bukan WhatsApp — pastikan akun yang butuh menyetujui perubahan akses (Owner) sudah punya email tercatat.

## 5g. Login Google (jalur masuk utama Driver, Admin, dan Merchant)

Keputusan Owner 28 Sep 2026: Driver, Admin (Owner/Ops/Finance), dan Merchant masuk **hanya dengan Google**. OTP email/WhatsApp untuk mereka disembunyikan, marketplace dan invoice pelanggan tetap tanpa login. Login Google **tidak pernah membuat akun baru**: emailnya harus sama dengan email yang sudah terdaftar di akun Cak Ed, dan tautan Google dibuat otomatis saat masuk pertama kali (tidak perlu lagi menghubungkan dari Profil).

**Aman untuk dilewati sementara:** selama `GOOGLE_*` belum terisi, server otomatis tetap menyalakan OTP lama sehingga tidak ada yang terkunci.

1. Buka `console.cloud.google.com`, buat project baru (atau pakai yang sudah ada).
2. **APIs & Services → OAuth consent screen**: tipe **External**, isi nama aplikasi ("Cak Ed"), email dukungan, dan email developer. Lalu klik **Publish app** sehingga status menjadi **In production**. Mode *Testing* hanya mengizinkan sampai 100 pengguna uji yang didaftarkan satu per satu, sedangkan Driver dan Merchant akan terus bertambah. Aplikasi ini hanya meminta izin `openid email` (tidak sensitif), jadi publikasi tidak memerlukan peninjauan Google.
3. **APIs & Services → Credentials → Create Credentials → OAuth client ID**, tipe **Web application**.
4. Isi **Authorized redirect URIs** dengan **semua host portal yang dipakai**, persis, satu baris per host (server mengirim pengguna kembali ke host tempat ia mulai masuk, karena cookie sesi hanya berlaku di host itu):
   ```
   https://app.domainanda.id/api/v1/auth/google/callback
   https://admin.domainanda.id/api/v1/auth/google/callback
   https://driver.domainanda.id/api/v1/auth/google/callback
   https://merchant.domainanda.id/api/v1/auth/google/callback
   ```
   Hanya host yang tercantum di `ALLOWED_ORIGIN`, `ADMIN_ORIGIN`, `DRIVER_ORIGIN`, dan `MERCHANT_ORIGIN` yang dipakai; host lain jatuh ke `GOOGLE_REDIRECT_URI`.
5. Salin **Client ID** dan **Client secret**, isi di `.env.production`:
   ```
   GOOGLE_CLIENT_ID=...
   GOOGLE_CLIENT_SECRET=...
   GOOGLE_REDIRECT_URI=https://app.domainanda.id/api/v1/auth/google/callback
   ```
   Opsional (bawaan sudah sesuai keputusan Owner): `STAFF_OTP_LOGIN_ENABLED=false` (OTP staf mati; `true` untuk menghidupkan lagi bila Google bermasalah panjang) dan `PASSWORD_LOGIN_ENABLED=true` (kata sandi cadangan).
6. `docker compose -f docker-compose.prod.yml --env-file .env.production up -d --build` untuk memuat ulang konfigurasi.
7. **Pastikan setiap akun aktif punya email Google di datanya** (Owner, Ops, Finance, Driver, Merchant). Akun tanpa email tidak bisa masuk. Cek dengan:
   ```
   docker compose -f docker-compose.prod.yml --env-file .env.production exec db psql -U cak_ed -d cak_ed -c "select u.display_name, u.user_type, u.whatsapp_number from users u where u.deleted_at is null and u.status = 'ACTIVE' and u.user_type <> 'CUSTOMER' and (u.email is null or u.email = '');"
   ```
   Email diisi lewat Profil akun itu sendiri (Pengaturan → Email Login) atau, untuk yang sudah tidak bisa masuk, oleh Owner lewat database.
8. **Kata sandi cadangan:** tiap pengguna mengatur kata sandinya sendiri setelah masuk dengan Google (Profil → Pengaturan → Kata Sandi). Yang belum mengaturnya tidak bisa memakai jalur ini saat Google mati, jadi minta Owner dan Admin mengaturnya lebih dulu.

## 5g-2. Pembagian subdomain (keputusan Owner 28 Sep 2026)

| Alamat | Isi | Siapa yang bisa masuk |
|---|---|---|
| `caked.id` | Profil perusahaan publik (statis, dilayani Caddy langsung) dengan tombol ke semua pendaftaran | tidak ada login |
| `app.caked.id` | Marketplace, riwayat pesanan, invoice, dan formulir pendaftaran `/daftar/driver` serta `/daftar/merchant` | Customer (OTP WhatsApp, opsional); tanpa login portal |
| `driver.caked.id` | Portal Driver Cak Ed | hanya Driver |
| `merchant.caked.id` | Portal Merchant Cak Ed | hanya Merchant |
| `admin.caked.id` | Portal Admin Cak Ed | Owner, Ops, Finance |

Syarat agar pembatasan berlaku: isi `ADMIN_DOMAIN` + `ADMIN_ORIGIN`, `DRIVER_DOMAIN` + `DRIVER_ORIGIN`, dan `MERCHANT_DOMAIN` + `MERCHANT_ORIGIN` di `.env.production` (dan buat DNS-nya di Cloudflare). **Portal yang host-nya belum diatur tetap boleh masuk lewat `app.caked.id/masuk`**, jadi peluncuran bertahap tidak mengunci siapa pun; setelah semua host diatur, `/masuk` di app.caked.id ditutup otomatis.

Catatan: driver yang sudah memasang aplikasi dari `app.caked.id` akan melihat marketplace. Minta mereka membuka `driver.caked.id` lalu memasang ulang (Tambahkan ke Layar Utama).

## 5h. WhatsApp API resmi (Meta Cloud API) sebagai provider notifikasi kedua

Ini murni kanal **notifikasi** (invoice pelanggan, hasil top-up, klaim TF, perubahan profil driver) — bukan untuk login (itu sudah lewat Email/Google). Dipilih langsung di **Pengaturan → WhatsApp**, tidak perlu ganti kode maupun `.env`; Fonnte tetap jalan sampai Anda sendiri memilih provider lain di layar itu.

1. Di Meta Business Suite → **Business Settings → Users → System Users**, buat System User baru (atau pakai yang ada), lalu **Generate New Token** dengan permission `whatsapp_business_messaging`. Ini token **permanen**, beda dari token sementara 24 jam yang tampil default di dashboard App — pakai yang ini supaya tidak perlu diperbarui tiap hari.
2. Buka **WhatsApp → API Setup** di App Meta Anda, salin **Phone Number ID** nomor yang mau dipakai (nomor test cukup untuk uji coba, terbatas ke 5 penerima yang didaftarkan sebagai *test recipient* di halaman yang sama).
3. Masuk ke Cak Ed → **Pengaturan → WhatsApp**, pilih provider **"WhatsApp Resmi (Meta)"**, tempel Access Token dan Phone Number ID, simpan (diverifikasi ke Meta dulu sebelum tersimpan).
4. Kirim pesan tes ke nomor yang sudah terdaftar sebagai test recipient, pastikan masuk.
5. **Batasan penting sebelum dipakai produksi penuh**: Meta mewajibkan **template pesan pra-disetujui** untuk memulai percakapan di luar jendela 24 jam sejak pesan terakhir dari penerima — pesan bebas (yang dipakai sekarang) hanya jalan dalam sesi 24 jam aktif. Untuk notifikasi one-way seperti invoice/top-up ini berarti perlu diajukan template resmi (Message Templates di dashboard Meta) sebelum benar-benar menggantikan Fonnte untuk semua pelanggan/driver, bukan hanya nomor test.

## 5i. Monitoring dan alert

`GET /health/ready` (dan `/api/v1/health/ready`) memberi status 503 dengan rincian bila salah satu ini bermasalah — **arahkan UptimeRobot (atau layanan sejenis) ke endpoint ini**, karena satu titik ini sudah mewakili semuanya:

- **Database**: konektivitas ke tabel inti.
- **Antrean pesan (`checks.outbox`)**: `fail` bila ada >5 pesan berstatus `FAILED` secara permanen, atau >20 pesan `PENDING` yang sudah macet >10 menit (bukan sekadar sedang antre).
- **Disk (`checks.disk`)**: `fail` bila ruang kosong di server <10%. Dilewati (tidak dianggap gagal) di platform yang tidak mendukung pengecekan ini.
- **Penutupan 23:59 (`checks.daily_close`)**: setelah jam 01:00 WIB, `fail` bila penutupan hari sebelumnya tercatat `FAILED` atau macet di `RUNNING` >15 menit. Belum pernah jalan sama sekali (`MISSING`) tidak dianggap gagal — pekerja penutupan otomatis mengejar ketertinggalan dalam 1 menit setelah server hidup.

**Galat 5xx dan exception tak tertangani** dikirim ke **Sentry** bila `SENTRY_DSN` diisi (akun Sentry sudah dibuat di Tahap 0.5):

1. Di dashboard Sentry, buat **Project** baru bertipe **Node.js** (atau **Node.js Express**, keduanya cocok untuk Fastify).
2. Salin **DSN** dari **Settings → Client Keys (DSN)** project itu.
3. Isi `SENTRY_DSN=...` di `.env.production` (lewat SSH/Termius seperti kredensial lain, bukan lewat chat), lalu `docker compose -f docker-compose.prod.yml --env-file .env.production up -d`.
4. Tanpa `SENTRY_DSN`, aplikasi berjalan identik — hanya tanpa laporan otomatis ke Sentry.
5. **Penelusuran performa:** 5% permintaan dicatat sebagai transaksi per rute (mis. `GET /api/v1/orders/:id`) supaya endpoint lambat terlihat di Sentry → Performance. Ubah dengan `SENTRY_TRACES_SAMPLE_RATE` (0 sampai 1, `0` mematikan). Pemeriksaan `/health` tidak dicatat.
6. Atur **Alert Rules** di Sentry (mis. email/Slack setiap issue baru) sesuai preferensi Anda — ini diatur di sisi Sentry, bukan di kode.

## 6. Backup (otomatis) dan uji restore

- Layanan `backup` membuat dump setiap hari 02:30 WIB, **mengenkripsi** (AES-256) lalu mengunggah ke `BACKUP_OFFSITE_PATH`. Salinan lokal 7 hari, off-site 30 hari.
- Cek status: `docker compose -f docker-compose.prod.yml exec backup cat /backups/last_status.txt` dan `logs backup`.
- Isi `BACKUP_PING_URL` dengan layanan seperti **healthchecks.io** (gratis untuk penggunaan ini) agar Anda **diberi tahu jika backup berhenti atau gagal**: buat satu *check* baru di sana, atur jadwalnya "setiap hari sekitar 02:30 WIB" dengan toleransi keterlambatan (mis. 2 jam), salin URL ping-nya ke `BACKUP_PING_URL`. Backup yang sukses meng-ping URL itu; backup yang gagal meng-ping `<URL>/fail` secara eksplisit — atur alert email/WhatsApp untuk kedua kondisi (gagal eksplisit maupun tidak ada ping sama sekali) di pengaturan check tersebut.
- **Uji pulih otomatis (mingguan)**: `deploy/backup/install-restore-drill.sh` (tempel sekali di VPS) memasang cron Minggu 05:00 WIB. Skrip `restore-drill.sh` mengunduh cadangan off-site terbaru, mencocokkan SHA256SUMS, mendekripsi, memulihkannya ke database sementara `cak_ed_drill` (database live tidak disentuh), membandingkan jumlah baris, lalu menghapus database sementara. Hasil dikirim lewat WhatsApp (Fonnte) ke semua Owner aktif: selalu saat gagal, dan ringkasan "berhasil" saat sukses (`DRILL_NOTIFY_OK=false` untuk mematikan). Gagal juga bila cadangan terbaru lebih tua dari 2 hari (`DRILL_MAX_AGE_DAYS`). Status terakhir: `/backups/last_drill.txt`; log: `~/restore-drill.log`. Opsional: `BACKUP_DRILL_PING_URL` (healthchecks.io), `DRILL_ALERT_PHONE` (nomor tujuan lain).
- Uji manual ke database sementara (aman, tidak menyentuh data live):

```bash
docker compose -f docker-compose.prod.yml --env-file .env.production run --rm --entrypoint restore.sh backup \
  /backups/2026-09-21_02-30/db.dump.enc
```

## 7. Update aplikasi

```bash
git pull
docker compose -f docker-compose.prod.yml --env-file .env.production up -d --build
```

Migrasi jalan otomatis. Sebelum update besar, jalankan backup manual: `docker compose ... exec backup /usr/local/bin/backup.sh`.

## 8. Checklist keamanan sebelum go-live

- [ ] `.env.production` tidak ada di git, izin `600`, backup passphrase tersimpan di password manager.
- [ ] Firewall hanya membuka 22, 80, 443. SSH hanya dengan key.
- [ ] Bucket R2 media **privat** (tidak ada akses publik); logo tampil lewat aplikasi.
- [ ] Bucket backup berbeda dari bucket media, token R2 dibatasi ke bucket masing-masing.
- [ ] WhatsApp (Fonnte) memakai **nomor khusus aplikasi**, perangkat terhubung, dan ada rencana cadangan bila nomor terblokir (nomor pengganti atau WhatsApp Business Platform).
- [ ] Uji restore berhasil minimal sekali.
- [ ] Owner sudah login dan mengaktifkan verifikasi tambahan.
- [ ] Monitoring uptime (mis. UptimeRobot) pada `https://domain/health/ready` (sudah mencakup DB, antrean pesan, disk, penutupan 23:59 — lihat bagian 5i).
- [ ] `BACKUP_PING_URL` (healthchecks.io) terisi dan sudah diuji (biarkan satu backup gagal sengaja untuk memastikan alert masuk).
- [ ] `SENTRY_DSN` terisi (opsional tapi disarankan) agar galat 5xx dan exception tak tertangani terlapor otomatis.

## 9. Perintah harian

```bash
docker compose -f docker-compose.prod.yml logs -f app        # log aplikasi
docker compose -f docker-compose.prod.yml restart app        # restart
docker compose -f docker-compose.prod.yml exec db psql -U cak_ed cak_ed   # konsol database
docker system df                                             # pemakaian disk
```

## Catatan

- Volume `pgdata` berisi database. Jangan jalankan `docker compose down -v` (menghapus volume = menghapus data).
- Penutupan harian 23:59 WIB berjalan di dalam proses `app`; pastikan hanya **satu** instance `app` yang hidup.
- Bila `R2_*` kosong, media disimpan di volume `media` pada server dan ikut masuk backup, tetapi tidak bertahan bila VPS dibangun ulang tanpa restore.
