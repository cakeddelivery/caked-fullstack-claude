# Daftar tugas sebelum rilis produksi

Diperbarui 23 Sep 2026. Status: ✅ selesai dan teruji lokal · 🟡 sebagian · ⬜ belum. **Siapa**: A = Anda (akun, keputusan, pihak luar), S = saya (kode dan uji), B = bersama.

Perkiraan kesiapan: **±82/100** (dari ±80). Siap pilot 5–10 driver setelah Tahap 1 dan 2 selesai. Siap massal setelah Tahap 3 dan 4.

**Perubahan besar 23 Sep 2026**: nomor WhatsApp Fonnte kehilangan SIM card, mengunci Owner dari sistem sendiri (dipulihkan lewat sesi darurat manual). Owner memutuskan: **login Owner/Ops/Finance/Driver sekarang wajib lewat kode email** (Resend), bukan lagi OTP WhatsApp — lihat `docs/DEPLOY.md` bagian "Login Email". **Login Google** (opsional, tambahan) juga dibangun sesi ini. Pelanggan tidak berubah (link invoice otomatis ke WhatsApp, tanpa login). **Aktif di produksi dan sudah diuji nyata oleh Owner** (Resend domain `caked.id` terverifikasi, login email berhasil). Sisa: kumpulkan email semua driver/staf lama yang belum punya, sebelum WhatsApp login untuk Admin/Driver benar-benar dimatikan di API (saat ini API WhatsApp login masih menyala sebagai jaring pengaman sampai cakupan email lengkap).

## Yang sudah selesai (jangan dikerjakan ulang)
✅ Login OTP WhatsApp + sesi persisten aman (cookie httpOnly, rotasi, cabut perangkat, penguncian bertahap saat OTP diminta berulang) · ✅ **Login Email OTP wajib untuk Admin/Driver** (Resend, jatuh otomatis ke WhatsApp bila `EMAIL_*` belum diisi) · ✅ **Login Google** opsional (tautkan dari Profil, tidak pernah membuat akun baru) · ✅ PWA (manifest, ikon, banner offline) · ✅ Order, invoice, saldo prabayar, klaim TF, penutupan 23:59 · ✅ Katalog, loyalty, rating, reward · ✅ Admin: dashboard, verifikasi, keuangan, master data, impor massal CSV, pesan WhatsApp, Operasional (Live Tracking + peta) · ✅ Kode WhatsApp Fonnte (outbox, retry, token di Pengaturan) · ✅ Docker produksi, backup terenkripsi, uji restore lokal · ✅ RBAC, audit log, idempotensi, CSP ketat · ✅ 221 tes otomatis, lint dan typecheck bersih · ✅ Prototipe desain admin, driver, pelanggan di DesainPakeAI

## Tahap 0. Akun dan keputusan (paralel, mulai sekarang; jalur terpanjang)
| # | Tugas | Siapa | Status |
|---|---|---|---|
| 0.1 | Domain `caked.id` + VPS Sumopod `43.173.7.121` (Ubuntu 24.04), DNS `app.caked.id` di Cloudflare mengarah ke VPS | A | ✅ |
| 0.2 | Cloudflare R2: bucket `caked-media` dan `caked-backup` (privat), token akses dibuat, Account ID dicatat | A | ✅ |
| 0.3 | Akun Fonnte + nomor khusus 08984220701, token sudah didapat — tinggal scan QR/connect device (boleh menyusul sebelum 1.5) | A | 🟡 hampir selesai |
| 0.4 | Repositori **GitHub privat** `cakeddelivery/caked-fullstack-claude` (privat, `main` sudah diunggah 21 Sep 2026) | A | ✅ |
| 0.5 | Akun monitoring: uptime (UptimeRobot/Better Stack) dan pelacak galat (Sentry) | A | ✅ |
| 0.6 | Keputusan bisnis (21 Sep 2026): reward pelanggan 30 hari · Level 1 driver 5% (≥10 order atau ≥Rp125.000) · iuran Rp4.000 · denda Rp3.000 bila order <6 DAN ongkir <Rp50.000 · BPJSTK Rp1.500/hari ON · saldo minus memblokir ON BID/order · jam dan tarif mengikuti data lama (CSV). Diterapkan saat 1.1/1.3 | A | ✅ |
| 0.7 | Sumber ubin peta: **MapTiler plan gratis** (dipilih 22 Sep 2026; 50.000 request/bulan, awasi kuota di 60 driver — upgrade ke berbayar bila mepet/terblokir) | A | ✅ |
| 0.8 | Kunci Anthropic (hanya bila parser AI dipakai) — **ditunda oleh Owner**, opsional, tidak menghalangi Tahap 1 | A | 🟡 ditunda |

