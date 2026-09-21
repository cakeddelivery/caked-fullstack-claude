# Checkpoint M0–M11 (per 21 Sep 2026)

Cak Ed V2: portal driver + admin (login OTP WhatsApp), order + invoice + portal pelanggan, saldo driver, klaim transfer, katalog, rating, dashboard, AI order parser.
Status uji: **149 tes otomatis lulus (17 berkas)**, typecheck + lint bersih, alur UI utama diperiksa di browser (driver, Ops, Finance, portal pelanggan).

## Modul

| Modul | Isi | Tes |
|---|---|---|
| M0 Auth & RBAC | OTP WhatsApp, sesi, verifikasi tambahan Owner, peran OWNER/OPS/FINANCE/DRIVER, audit | auth, rbac, step-up |
| M1 Driver | Form daftar publik, verifikasi admin, akun + area, dokumen foto privat | drivers |
| M2 Status & absensi | OFF BID / ON BID / BREAK, absen foto + GPS + geofence | driver-status |
| M3 Master data | Area, tarif wilayah, layanan, biaya tambahan, komisi per layanan, jam operasi, geofence | master |
| M4 Order | Ongkir dihitung server, progres 6 tahap, batal + alasan, invoice, link portal | orders, pricing |
| M5 Portal pelanggan | Invoice publik, klaim gratis ongkir, rating | portal |
| M6 Saldo & keuangan | Ledger saldo, komisi saat selesai, top-up + verifikasi, tutup hari 23:59 WIB, aturan iuran/denda/BPJSTK/reward | finance |
| **M7 Kelola driver** | Driver mengajukan perubahan data (semua perubahan diverifikasi admin), admin suspend/nonaktifkan + BPJSTK | driver-changes |
| **M8 Klaim TF** | Order transfer: driver klaim, Finance bayar + bukti, pembayaran order jadi terverifikasi | claims |
| **M9 Katalog & pengaturan** | Outlet, produk (harga dari server, masuk invoice), rating 3 poin + konfigurasi, program loyalty, daftar pelanggan, logo/nama/rekening transfer di invoice | catalog, insights, admin-ops |
| **M10 Dashboard & tindakan admin** | Dashboard (antrean, hari ini, tren 7 hari, driver teratas), admin batalkan / koreksi order (teks saja, tercatat) | admin-ops |
| **M11 AI Order Parser** | Tempel chat pelanggan → form terisi; adapter Claude, validasi ketat ke master data, log tanpa isi chat | order-parser |

| **Operasional (M14)** | Menu Operasional: Live Tracking (posisi terakhir driver ON BID/BREAK, antrean STAY FIFO per area, driver per tahap order, daftar BREAK) dan Dashboard Operasional (order, driver, merchant, order tanpa progres); izin `operations.read`; posisi dikirim app driver tiap 30 dtk, tanpa riwayat, dihapus saat OFF BID | operations |
| **Koneksi WhatsApp di Pengaturan** | Token Fonnte diatur Owner di UI (diverifikasi ke Fonnte, terenkripsi, berlaku tanpa restart untuk OTP dan outbox), tes koneksi/pesan, tab Sistem (status DB dan media, baca-saja) | messaging-settings |
| **Impor massal master data** | Template + unggah CSV untuk 14 sheet legacy (Rates, Layanan, Biaya, Charge*, Aturan Jam, Geofence, Produk, Outlet, Loyalty, Reward Driver, Iuran/Denda/BPJSTK, Rating), pratinjau baru/ubah/sama/error, semua-atau-tidak, audit `import.applied`. *Charge tidak diimpor | bulk-import |
| **M13 Sesi persisten + PWA** | Login bertahan setelah refresh/tutup aplikasi: cookie refresh httpOnly + rotasi + deteksi pemakaian ulang, masa sesi driver 30 hari / staff 7 hari, token akses 30 menit dibagi antar-tab, halaman terakhir dipertahankan; manifest + ikon + service worker (aset saja), banner offline | session-refresh |
| **M12 WhatsApp (Fonnte)** | Adapter Fonnte untuk OTP; antrean pesan (outbox) dengan retry berjeda, jeda 2–6 dtk antar pesan, kedaluwarsa, isi dihapus setelah terkirim; invoice otomatis ke pelanggan saat order selesai (link sama dengan yang dibagikan driver, token disimpan tersegel); kabar hasil top-up/klaim/ubah data ke driver; menu "Pesan WhatsApp" untuk Ops/Finance (lihat gagal, kirim ulang) | notifications |

