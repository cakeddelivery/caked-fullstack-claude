import { describe, expect, it } from 'vitest';
import { cameraFault, openCamera } from '../src/web/ui/camera.js';

const named = (name: string): Error => Object.assign(new Error(name), { name });
/** A phone that answers each request in turn: a stream, or the error it throws. */
const phone = (...answers: (string | Error)[]) => {
  const asked: MediaStreamConstraints[] = [];
  return { asked, getUserMedia: async (constraints: MediaStreamConstraints) => { asked.push(constraints); const answer = answers[asked.length - 1]!; if (answer instanceof Error) throw answer; return answer as unknown as MediaStream; } };
};

describe('kamera foto validasi (Cak Ed, 22 Des 2026: "pastikan juga foto validasi hujan berfungsi normal dan optimal")', () => {
  it('meminta kamera belakang dengan resolusi tinggi; tanpa itu Chrome memberi 640 x 480 dan foto hanya 270 x 480', async () => {
    const media = phone('stream');
    expect(await openCamera(media)).toBe('stream');
    expect(media.asked[0]).toMatchObject({ audio: false, video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } } });
  });
  it('kamera yang tidak sanggup resolusi itu dicoba lagi tanpa syarat resolusi', async () => {
    const media = phone(named('NotReadableError'), 'stream');
    expect(await openCamera(media)).toBe('stream');
    expect(media.asked[1]).toEqual({ audio: false, video: { facingMode: 'environment' } });
  });
  it('izin yang ditolak tidak ditanya dua kali', async () => {
    const media = phone(named('NotAllowedError'), 'stream');
    await expect(openCamera(media)).rejects.toMatchObject({ name: 'NotAllowedError' });
    expect(media.asked).toHaveLength(1);
  });
  it('setiap gangguan disebut dengan cara mengatasinya', async () => {
    expect(cameraFault(named('NotAllowedError'))).toContain('Izin Kamera');
    expect(cameraFault(named('NotReadableError'))).toContain('Dipakai Aplikasi Lain');
    expect(cameraFault(named('NotFoundError'))).toContain('Tidak Ditemukan');
    expect(cameraFault(await openCamera(undefined).catch((error: unknown) => error))).toContain('Tidak Mendukung');
    expect(cameraFault('aneh')).toContain('Coba Lagi');
  });
});
