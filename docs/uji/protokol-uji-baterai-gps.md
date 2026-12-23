# Uji Baterai: GPS Selalu Aktif vs GPS Hanya Saat ON BID Awal

Dibuat 2026-11-12. Dokumen ini membedakan tegas: **yang terbukti dari kode** dan **yang harus diukur di HP asli**. Belum ada satu pun angka baterai di dokumen ini, karena belum ada pengukuran.

## 1. Yang terbukti dari kode (src/web/ui/location-reporter.ts, commit 2d5a018)

Aplikasi driver saat ini **tidak** memakai salah satu dari dua opsi yang dibandingkan. Perilakunya:

- Selama status ON BID atau BREAK, panggilan `navigator.geolocation.getCurrentPosition` dijalankan tiap **30 detik**.
- Opsi: `enableHighAccuracy: true`, `timeout: 10 detik`, `maximumAge: 15 detik` (hasil cache ≤15 dtk boleh dipakai ulang).
- Berjalan **hanya saat aplikasi terbuka dan terlihat di depan** (`document.visibilityState === 'visible'`). Layar mati atau pindah aplikasi = tidak ada pelaporan. Saat kembali ke aplikasi, lapor lagi bila sudah >15 dtk sejak pelaporan terakhir.
- Dihentikan saat OFF BID atau izin lokasi ditolak.
- Absen (`attendance-dialog.ts`) mengambil satu posisi, high accuracy, timeout 12 detik.
- Layar Live Tracking admin hanya menampilkan posisi terakhir, tanpa riwayat.

Akibat penting:

1. **GPS "selalu aktif" di PWA/web tidak bisa berarti pelacakan saat layar mati.** Browser menjeda halaman di latar belakang. Pelacakan sungguhan di latar belakang butuh aplikasi Android native (foreground service), itu pekerjaan besar tersendiri. Jadi "wajib selalu aktif" di aplikasi yang sekarang berarti: aplikasi harus terbuka, layar menyala, izin lokasi diberikan.
2. Karena layar harus menyala, **konsumsi layar akan menutupi konsumsi GPS**. Itu sebabnya pengukuran harus menjaga layar identik di semua mode dan membandingkan selisihnya.
3. Perbandingan dua opsi Cak Ed paling mudah dibuat di kode yang sama, cukup beda perilaku `location-reporter`. Mode uji di bawah dipakai untuk itu.

## 2. Data acuan yang bisa dipertanggungjawabkan

