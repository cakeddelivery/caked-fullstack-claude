# Deploy production tanpa jeda

Versi baru dinyalakan di samping versi lama, diperiksa sehat, baru trafik dipindah. `app` tetap nama layanan yang hidup
di akhir, jadi perintah lain (`docker compose exec app ...`) tidak berubah.

## Cara kerja
1. Migrasi database jalan (versi lama masih melayani, jadi migrasi harus cocok dengan versi lama).
2. `app-green` (image baru) menyala dan harus lolos `/health/ready`. Kalau tidak, berhenti di sini: versi lama tetap melayani.
3. `app` lama berhenti dengan halus: `/health/route` jadi 503, Caddy memindah trafik, permintaan yang berjalan diselesaikan.
4. `app` dibuat ulang dengan image baru, lalu `app-green` berhenti dengan cara yang sama.

Penjadwal dan antrean pesan hanya jalan di satu proses (kunci di PostgreSQL), jadi tidak terkirim dua kali.

## Pasang di server (sekali, sesudah 1 Januari 2027)
Urutannya penting. Jangan lakukan langkah 2 sebelum langkah 1 live.
1. Rilis biasa yang berisi kode ini. Cek: `sudo docker compose exec -T app node -e "fetch('http://127.0.0.1:3000/health/route').then(r=>console.log(r.status))"` menampilkan `200`.
2. Ubah blok `(app_proxy)` di `deploy/Caddyfile` server seperti di repo (hanya blok itu dan opsi `log` global; jangan timpa
   berkasnya, ada perubahan lokal). Tulis dengan `cat >` supaya mount tetap terbaca, lalu
   `sudo docker compose exec caddy caddy validate --config /etc/caddy/Caddyfile` dan `caddy reload`.
3. Salin `docker-compose.rolling.yml` dan `deploy/rolling/` ke folder `/home/ubuntu/cak-ed`.
4. Ubah `/usr/local/bin/cak-ed-production-deploy`: sesudah cadangan, ganti langkah migrate dan `up -d` dengan
   `sh deploy/rolling/deploy.sh "$IMAGE"`. Simpan salinan adapter lama.

## Kembali ke versi lama
`sudo sh deploy/rolling/deploy.sh <image sebelumnya>` (dicetak di akhir setiap deploy). Migrasi tidak dibalik.

## Uji
Saat deploy berjalan: `node deploy/rolling/uji-tanpa-jeda.mjs 90 https://app.caked.id/health/live https://app.caked.id/` harus `0 failed`.

## Batas yang tidak tertutup
- Server mati, restart VPS, pembaruan Docker, restart database atau Caddy tetap membuat jeda.
- Migrasi yang menghapus atau mengganti nama kolom harus dipecah dua rilis (dijaga `tests/migration-rolling.test.ts`).
- Sambungan realtime tersambung ulang sendiri dalam beberapa detik lalu memuat ulang data.
- Selama beberapa detik dua versi hidup: butuh kira-kira 200 sampai 300 MB RAM tambahan dan sampai 10 koneksi database tambahan.
