# Monitoring Sistem (khusus Owner)

Halaman: portal admin > Pengaturan > **Monitoring Sistem** (`/monitoring`, izin `owner.users.manage`, hanya Owner). Data diperbarui otomatis tiap 15 detik.

## Yang dipantau
| Bagian | Sumber | Perlu pasang apa? |
|---|---|---|
| Disk, RAM, CPU, uptime, ukuran dan koneksi database | Dibaca langsung oleh aplikasi | Tidak ada |
| Permintaan, galat 5xx/4xx, kecepatan (P95) 15 menit, 1 jam, 24 jam | Penghitung di memori aplikasi (reset tiap deploy) | Tidak ada |
| Kesehatan (database, antrean WA, disk, tutup buku) | Sama dengan `/health/ready` | Tidak ada |
| Riwayat cadangan | Daftar objek di bucket R2 cadangan (`BACKUP_OFFSITE_PATH`) | Kunci R2 sudah ada di `.env.production` (`RCLONE_CONFIG_OFFSITE_*`). Bila token itu tidak boleh membaca daftar, isi `MONITOR_BACKUP_ACCESS_KEY_ID/SECRET_ACCESS_KEY` |
| Arsip WAL (pulih ke menit tertentu) | Berkas `status.json` yang ditulis container `wal` tiap menit ke R2 (`<BACKUP_OFFSITE_PATH>-wal`) | Sama dengan cadangan; lihat `docs/PEMULIHAN_BENCANA.md` |
| Cloudflare (zona, proxy DNS, pemakaian R2) | API Cloudflare | Token read-only, lihat di bawah |
| Fonnte (status perangkat, paket, sisa kuota, masa aktif) | API Fonnte `/device` | Token Fonnte yang sudah dipakai aplikasi |
| KelontongAI | Log parser di database (permintaan dan gagal) | Tidak ada. Pemakaian dihitung dari log aplikasi ini, bukan dasbor KelontongAI |
| Satelit hujan (NOAA Himawari-9) | Citra terbaru di bucket publik NOAA | Tidak ada. Server harus boleh menghubungi `noaa-enterprise-rainrate-pds.s3.amazonaws.com`; lihat `docs/CHARGE_HUJAN.md` |
| SSL tiap domain | Koneksi TLS dari aplikasi | Atur `MONITOR_DOMAINS` bila perlu |
| Image Docker dan disk VPS | `deploy/host-stats.sh` di VPS | Lihat di bawah |
| Domain, VPS, token KelontongAI (Fonnte otomatis bila API memberi tanggal) | Tanggal yang Owner isi di halaman | Isi di kartu "Langganan Dan Masa Aktif" |

## Peringatan WhatsApp ke Owner
Ke nomor `HEALTH_ALERT_WHATSAPP` (atau `DAILY_REPORT_OWNER_WHATSAPP`). Dicek tiap 10 menit, perlu 2 kali berturut-turut agar tidak ada alarm palsu, maksimal sekali sehari per masalah.
- Disk di bawah 20% (peringatan) / 10% (penting); RAM di atas 85% / 95%; beban CPU tinggi
- Database tidak bisa diakses, koneksi di atas 80%, ukuran lebih dari 20 GB
- 5xx di atas 5% dari 15 menit terakhir (minimal 30 permintaan)
- Cadangan terakhir lebih dari 9 jam (jadwal tiap 4 jam), atau belum ada
- Arsip WAL: container `wal` diam lebih dari 10 menit, antrean segmen tertahan lebih dari 20 menit, cadangan dasar lebih dari 32 jam, atau segmen konflik; peringatan juga bila belum aktif (isi `WAL_ARCHIVE=off` di `.env.production` bila memang tidak dipakai)
- Zona Cloudflare bermasalah; R2 mencapai 80% batas gratis
- Fonnte terputus / token ditolak / kuota di bawah 100
- Data hujan satelit tidak bisa dibaca (Charge Hujan tetap bisa dinyalakan dengan foto)
- SSL kurang dari 14 hari
- Image Docker 40 buah atau 20 GB; statistik VPS tidak diperbarui 36 jam
- **Langganan (domain, VPS, Fonnte, token KelontongAI): WA pada H-7, H-3, H-1, hari H, lalu tiap hari bila terlewat**

## Pasang di VPS (manual, sekali)
1. Cloudflare > My Profile > API Tokens > Create Token (Custom): Account `Workers R2 Storage: Read`, Zone `Zone: Read` dan `DNS: Read`. Isi `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_ZONE_ID` di `.env.production`.
2. Statistik VPS:
   ```sh
   cp deploy/host-stats.sh ~/host-stats.sh && chmod +x ~/host-stats.sh
   sh ~/host-stats.sh && cat ~/host-stats/stats.json
   (crontab -l; echo '*/5 * * * * sh /home/ubuntu/host-stats.sh') | crontab -
   ```
   `docker-compose.prod.yml` di repo sudah memasang folder itu ke `/host-stats` (read-only). Salin compose terbaru ke VPS (manual), lalu deploy biasa lewat workflow agar container app memakainya.
3. Restart aplikasi lewat deploy biasa agar variabel baru terbaca.