## Tahap 1. Wajib sebelum pilot
| # | Tugas | Siapa | Status |
|---|---|---|---|
| 1.1 | Kirim CSV master data (Rates, Layanan, Biaya, dll.), uji impor, cocokkan pemetaan dengan file asli | B | 🟡 bug ongkir timeout & template layanan kosong sudah diperbaiki 23 Sep 2026 (update massal dibatch, template Layanan/Ongkir kini terisi data saat ini untuk edit massal); data lengkap dari Owner masih menyusul |
| 1.2 | Keputusan (22 Sep 2026): driver dan pelanggan **daftar ulang semua**, data transaksi lama diarsip terpisah | A | ✅ |
| 1.3 | Deploy pertama ke VPS `caked.id`: HTTPS otomatis (Caddy), firewall, SSH key-only, Owner pertama `+628974500707` | B | ✅ |
| 1.4 | Backup off-site nyata ke R2 (`caked-backup`) + **uji restore di server** (users:1, cocok dengan data live) | B | ✅ |
| 1.5 | Uji OTP dan invoice WhatsApp dengan token Fonnte asli (kecepatan, gagal kirim, nomor diblokir) | B | ⬜ ditunda sementara atas keputusan Owner (23 Sep 2026), login Admin/Driver sudah tidak bergantung Fonnte |
| 1.6 | Monitoring dan alert: `/health/ready`, backup gagal, penutupan 23:59 gagal, antrean pesan gagal, disk penuh, galat 5xx | S+A | ✅ aktif di produksi 23 Sep 2026: Sentry (`SENTRY_DSN`), backup ping sukses/gagal ke healthchecks.io teruji hijau, UptimeRobot mengarah ke `/health/ready` |
| 1.7 | Rate limit OTP per nomor dan per IP, penguncian bertahap, pesan jelas | S | ✅ |
| 1.8 | Uji di HP asli: kamera absen, GPS, jaringan lambat, Android murah, iPhone Safari, pasang PWA, **service worker (belum terverifikasi)**, pelacakan lokasi | B | 🟡 diuji Owner 23 Sep 2026 — kamera, GPS, ON BID, mode pesawat, landscape semua **berhasil**; aplikasi ter-install sempat blank karena domain masih diblokir ISP/Kominfo (bukan bug), menunggu verifikasi Komdigi |
| 1.9 | Persetujuan lokasi driver di alur pendaftaran + kebijakan privasi singkat | B | ✅ checkbox persetujuan wajib di form pendaftaran (data pribadi + lokasi GPS saat ON BID/BREAK), tervalidasi server, waktu persetujuan tersimpan (`consent_accepted_at`). Kebijakan privasi hukum lengkap tetap di 3.1 |

## Tahap 2. Kualitas dan keamanan (sebelum pilot dilepas tanpa pengawasan)
| # | Tugas | Siapa | Status |
|---|---|---|---|
| 2.1 | CI/CD GitHub Actions: lint, typecheck, tes, build image; deploy staging otomatis, produksi manual dengan persetujuan | S | ⬜ |
| 2.2 | Lingkungan staging (data hasil impor, tanpa pelanggan asli) | B | ⬜ |
| 2.3 | Tes E2E Playwright untuk alur emas: daftar → verifikasi → absen → ON BID → order → progres → invoice → klaim TF → tutup hari → top-up | S | ⬜ |
| 2.4 | Uji beban k6: ±100 driver aktif, 20 order/menit, penutupan 23:59 dengan ratusan driver, impor 5.000 baris | S | ⬜ |
| 2.5 | Review keamanan OWASP: IDOR, brute force OTP, unggah berkas, rate limit, header, rotasi rahasia (`TOKEN_SECRET` dll.) | S | ⬜ |
| 2.6 | Aksesibilitas dan UX pass pada semua layar (kontras, fokus, teks) di perangkat asli | B | 🟡 |
| 2.7 | Rencana cadangan bila Fonnte dibatasi | B | 🟡 login Admin/Driver sudah lepas WhatsApp (Email/Google). **WhatsApp API resmi (Meta) sudah bisa dipilih di Pengaturan → WhatsApp** sebagai provider notifikasi kedua (uji coba, nomor test) — belum jadi default produksi, dan belum ajukan template pesan resmi ke Meta (wajib sebelum lepas dari jendela 24 jam) |
| 2.8 | Rotasi dan penyimpanan rahasia produksi (password manager, bukan file di PC) | A | ⬜ |

