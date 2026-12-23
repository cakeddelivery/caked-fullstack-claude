/** Opening the back camera for a photo, and saying in plain words why it did not open. No screen code here, so the rules can be tested without a phone. */
type Media = Pick<MediaDevices, 'getUserMedia'>;

const nameOf = (error: unknown): string => (error instanceof Error ? error.name : '');
/** Faults that can come from the resolution asked for; a refusal or a phone without a camera is not asked twice. */
const TRY_PLAIN = new Set(['OverconstrainedError', 'NotReadableError', 'AbortError']);

/** Asked without a size, Chrome gives 640 x 480 and a portrait photo of only 270 x 480: too coarse to see rain or read a nota (measured 22 Des 2026). */
export async function openCamera(media: Media | undefined = navigator.mediaDevices): Promise<MediaStream> {
  if (!media) throw Object.assign(new Error('Kamera tidak didukung.'), { name: 'NotSupportedError' });
  try {
    return await media.getUserMedia({ audio: false, video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } } });
  } catch (error) {
    if (!TRY_PLAIN.has(nameOf(error))) throw error;
    return media.getUserMedia({ audio: false, video: { facingMode: 'environment' } });
  }
}

const FAULTS: Record<string, string> = {
  NotAllowedError: 'Izin Kamera Belum Diberikan. Izinkan Kamera Untuk Aplikasi Ini Di Pengaturan Browser Atau HP, Lalu Tekan Coba Lagi.',
  SecurityError: 'Izin Kamera Belum Diberikan. Izinkan Kamera Untuk Aplikasi Ini Di Pengaturan Browser Atau HP, Lalu Tekan Coba Lagi.',
  NotReadableError: 'Kamera Sedang Dipakai Aplikasi Lain. Tutup Aplikasi Itu, Lalu Tekan Coba Lagi.',
  AbortError: 'Kamera Sedang Dipakai Aplikasi Lain. Tutup Aplikasi Itu, Lalu Tekan Coba Lagi.',
  NotFoundError: 'Kamera Tidak Ditemukan Di HP Ini.',
  NotSupportedError: 'Browser Ini Tidak Mendukung Kamera. Buka Aplikasi Dengan Chrome Versi Terbaru.',
};
export const cameraFault = (error: unknown): string => FAULTS[nameOf(error)] ?? 'Kamera Tidak Bisa Dibuka. Tekan Coba Lagi.';
