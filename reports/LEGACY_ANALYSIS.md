# Analisis aplikasi lama Cak Ed (Apps Script + Supabase)

Tanggal: 20 September 2026 · Sumber: folder `reference/` (± 2 MB kode, tanpa `node_modules`)

Dokumen ini adalah bahan persetujuan sebelum modul berikutnya dibangun. Skema database
aplikasi lama **tidak ditiru**; yang diambil hanya tampilan, alur, dan aturan bisnisnya.
Skema tetap mengikuti `DATABASE.md` proyek ini.

## 0. Seberapa dalam saya membaca

| Bagian | Status |
| --- | --- |
| Aplikasi driver (`DriverApp.html`), menu admin (`Index.html`) | Dibaca detail |
| Hitung tarif ongkir dan biaya tambahan (`Transaksi.js`) | Dibaca detail |
| Simpan order, komisi, loyalty pelanggan (`saveTransaction`) | Dibaca detail |
| Progress dan pembatalan order, klaim TF, top-up saldo, absensi (`Kode.js`) | Dibaca detail |
| Setoran harian: hitung, kirim, setujui, tolak, job 23.59 (`Kode.js`, `Main.js`) | Dibaca detail |
| Aturan ON/OFF BID, rating komposit (`JS_6_DriverManagement.html`) | Dibaca detail |
| Portal pelanggan (`Main.js`), token desain (`Style.html`) | Dibaca sebagian |
| Registrasi mitra publik, persetujuan perubahan profil, CRUD master data, dashboard, AI Order Parser, migrasi data | **Baru dipetakan dari nama fungsi dan menu, belum dibaca isinya** |

Tidak ada kunci rahasia tertanam di source (dicek dengan pola pencarian; nilai tidak ditampilkan).

## 1. Peta aplikasi

Satu kode dijalankan sebagai **empat deployment berdasarkan peran**: Admin, Driver, Customer,
Registration. UI berbasis Bootstrap 5.3.2 + Font Awesome 6.4.2, font `Segoe UI`, mobile-first
(kartu di tengah maksimal ±440 px, bottom navigation untuk driver, mode gelap tersedia).

### Token desain (dari `Style.html`)

| Token | Terang | Gelap |
| --- | --- | --- |
| Primary | `#51159B` (dark `#3E0F78`, light `#7435B8`) | `#AF69EE` |
| Primary soft | `#F1E8FA` | `rgba(175,105,238,.22)` |
| Aksen / status sukses, warning, info | `#FF7A00` (soft `#FFF3E6`) | sama |
| Danger | `#D64545` (soft `#FCECEC`) | – |
| Latar / permukaan | `#F6F6F6` / `#FFFFFF` | `#121212` / `#1E1E1E` |
| Teks | `#242424` / `#666666` / `#999999` | `#F5F5F5` / `#CCCCCC` |
| Border | `#E3E3E3` | `#333333` |
| Tinggi bottom nav | 65 px | – |

Catatan: `DESIGN_SYSTEM.md` proyek ini memakai palet berbeda dari aplikasi lama. Karena Anda meminta
tampilan sama persis, tampilan driver dan admin akan memakai token aplikasi lama. Mohon konfirmasi
(lihat bagian 8).

### Menu driver (bottom navigation)

**Beranda · Riwayat · [ + Order Baru ] · Setoran · Profil**

- **Login**: logo, "PORTAL MITRA DRIVER", ingat username, "Lupa Password" via WhatsApp,
  tombol "Daftar Mitra Driver".
- **Beranda**: banner sistem setoran harian; kartu identitas (nama, ID `DRE-…`, divisi, motor,
  jumlah order selesai, rating); **saklar ON/OFF BID**; status lokasi (jangkauan titik nol/geofence);
  kartu Absensi Hari Ini (jam masuk/pulang); Progress Reward Driver (order hari ini, omset hari ini,
  setoran 15%, persentase progres level, tombol "Level"); Aksi Cepat (Riwayat, Setoran, Absensi, Bantuan);
  Klaim Pembayaran Transfer (Non-Tunai); Analitik Jam Sibuk dan Distribusi Layanan (filter Hari ini/7/30/Semua);
  Grafik Performa dan Pendapatan 7 hari.
