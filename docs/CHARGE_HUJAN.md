# Charge Hujan

Keputusan Cak Ed 16 sampai 29 Nov 2026, diaudit ulang 22 Des 2026 karena "padahal hujan tapi charge hujan tidak aktif".

## Aturan
- Sistem memberi saran. Yang menyalakan charge adalah driver, dan Admin (izin `orders.correct`) bisa mengubahnya dengan alasan.
- Charge bisa diubah sejak Pesanan Diambil sampai order selesai. Sesudahnya lewat Koreksi Order Selesai.
- Satelit mencatat hujan (paling jauh 5 km dari driver, minimal 0,1 mm/jam) sekarang atau di salah satu langkah order ini: driver cukup satu ketukan, tanpa foto.
- Hujan tercatat 5 sampai 15 km dari driver, tidak tercatat, atau data tidak ada: driver menyalakan dengan foto langsung dari kamera. HRD, Admin OPS, dan Owner mendapat WhatsApp `ADMIN_RAIN_ANOMALY`.
- Cek Ongkir hanya menampilkan info cuaca; saklarnya dipilih Admin. Di Order Manual saklar mengikuti satelit sampai Admin mengubahnya, dan menyalakan tanpa catatan hujan wajib beralasan.

## Sumber data
Satelit Himawari-9, produk NOAA Enterprise Rain Rate, bucket publik `noaa-enterprise-rainrate-pds` (tanpa kunci, tanpa biaya). Satu titik mewakili sekitar 2 km, gambar baru tiap 10 menit, terbit sekitar 20 menit setelah dipotret. NOAA minta disebut sebagai sumber.

Ketepatannya diuji dengan 13.886 laporan cuaca Bandara Juanda (1.325 di antaranya hujan):

| Cara | Hujan yang ketemu | Bilang hujan padahal kering | Benar saat bilang hujan |
|---|---|---|---|
| Prakiraan model (cara lama) | 74-75% | 36-40% | sekitar 17% |
| Satelit, paling jauh 5 km | 69% | 10% | 42% |
| Satelit, paling jauh 15 km | 86% | 20% | 31% |

Bila dihitung sepanjang perjalanan, hujan paling jauh 5 km benar 59-63%. Karena itu tidak ada sumber yang menyalakan charge sendiri, dan foto tetap bukti utamanya.

## Bukti yang disimpan
`order_events`: `order.rain_identified` (saat diproses), `order.rain_auto` (satu ketukan), `order.rain_manual` (dengan foto), `order.rain_photo_checked` (penilaian AI yang datang belakangan, sumber `AI`), `order.rain_admin`. Setiap perubahan driver memuat jam foto, titik GPS, akurasi, dan catatan satelit. Admin bisa membaca ulang hujan di setiap langkah order kapan saja karena arsip satelitnya tetap ada.

## Penilaian foto oleh AI
Memakai `GEMINI_API_KEY` dan `GEMINI_MODEL`; fotonya dikirim ke Google. Tanpa kunci atau tanpa jawaban, foto tetap bisa dikirim. Penilaiannya hanya saran untuk driver dan Admin.

## Akses jaringan server
Aplikasi harus bisa menghubungi `noaa-enterprise-rainrate-pds.s3.amazonaws.com` (443). Staging menutup semua alamat luar (`IPAddressDeny=any` di unit `cak-ed-staging`), jadi rentang S3 us-east-1 perlu ditambahkan ke `IPAddressAllow` lewat berkas drop-in. Daftarnya di https://ip-ranges.amazonaws.com/ip-ranges.json (service `S3`, region `us-east-1`). Statusnya tampil di Admin > Monitoring Sistem > Layanan Pihak Ketiga.

Perintah untuk staging (sekali, di VPS yang menjalankan staging; production tidak tersentuh):

```bash
curl -fsS https://ip-ranges.amazonaws.com/ip-ranges.json | python3 -c 'import json,sys; r=[p["ip_prefix"] for p in json.load(sys.stdin)["prefixes"] if p["service"]=="S3" and p["region"]=="us-east-1"]; assert len(r)>5; print("[Service]"); [print("IPAddressAllow="+x) for x in r]' > /tmp/satelit-hujan.conf \
  && sudo mkdir -p /etc/systemd/system/cak-ed-staging.service.d \
  && sudo cp /tmp/satelit-hujan.conf /etc/systemd/system/cak-ed-staging.service.d/satelit-hujan.conf \
  && sudo systemctl daemon-reload && sudo systemctl restart cak-ed-staging && echo SELESAI
```