## Tahap 3. Legal, privasi, dan bisnis
| # | Tugas | Siapa | Status |
|---|---|---|---|
| 3.1 | Kebijakan privasi dan Syarat & Ketentuan (UU PDP) ditinjau hukum: KTP, SIM, selfie, lokasi, rekening | A | ⬜ |
| 3.2 | Masa simpan data (foto dokumen, chat, log), penghapusan akun, persetujuan | B | ⬜ |
| 3.3 | Kontrak kemitraan driver dan aturan potongan/denda tertulis | A | ⬜ |
| 3.4 | Perjanjian pemrosesan data dengan vendor (Fonnte, Cloudflare, Anthropic, penyedia peta) | A | ⬜ |
| 3.5 | SOP dukungan: kanal bantuan, jam layanan, penanganan OTP/saldo/klaim, eskalasi | A | ⬜ |
| 3.6 | Materi pelatihan singkat driver dan admin (video atau PDF) | B | ⬜ |
| 3.7 | Runbook insiden: server mati, database rusak (restore), OTP gagal, kebocoran kredensial, penutupan harian gagal | S | ⬜ |
| 3.8 | Rencana kapasitas dan biaya bulanan (VPS, R2, WhatsApp, AI, peta) | B | ⬜ |

## Tahap 4. Rollout bertahap
1. **UAT internal** (Owner, Ops, Finance, 2 driver) di staging: 3–5 hari, daftar bug diperbaiki.
2. **Pilot 5–10 driver** di produksi, aplikasi lama tetap jalan paralel, pantau harian: order, galat, waktu OTP, backup, penutupan 23:59 (1–2 minggu).
3. **Gelombang 2** (±30–50% driver), evaluasi 1 minggu.
4. **Semua driver**; aplikasi lama read-only, dimatikan setelah masa aman.
5. **Rilis publik**: buka pendaftaran driver dan link invoice pelanggan.

Kriteria lolos tiap gelombang: tidak ada insiden data/saldo, galat < 1%, OTP terkirim < 30 dtk pada > 98%, backup harian OK, tidak ada keluhan blokir yang belum tertangani.

## Fitur pelengkap (bertahap, tidak menghalangi pilot)
⬜ Laporan dan ekspor Excel/PDF (omset, komisi, saldo, klaim) · ⬜ Penampil audit log untuk Owner · ⬜ Notifikasi tambahan (SIM/STNK kedaluwarsa, saldo rendah, ringkasan antrean admin) · ⬜ Invoice JPG mengikuti desain baru · ⬜ Aplikasi Android untuk pelacakan lokasi terus-menerus · ⬜ Ubin peta produksi · ⬜ Antrean aksi driver saat offline · ⬜ Dispatch/penugasan oleh admin (bila dibutuhkan) · ⬜ Sengketa dan refund · ⬜ QRIS/gateway · ⬜ Aplikasi Merchant dan Customer

## Risiko yang perlu Anda sadari
- **Fonnte tidak resmi**: nomor bisa dibatasi WhatsApp (sudah terjadi sekali, 23 Sep 2026). Login Admin/Driver sudah tidak lagi bergantung Fonnte (Email/Google), tapi notifikasi (invoice pelanggan, top-up, klaim TF, perubahan profil) masih lewat Fonnte — siapkan cadangan (2.7).
- **Pelacakan lokasi lewat web** tidak jalan saat layar mati atau aplikasi ditutup.
- **Satu server, satu database**: tanpa cadangan yang teruji dan alert, kerusakan disk berarti kehilangan data.