- **Riwayat**: daftar order milik driver + tombol Order Baru.
- **Setoran**: setoran hari ini, info QRIS, tabel riwayat (ID, tanggal ON BID, tanggal bayar, order, omset,
  total tagihan, status, aksi).
- **Profil**: mode lihat, mode edit (ubah password, data kendaraan, unggah dokumen), tombol Keluar.
- **Modal**: Rincian Tagihan Setoran Harian (OFF BID), Target Level Reward, pilihan **OFF BID atau Break**,
  Absensi (kamera selfie langsung + GPS otomatis + status geofence + deteksi dresscode), Tip QRIS driver.

### Menu admin

- **Dashboard**, **Transaksi**
- **Master Data**: Ongkir, Produk, Outlet/Toko, Layanan, Divisi, Biaya Tambahan, Charge Fee, Reward Driver,
  Loyalty Pelanggan, Geofencing dan System, Aturan Charge dan Jam Operasional
- **Data Keuangan**: Setoran Driver, Klaim TF, Reward Driver, Loyalty Pelanggan, History Mutasi,
  Iuran Operasional, Denda Target, BPJSTK Driver
- **Driver**: Data Driver, Verifikasi Perubahan, Rating Driver, Riwayat Absensi
- **Pelanggan**
- **Pengaturan**: Logo dan Invoice, Keamanan Admin (PIN), AI Order Parser, Tahapan Progress Order

Admin lama masuk lewat allowlist email Google + PIN. Di aplikasi kita ini digantikan OTP WhatsApp + RBAC.

### Portal pelanggan

Diakses lewat link invoice (ID transaksi + ID pelanggan + nomor WA) atau link portal (pelanggan + WA), lalu
ditukar token acak berumur 1 jam. Dua cakupan: **invoice** (satu transaksi) dan **customer** (riwayat 90 hari).
Menampilkan rincian transaksi, item produk, riwayat progress; pelanggan dapat klaim reward gratis ongkir,
ubah profil, dan memberi rating. Field sensitif (password, bank, bukti transfer, komisi) tidak dikirim.

## 2. Aturan bisnis yang ditemukan

### 2.1 Tarif ongkir (`calculateServerTransactionTotals_`)

Semua dihitung di server, tidak dipercaya dari browser.

- Tarif per **region** dan **tipe** (`LAMKOT` / `NO LAMKOT`). Region dicari dengan normalisasi teks
  (tanpa aksen, huruf kecil), cocok persis dulu, lalu cocok sebagian; bila kosong, ditebak dari alamat tujuan
  (skor ≥ 0,9 dan tidak ambigu).
- Dasar tarif `base`: normal = tarif region tujuan. Untuk **NO LAMKOT** (atau asal dan tujuan sama-sama NO LAMKOT):
  `SEARAH` = `min(asal,tujuan)×0,5 + max(asal,tujuan)`; `SEJALAN` = `max(asal,tujuan)` + 4.000
  (tidak untuk layanan Car/Bike/Motor); `BEDA ARAH` = `asal + tujuan`. Satu sisi NO LAMKOT saja = tarif sisi itu.
- `Ongkir = ceil1000( max(Layanan.Minimal, base × Layanan.Ratio) )`. Layanan harus aktif.
- Region asal wajib bila tipe NO LAMKOT; region tujuan tanpa tarif ditolak.

### 2.2 Biaya tambahan (charge)

Nilai bawaan bila konfigurasi tidak ada; semuanya bisa diatur admin (Biaya Tambahan, Aturan Charge).

