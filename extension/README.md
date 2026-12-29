# Cak Ed - Panel Order (ekstensi Chrome)

Panel samping untuk admin. Isinya halaman `/panel` di admin.caked.id (kode: `src/web/views/wa-panel.ts`).

Aturan aman (Cak Ed, 29 Des 2026): tanpa content script, tanpa izin atas web.whatsapp.com, tidak pernah mengirim pesan.
`tests/panel-extension.test.ts` menjaga aturan ini.

## Pasang di komputer admin

1. Ekstrak zip ke folder tetap (jangan dihapus setelah dipasang).
2. Chrome > `chrome://extensions` > nyalakan **Mode pengembang** > **Muat yang belum dibuka** > pilih folder ini.
3. Klik ikon puzzle > **Panel Order Cak Ed**.
4. Tekan **Masuk Di Tab**, masuk seperti biasa, lalu **Muat Ulang** di panel.

Perubahan isi panel datang dari server; ekstensi hanya perlu dipasang ulang bila berkas di folder ini berubah.
