# Tesseract.js (vendored)

Disajikan dari host sendiri karena CSP tidak mengizinkan CDN. Dipakai hanya oleh popup Pesanan Diambil (driver) untuk membaca total di foto nota; baru diunduh saat driver memotret nota.

- `tesseract.esm.min.js`, `worker.min.js`: `tesseract.js` 7.0.0 (Apache-2.0, https://github.com/naptha/tesseract.js).
- `tesseract-core-simd-lstm.wasm.js`: `tesseract.js-core` 7.0.0 (Apache-2.0). Hanya versi WebAssembly SIMD; HP tanpa SIMD memakai cadangan AI atau mengetik sendiri.
- `ind.traineddata.gz`: `@tesseract.js-data/ind` 1.0.0, folder `4.0.0_best_int` (data bahasa Indonesia).

Untuk memperbarui: `npm pack <paket>@<versi>`, salin berkas di atas, lalu ulangi pengecekan foto nota di browser.