- Dokumentasi resmi Android ([Optimize location for battery](https://developer.android.com/develop/sensors-and-location/location/battery)): High Accuracy "dapat menguras baterai signifikan" dan tidak disarankan untuk pelacakan berkelanjutan; Balanced (Wi-Fi + sel) jauh lebih hemat. Dokumen itu **tidak memberi angka mA atau persen**.
- Panduan resmi [Battery Historian](https://developer.android.com/topic/performance/power/battery-historian): menahan GPS lock terus-menerus adalah penyebab umum boros baterai, dan bisa dilihat di baris GPS pada grafik `batterystats`.
- Dari pencarian saya tidak menemukan studi terkontrol yang memberi angka mA untuk High Accuracy vs Balanced. Angka seperti "boros 20% vs 7-8% per 30 menit" ada di blog, tanpa metode, jadi **tidak saya pakai**.

Kesimpulan jujur: arahnya (GPS lebih sering dan lebih akurat = lebih boros) sudah pasti, besarnya per HP **hanya bisa diketahui dengan mengukur**.

## 3. Desain uji (butuh HP asli)

### Mode (variabel utama)

| Mode | Perilaku lokasi | Keterangan |
|---|---|---|
| A | Tidak ada lokasi sama sekali | Garis dasar: layar dan jaringan saja |
| B | Satu posisi saat ON BID lalu berhenti | Opsi "GPS hanya saat ON BID awal" |
| C | `getCurrentPosition` tiap 30 dtk, high accuracy | Perilaku aplikasi **sekarang** |
| D | `watchPosition` kontinu, high accuracy | Opsi "selalu aktif" paling ekstrem |
| (opsional) E | tiap 60 dtk dan 120 dtk, akurasi normal | Calon jalan tengah bila C dan D terlalu boros |

Mode B-E butuh build uji kecil (satu flag di `location-reporter`). Saya bisa menyiapkannya di PR terpisah bila Cak Ed setuju; tidak mengubah produksi.

### Variabel spesifikasi HP (pilih minimal 3 HP, jangan dikarang)

Catat per HP: merek/tipe, **RAM** (2 GB / 4 GB / 6-8 GB), kapasitas baterai (mAh) dan kesehatan baterai, versi Android, chipset, umur HP. Usul minimal: 1 HP RAM 2 GB entry (yang paling banyak dipakai driver), 1 HP menengah, 1 HP bagus. Tambahan bila ada: browser Chrome biasa vs PWA terpasang.

### Kondisi tetap (agar adil)

- Baterai mulai 100% atau tepat sama (mis. 80%), tanpa charger, suhu ruang sama.
- Kecerahan layar tetap (mis. 40%), layar menyala terus, tidak ada aplikasi lain, data seluler ON, sinyal sama.
- Lokasi: di luar ruangan atau dekat jendela (GPS di dalam ruangan mengubah hasil). Posisi diam vs naik motor adalah variabel terpisah; mulai dari diam dulu, lalu ulangi satu HP sambil berkendara.
- **60 menit per sesi, 3 ulangan per mode per HP**, urutan mode diacak. Ambil median, laporkan sebaran.

### Cara ukur

**Cara 1 (lebih akurat, butuh laptop + USB debugging):** pakai `docs/uji/ukur-baterai.sh`. Skrip mereset `batterystats`, mencatat level/suhu tiap menit, lalu menyimpan `dumpsys batterystats`, spesifikasi HP, dan ringkasan. Hasilnya bisa dibuka di [Battery Historian](https://developer.android.com/topic/performance/power/battery-historian). Gunakan adb lewat Wi-Fi (`adb tcpip 5555` lalu `adb connect IP:5555`) supaya kabel USB tidak mengisi baterai selama uji.

**Cara 2 (tanpa laptop, bisa dilakukan driver):** catat persen baterai dan jam di awal dan akhir sesi 60 menit, dengan kondisi tetap di atas. Kekurangan: resolusi hanya 1%, jadi perlu ulangan lebih banyak.

### Lembar catat (CSV)

`hp,ram_gb,kapasitas_mah,android,mode,ulangan,menit,persen_awal,persen_akhir,suhu_akhir_c,keterangan`

### Cara membaca hasil

- Selisih utama: `(persen turun mode C atau D) − (persen turun mode A)` = biaya GPS bersih, dibagi per jam.
- Terjemahkan ke hari kerja: biaya per jam × jam ON BID per hari. Bandingkan dengan masa pakai baterai HP 2 GB yang sudah menua.
- Hitung juga data seluler yang terpakai (laporan lokasi tiap 30 dtk), terlihat di Pengaturan > Penggunaan Data.

## 4. Yang belum bisa dilakukan dari sini

Lingkungan saya tidak punya HP fisik dan tidak bisa membuka domain live, jadi **tidak ada hasil uji baterai**. Emulator juga tidak mewakili konsumsi daya GPS nyata. Pengukuran harus di HP asli oleh Cak Ed atau beberapa driver.

## 5. Cara mengganti mode di HP uji

**Perubahan 22 Des 2026:** mode A (tanpa lokasi) dan B (sekali di awal) sudah dihapus dari aplikasi, karena ON BID tanpa GPS dilarang. Untuk pembanding tanpa GPS, ukur saat OFF BID dengan layar menyala. Yang masih bisa dipilih: C dan D.

Buka aplikasi driver sekali dengan alamat berakhiran `?locmode=A` (atau B, C, D). Pilihan tersimpan di HP itu saja. Opsional `&locsec=60` (interval, 10-600 dtk) dan `&lochigh=0` (akurasi normal). `?locmode=reset` mengembalikan ke perilaku biasa (C, 30 dtk, akurasi tinggi). Tanpa parameter, perilaku aplikasi tidak berubah. Untuk memastikan mode benar-benar jalan, ketik `ceLocStats` di konsol: berisi mode dan jumlah posisi terkirim.
