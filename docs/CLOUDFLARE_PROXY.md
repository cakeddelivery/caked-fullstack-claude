# Menyalakan proxy Cloudflare (awan oranye) dengan aman

Dibuat 8 Nov 2026. Tujuan: IP server tidak terlihat publik, ada perlindungan serangan (DDoS), dan Cloudflare menyaring lalu lintas buruk sebelum sampai ke VPS. **Jangan klik awan oranye sebelum langkah 1 sampai 3 selesai.**

## Kenapa tidak boleh langsung
Dengan proxy, semua pengunjung tiba di Caddy lewat alamat IP Cloudflare. Tanpa penyesuaian, pembatas percobaan login per IP menganggap ribuan orang sebagai segelintir alamat, jadi driver bisa terkunci bersamaan. `deploy/Caddyfile` sekarang membaca IP asli dari header `CF-Connecting-IP`, **hanya** kalau koneksi memang datang dari rentang IP Cloudflare. Selama DNS masih abu-abu (DNS only), perubahan ini tidak mengubah perilaku apa pun.

## Urutan aman
1. **Perbarui `Caddyfile` di VPS** (berkas VPS tidak ikut deploy aplikasi): ganti `/home/ubuntu/cak-ed/deploy/Caddyfile` dengan versi terbaru dari repo, simpan salinan lama dulu (`cp deploy/Caddyfile deploy/Caddyfile.bak-AAAAMMDD`).
2. **Uji sintaks sebelum dipakai:**
   `docker compose --env-file .env.production -f docker-compose.prod.yml run --rm --no-deps --entrypoint caddy caddy validate --config /etc/caddy/Caddyfile`
   Harus berakhir dengan `Valid configuration`. Kalau ada galat, **jangan lanjut**; pulihkan salinan lama dan kirim galatnya.
3. **Muat ulang Caddy tanpa mati:**
   `docker compose --env-file .env.production -f docker-compose.prod.yml exec caddy caddy reload --config /etc/caddy/Caddyfile`
   Cek `https://app.caked.id` masih terbuka dan login normal.
4. **Cek rentang IP Cloudflare** di https://www.cloudflare.com/ips (IPv4 dan IPv6) dan cocokkan dengan daftar di Caddyfile. Kalau ada yang berbeda, perbarui daftar itu dulu.
5. **Ganti mode SSL/TLS** di Cloudflare ke **Full (strict)** (SSL/TLS, lalu Overview). Caddy sudah punya sertifikat Let's Encrypt yang sah, jadi strict aman.
6. **Nyalakan proxy bertahap**, mulai dari yang risikonya paling kecil, tunggu 10 menit dan tes tiap langkah:
   - `staging.caked.id` dan `staging-*`
   - `www.caked.id` (situs profil)
   - `app.caked.id`
   - `admin.caked.id`, `merchant.caked.id`, `driver.caked.id` (terakhir)
   Setelah tiap langkah: buka situsnya, login, dan cek `https://app.caked.id/health/ready`. Kalau bermasalah, klik awan kembali ke abu-abu; efeknya cepat karena TTL otomatis.
7. **Kunci firewall VPS** setelah semua domain lancar: izinkan port 80 dan 443 hanya dari rentang IP Cloudflare (ufw), SSH tetap dibatasi. Dengan begitu IP server tidak bisa diserang langsung. Lakukan ini paling akhir dan siapkan akses konsol VPS dari panel penyedia untuk berjaga-jaga.

## Yang perlu diperhatikan
- Cloudflare gratis membatasi unggahan 100 MB; batas aplikasi jauh di bawahnya (8 MB), jadi aman.
- Pantauan UptimeRobot dan healthchecks tidak terpengaruh.
- Setelah proxy aktif, pembatas login memakai IP pengunjung asli. Cek sekali dengan login salah beberapa kali dari satu HP, lalu dari HP lain: HP lain **tidak boleh** ikut terkunci.
- Domain sempat diblokir ISP/Komdigi; proxy Cloudflare kadang membantu, tapi tidak dijamin.