| Charge | Rumus | Bawaan |
| --- | --- | --- |
| Order | `max(min, ceil1000(ongkir × rasio))` bila jumlah order > 0 | 30 %, min 4.000 |
| Tambah tempat | jumlah × nominal | 4.000 |
| Waktu tunggu | `floor(menit/30) − 1` blok × nominal | 5.000 |
| Malam | bila "YA" dan ongkir ≥ minimum malam | 20 %, ambang 20.000 |
| Hujan | bila "YA" | 30 %, min 3.000 |
| Luar operasional | bila "YA" | 30 %, min 5.000 |
| PP (pulang-pergi) | bila "YA" | 50 %, min 4.000 |

Batas: jumlah order ≤ 10.000, tambah tempat ≤ 1.000. Jam buka 07:00, tutup 22:00 (bisa diatur).
`Total bayar = ongkir + charge + subtotal produk − gratis ongkir`.

### 2.3 Simpan order

Idempotensi lewat `requestId` (hasil 1 jam), kunci global agar tidak balapan, validasi driver berstatus aktif.
Metode bayar `TUNAI` atau `TRANSFER` (transfer wajib bukti; status klaim awal "Belum Diklaim").
Status awal `Proses`; tahap awal tercatat di riwayat progress. Pelanggan dicari lewat nomor WA dan dibuat
otomatis bila belum ada (`CST-MMYY-00001`). Bila penulisan gagal di tengah jalan, baris parsial dibersihkan
(di aplikasi kita ini digantikan satu transaksi database).

Format ID: `ORD/TRX` per layanan, `ABS`, `SET`, `KTF`, `CLM`, `LOG` + tanggal DDMMYY + urut harian; driver
`DRE-MMYY-nnnn` per divisi.

### 2.4 Komisi dan saldo driver

Komisi per order = `round(ongkir × Layanan.Komisi%)` (bawaan 15 %). Saat order disimpan, komisi
**mengurangi Saldo_Driver** (bawaan awal 50.000) dan **menambah Total_Tagihan_Harian**, dengan catatan mutasi.

### 2.5 Loyalty / gratis ongkir pelanggan

- Hitung transaksi pelanggan dalam **90 hari**. Bila ≥ 10 transaksi, reward = 10 % dari total ongkir 90 hari
  (dibulatkan ke atas ribuan), disimpan sebagai voucher pelanggan.
- Voucher dipakai pada order berikutnya: `gratis = min(diminta, voucher tersedia, ongkir + charge)`; klaim yang
  belum dipakai ditandai "Digunakan pada …".
- Pelanggan bisa klaim voucher dari portal (`claimCustomerReward`): tercatat di `Loyalty_Claims` dengan status
  "Siap Digunakan (Konfirmasi WA)".

### 2.6 Progress dan pembatalan order

- Tahapan **dapat diatur admin** (Tahapan Progress Order). Bawaan: Driver Menerima Pesanan → Menuju Alamat
  Pickup → Menuju Alamat Pelanggan → Pesanan Selesai. Setiap langkah wajib berurutan, dicatat dengan waktu,
  catatan, dan foto bukti opsional. Tahap terakhir mengubah status ke `SELESAI`, lainnya `PROSES`.
- Batal: hanya oleh `Customer` atau `Driver`, alasan wajib, tidak bisa membatalkan pesanan `SELESAI`; status `BATAL`
  dikeluarkan dari hitungan omset.

### 2.7 Klaim transfer (non-tunai)

Order bertipe TRANSFER: driver mengajukan klaim dengan nama bank dan nomor rekening → status "Diajukan Driver"
→ admin finance mencairkan dengan bukti bayar → "Selesai Ditransfer". Tidak bisa diajukan dua kali.

### 2.8 ON/OFF BID dan absensi

Status driver: `Aktif` (ON BID), `Break`, `Nonaktif` (OFF BID). Ini status kehadiran operasional, terpisah dari
status akun.

