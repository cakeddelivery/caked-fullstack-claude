import { describe, expect, it } from 'vitest';
import { retryWhenLimited } from '../src/web/ui/rate-pause.js';

const limited = (seconds?: number) => Object.assign(new Error('Terlalu banyak permintaan.'), { status: 429, ...(seconds === undefined ? {} : { retryAfterSeconds: seconds }) });

describe('Jeda saat server membatasi permintaan', () => {
  it('menunggu sesuai permintaan server lalu melanjutkan, bukan gagal', async () => {
    const waits: number[] = [];
    let calls = 0;
    const result = await retryWhenLimited(async () => { calls += 1; if (calls < 3) throw limited(calls === 1 ? 12 : undefined); return 'foto'; }, async (ms) => { waits.push(ms); });
    expect(result).toBe('foto');
    expect(calls).toBe(3);
    // Satu detik cadangan di atas permintaan server; tanpa keterangan server, tunggu 20 detik.
    expect(waits).toEqual([13_000, 20_000]);
  });

  it('meneruskan kesalahan lain apa adanya', async () => {
    const broken = Object.assign(new Error('Berkas tidak dapat dimuat.'), { status: 404 });
    await expect(retryWhenLimited(async () => { throw broken; }, async () => { throw new Error('tidak boleh menunggu'); })).rejects.toBe(broken);
  });

  it('berhenti setelah lima kali menunggu', async () => {
    let waits = 0;
    await expect(retryWhenLimited(async () => { throw limited(1); }, async () => { waits += 1; })).rejects.toMatchObject({ status: 429 });
    expect(waits).toBe(5);
  });
});