## Keputusan Owner untuk M7+

- **Klaim TF:** pelanggan transfer ke rekening Cak Ed; Finance membayar driver. Nilai klaim = ongkir + charge + harga produk (komisi sudah dipotong dari saldo saat order selesai). Membayar klaim menandai pembayaran order terverifikasi.
- **AI parser:** Claude (butuh `ANTHROPIC_API_KEY`; tanpa key fitur tidak tampil).
- **Order admin:** lihat + koreksi terbatas + batalkan; driver tetap satu-satunya pembuat order.
- **Ubah profil:** semua perubahan menunggu verifikasi admin.

## Asumsi yang saya ambil (belum dikonfirmasi)

- **Rating 3 poin** mengikuti aplikasi lama (pelanggan 40 / performa 35 / profesionalitas 25, periode 30 hari). Komponen "dresscode" dan "setoran tepat hari" tidak ada lagi di model baru, jadi *profesionalitas* = 50% kelengkapan absen masuk-pulang + 50% order tidak dibatalkan driver.
- **Produk di order:** hanya dari katalog (harga server), ditambahkan ke tagihan pelanggan, tidak memengaruhi komisi. Tidak ada input harga bebas dari driver.
- **Order tunai** dianggap lunas saat selesai (status pembayaran VERIFIED).
- **Nilai reward default** "Level 1" (10 order / Rp 125.000) masih **nonaktif** sampai Finance mengisi persen.
- Sesi login masih di memori halaman (refresh = login ulang); OTP lokal lewat sink `dev:otp`.

## Cara menjalankan

```
npm run db:migrate:local
npm run db:seed:local
npm run build
npm run start:local
npm run test:local
```

Migrasi baru: `0011`–`0014`. Seed menambah izin: `drivers.changes.*`, `drivers.manage`, `settlements.claim.own`, `catalog.manage`, `orders.cancel.all`, `orders.correct`. Server ini menjalankan penutupan harian otomatis (cek tiap menit); sudah terbukti berjalan sendiri pada pergantian hari saat pengujian lokal.

## Infrastruktur dan pengamanan data

- Git lokal aktif (repo di `D:\CAK ED APPS`); `.env*`, `storage/`, `backups/`, `reference/` tidak ikut commit.
- `npm run backup:local`: dump database + salinan media ke `backups/` (14 terbaru). Restore sudah diuji: jumlah baris identik.
- Produksi: `Dockerfile`, `docker-compose.prod.yml` (app, Postgres, Caddy HTTPS, backup terenkripsi harian), adapter Cloudflare R2, `scripts/create-first-owner.ts`, `scripts/sync-storage-to-r2.ts`. Panduan lengkap: `docs/DEPLOY.md`. Stack sudah dicoba naik utuh di Docker lokal, termasuk backup terenkripsi dan uji restore.

## Belum dikerjakan

- Produksi: akun R2 + VPS + domain (kodenya siap), provider OTP WhatsApp nyata, sesi persisten, logo asli (unggah lewat Pengaturan), rate limit per akun.
- Analitik lanjutan/ekspor laporan, notifikasi WhatsApp otomatis ke pelanggan/driver, peta rute.
- Keputusan Owner tertunda: masa berlaku reward pelanggan (`validity_days` kosong = tidak kedaluwarsa).