ON BID hanya bila: akun Aktif; **tidak ada** setoran "Belum Bayar" / "Menunggu Verifikasi"; belum ada setoran hari
ini (**ON BID hanya 1× per hari**); tidak ada setoran hari sebelumnya yang belum Lunas; dan sudah **absen masuk**
(kalau belum, modal absensi terbuka dulu lalu ON BID otomatis).

Absensi: selfie kamera langsung + catatan lokasi GPS + status geofence + dresscode (`SESUAI`,
`TIDAK_SESUAI`, `TIDAK_TERDETEKSI`). Absen "Masuk" menjadikan ON BID, "Pulang" menjadikan OFF BID.

OFF BID (mematikan saklar) menampilkan pilihan: **OFF BID dan tutup setoran** (buka rincian tagihan, unggah bukti
QRIS) atau **Break** (status Break, tanpa tagihan) atau batal.

### 2.9 Setoran harian

**Rumus** (`calculateDriverSettlementServer_`), untuk satu driver pada satu tanggal:

```
Order      = jumlah transaksi driver hari itu, bukan BATAL
Omset      = jumlah Sub_Total_Ongkir (tanpa charge dan produk)
ON hari itu = ada transaksi ATAU absen "Masuk"
Setoran15  = round(Omset × 15%)
Iuran      = Nominal_Iuran           jika ON dan konfigurasi aktif
Denda      = Nominal_Denda           jika ON, aktif, dan (Order < Min_Order DAN Omset < Min_Ongkir)
             bawaan 6 order dan 60.000
BPJSTK     = Nominal_Harian          jika ON, driver BPJSTK aktif, konfigurasi aktif
Reward     = max untuk semua level aktif yang tercapai (Order ≥ Min_Transaksi ATAU Omset ≥ Min_Total_Ongkir)
             dari round(Omset × Persen_Reward)
Tagihan    = max(0, Setoran15 + Iuran + Denda + BPJSTK − Reward)
```

**Status**: `Belum Bayar` → `Menunggu Verifikasi` → `Lunas` atau `Ditolak` (driver boleh kirim ulang).

**Alur**:
1. Pukul **23.59 WIB** job harian (idempotent) membuat setoran "Belum Bayar" untuk setiap driver yang ON hari itu,
   dan menutup semua status Aktif/Break menjadi Nonaktif (auto OFF BID).
2. Driver yang menekan OFF BID melihat rincian, membayar via **QRIS**, mengunggah bukti (wajib bila tagihan > 0),
   lalu kirim. Setoran memakai angka **dihitung ulang di server**, bukan angka dari browser. Status menjadi
   "Menunggu Verifikasi" dan BID menjadi Nonaktif.
3. Admin finance **menyetujui** (status Lunas, angka setoran tidak berubah walau ada order susulan, mutasi dicatat
   per komponen, tagihan harian driver direset) atau **menolak** dengan catatan.
4. Pengiriman ganda hari yang sama ditolak; kunci idempotensi `requestId` dipakai untuk mencegah kirim dobel.

### 2.10 Level reward driver

Tabel level (nama, minimum order, minimum total ongkir, persen reward). Reward dipotong dari tagihan setoran, bukan
dibayar tunai. Beranda menunjukkan progres menuju level berikutnya.

### 2.11 Rating komposit driver

`Skor = (Bpel×Pelanggan + Bper×Performa + Bpro×Profesionalitas) / total bobot`, dibatasi 0–5, bobot bawaan 40/35/25.
- **Pelanggan** = rata-rata bintang periode (netral 3,0 bila kosong).
- **Performa** = 0,40×skor hari ON BID (target 20 hari) + 0,35×skor order selesai (target bawaan 150) + 0,25×rasio hari
  dengan reward.
- **Profesionalitas** = 0,5×skor dresscode + 0,5×rasio setoran dibayar di hari yang sama.

### 2.12 Top-up saldo

