# Cak Ed - Panel Order (ekstensi Chrome)

Panel samping untuk admin. Isinya halaman `/panel` di admin.caked.id (kode: `src/web/views/wa-panel.ts`).

Aturan keras (Cak Ed, 30 Des 2026): tidak ada fitur yang menyalahi aturan WhatsApp / menaikkan risiko akun kena banned.
Tanpa content script, tanpa izin atas web.whatsapp.com, tidak membaca DOM/sesi/cookie WhatsApp, tidak auto-send,
tidak bulk/broadcast, tidak scraping, tidak gateway tidak resmi. Admin menyorot teks di WhatsApp Web resmi lalu
menyeret/menyalinnya ke panel secara manual, dan menekan kirim sendiri satu per satu. Otomatisasi pesan yang sah
hanya lewat WhatsApp Business Platform resmi atau fitur bawaan WhatsApp Business.
`tests/panel-extension.test.ts` menjaga aturan ini.

## Pasang di komputer admin

1. Ekstrak zip ke folder tetap (jangan dihapus setelah dipasang).
2. Chrome > `chrome://extensions` > nyalakan **Mode pengembang** > **Muat yang belum dibuka** > pilih folder ini.
3. Klik ikon puzzle > **Panel Order Cak Ed**.
4. Tekan **Masuk Di Tab**, masuk seperti biasa, lalu **Muat Ulang** di panel.

Perubahan isi panel datang dari server; ekstensi hanya perlu dipasang ulang bila berkas di folder ini berubah.
