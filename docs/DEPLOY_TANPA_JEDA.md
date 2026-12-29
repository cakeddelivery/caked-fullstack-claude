# Deploy production tanpa jeda

Versi baru dinyalakan di samping versi lama, diperiksa sehat, baru trafik dipindah. `app` tetap nama layanan yang hidup
di akhir, jadi perintah lain (`docker compose exec app ...`) tidak berubah.

## Cara kerja
1. Migrasi database jalan (versi lama masih melayani, jadi migrasi harus cocok dengan versi lama).
2. `app-green` (image baru) menyala dan harus lolos `/health/ready`. Kalau tidak, berhenti di sini: versi lama tetap melayani.
3. `app` lama berhenti dengan halus: `/health/route` jadi 503, Caddy memindah trafik, permintaan yang berjalan diselesaikan.
4. `app` dibuat ulang dengan image baru, lalu `app-green` berhenti dengan cara yang sama.

Penjadwal dan antrean pesan hanya jalan di satu proses (kunci di PostgreSQL), jadi tidak terkirim dua kali.

## Pasang di server (sekali)
Kode ini harus sudah live di production (deploy biasa) sebelum dipasang. Di server:

```
cd /home/ubuntu/cak-ed
git fetch -q origin main && git checkout origin/main -- docker-compose.rolling.yml deploy/rolling
sudo bash deploy/rolling/pasang.sh cek      # hanya memeriksa dan menampilkan perubahan
sudo bash deploy/rolling/pasang.sh pasang
```

`pasang` mencadangkan lalu mengubah hanya blok `(app_proxy)` + opsi `log` di Caddyfile server (baris lain tetap) dan dua
baris di `/usr/local/bin/cak-ed-production-deploy` (migrate + `up -d` diganti `deploy/rolling/deploy.sh`). Kalau situs
tidak menjawab sesudah Caddy dimuat ulang, Caddyfile lama dikembalikan otomatis.

Kembali ke cara deploy lama: `sudo bash deploy/rolling/pasang.sh kembali`.

## Kembali ke versi lama
`sudo sh deploy/rolling/deploy.sh <image sebelumnya>` (dicetak di akhir setiap deploy). Migrasi tidak dibalik.

## Uji
Saat deploy berjalan: `node deploy/rolling/uji-tanpa-jeda.mjs 90 https://app.caked.id/health/live https://app.caked.id/` harus `0 failed`.

## Batas yang tidak tertutup
- Server mati, restart VPS, pembaruan Docker, restart database atau Caddy tetap membuat jeda.
- Migrasi yang menghapus atau mengganti nama kolom harus dipecah dua rilis (dijaga `tests/migration-rolling.test.ts`).
- Sambungan realtime tersambung ulang sendiri dalam beberapa detik lalu memuat ulang data.
- Selama beberapa detik dua versi hidup: butuh kira-kira 200 sampai 300 MB RAM tambahan dan sampai 10 koneksi database tambahan.