Driver mengajukan top-up (bukti QRIS) → admin setujui: dibayarkan ke **tagihan lebih dulu**, kelebihannya masuk
saldo; semua tercatat di mutasi saldo.

### 2.13 Lainnya (dipetakan, belum dibaca detail)

Registrasi mitra publik (cek NIK, pengajuan, persetujuan admin), pengajuan perubahan profil/dokumen yang perlu
persetujuan, foto dokumen tersimpan privat, Outlet/Toko + geokode alamat, Produk dan item transaksi, AI Order Parser
(Gemini/OpenAI membaca teks pesanan dan memilih layanan, outlet, region), Geofencing (titik pusat + radius),
Logo dan Invoice, tip QRIS driver.

## 3. Yang harus diubah dari modul yang sudah saya bangun

| Sekarang | Seharusnya menurut aplikasi lama |
| --- | --- |
| `OFF_BID` adalah status akhir order | OFF BID adalah status **driver**; order berakhir di selesai/batal |
| Setoran per order | Setoran per **driver per hari** |
| Order: alamat, ongkir, biaya layanan diisi bebas | Ongkir dihitung server dari region + tipe + rute + layanan, ditambah charge |
| 5 status order tetap | Tahapan progress dapat diatur admin, dengan riwayat waktu, catatan, foto |
| Gratis ongkir: 1 kali per nomor WA | Loyalty: ≥ 10 order dalam 90 hari → reward 10 % ongkir, dipakai di order berikutnya |
| Admin finance memasukkan referensi bukti | Driver membayar via QRIS + unggah bukti; finance setuju atau tolak |
| Tidak ada absensi, geofence, rating | Ada, dan menjadi syarat ON BID |

## 4. Temuan pada aplikasi lama yang jangan disalin mentah-mentah

1. **Dua mekanisme komisi berjalan bersamaan.** Komisi per order memotong saldo, sementara setoran harian memakai
   15 % tetap dari omset. Saat setoran disetujui, catatan mutasinya tidak mengubah saldo (0 → 0). Belum jelas mana
   yang benar-benar dipakai untuk menagih. Perlu keputusan.
2. **Persen setoran 15 % ditulis tetap di kode**, padahal komisi per order memakai `Layanan.Komisi`. Kalau layanan
   punya komisi berbeda, angkanya tidak sinkron.
3. **Omset setoran hanya ongkir**, tidak termasuk charge dan produk. Perlu dipastikan itu memang disengaja.
4. **Voucher gratis ongkir tampak tidak bisa dipakai setelah diklaim**: `claimCustomerReward` mengosongkan saldo
   voucher pelanggan, sedangkan `saveTransaction` membatasi pemakaian dengan saldo yang sama. Saya baca dua fungsi
   itu saja, jadi ini perlu dikonfirmasi lewat uji di aplikasi lama.
5. **Reset tagihan harian saat setoran disetujui menolkan seluruh `Total_Tagihan_Harian` driver**, bukan hanya
   bagian setoran itu.
6. Denda memakai `AND` (order < minimum **dan** omset < minimum), artinya driver lolos denda bila salah satu
   target tercapai. Sepertinya disengaja, tapi perlu dikonfirmasi.
7. Validasi dan hak akses banyak berada di browser (mis. cek ON BID); di aplikasi kita semuanya wajib di server.

## 5. Pemetaan ke desain database proyek ini (`DATABASE.md`)

`DATABASE.md` sudah punya entitas yang cocok, jadi tidak perlu meniru skema lama:

| Kebutuhan | Entitas yang sudah dirancang |
| --- | --- |
| Setoran harian, komponen tagihan | `driver_settlements` + `driver_settlement_items` (snapshot aturan komisi) |
| Bukti QRIS driver | `driver_deposits` + `driver_deposit_proofs` |
| Aturan komisi per layanan/periode | `driver_commission_snapshots` |
| Persetujuan finance | `settlement_approvals` |
| Riwayat progress + GPS | `driver_progress_snapshots` |

Status setoran di `DATABASE.md`: `DRAFT → PENDING_REVIEW → APPROVED → PROCESSING → COMPLETED / FAILED / VOIDED`.
Usulan pemetaan dari status lama: **Belum Bayar = `DRAFT`**, **Menunggu Verifikasi = `PENDING_REVIEW`**,
**Lunas = `COMPLETED`** (melalui `APPROVED`), **Ditolak = `FAILED`** dan dapat dikirim ulang (kembali ke `DRAFT`).

## 6. Rencana modul bertahap

Tanda ★ = termasuk MVP Anda.

| # | Modul | Isi |
| --- | --- | --- |
| M0 ★ | **Fondasi UI** | Token desain lama, kerangka mobile driver (bottom nav) dan kerangka admin (sidebar), komponen bersama |
| M1 ★ | **Auth dan akun driver** | Login OTP dengan tampilan lama; pendaftaran mitra driver (menunggu persetujuan admin); profil driver dan ubah data |
| M2 ★ | **Status driver dan absensi** | Saklar ON BID/Break/OFF BID, absensi selfie + GPS + geofence, syarat ON BID |
| M3 ★ | **Master data tarif** | Ongkir per region, layanan, biaya tambahan, aturan charge dan jam operasional |
| M4 ★ | **Order driver** | Hitung ongkir di server, form Order Baru, tahapan progress dapat diatur, riwayat, pembatalan |
| M5 ★ | **Invoice dan portal pelanggan** | Link invoice, tampilan invoice, riwayat progress, loyalty gratis ongkir, rating |
| M6 ★ | **Setoran harian** | Hitung per hari, job 23.59, modal OFF BID + QRIS + bukti, verifikasi setuju/tolak oleh admin |
| M7 | **Keuangan admin** | Iuran, denda, BPJSTK, level reward, klaim TF, mutasi saldo, top-up saldo |
| M8 | **Admin operasional** | Dashboard, transaksi, data driver, verifikasi perubahan, rating, riwayat absensi, pelanggan |
| M9 | **Lanjutan** | Outlet/toko dan produk, AI Order Parser, geofencing dan sistem, logo/invoice, analitik |

Setiap modul berakhir dengan tes otomatis dan uji manual di browser, seperti modul sebelumnya.

## 7. Batasan yang jujur

- Saya tidak bisa menjalankan aplikasi lama (perlu login), jadi perilaku hanya dibaca dari kode. Butir 4 di bagian 4
  adalah salah satu yang sebaiknya Anda uji langsung.
- Tampilan "persis sama" mengandalkan HTML/CSS di `reference/`, yang bisa saya salin. Font, ikon, dan warna sama;
  perbedaan yang mungkin tersisa hanya pada perilaku yang bergantung pada Google Apps Script.
- Foto dokumen driver dan bukti transfer memerlukan penyimpanan file privat. Cloudflare R2 disebut di dokumen
  proyek tetapi belum disiapkan; untuk uji lokal saya akan memakai penyimpanan disk.

## 8. Keputusan yang saya butuhkan sebelum M0

1. **Palet warna:** ikuti aplikasi lama (ungu `#51159B` + aksen oranye) untuk driver dan admin, atau tetap `DESIGN_SYSTEM.md`?
2. **Komisi:** yang menagih driver itu **setoran 15 % harian saja**, atau juga **potongan saldo per order**? (Temuan 1.)
3. **Persen setoran:** tetap 15 % untuk semua layanan, atau mengikuti komisi per layanan? (Temuan 2.)
4. **Omset setoran:** ongkir saja, atau ongkir + charge? (Temuan 3.)
5. **Pendaftaran driver baru:** masih lewat form publik + persetujuan admin (dengan OTP sebagai login), atau admin yang menambah driver?
6. **Cakupan MVP:** cukup M0–M6, dan M7+ menyusul?
