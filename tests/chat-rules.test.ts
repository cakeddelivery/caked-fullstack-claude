import { describe, expect, it } from 'vitest';
import { DRIVER_QUICK_REPLIES, locationRequested } from '../src/web/views/chat-rules.js';

const customer = (body: string) => ({ sender_type: 'CUSTOMER' as const, body });
const driver = (body: string) => ({ sender_type: 'DRIVER' as const, body });
const shared = customer('Lokasi saya saat ini: https://www.google.com/maps?q=-7.1,112.4');

describe('share-location button rule (Owner, 20 Okt 2026)', () => {
  it('shows before any location was shared', () => {
    expect(locationRequested([])).toBe(true);
    expect(locationRequested([customer('Halo kak'), driver('Siap')])).toBe(true);
  });

  it('hides once the customer has shared a location', () => {
    expect(locationRequested([customer('Halo'), shared])).toBe(false);
    expect(locationRequested([shared, driver('Terima kasih ya Kak')])).toBe(false);
  });

  it('comes back when the customer writes "share loc" after sharing', () => {
    expect(locationRequested([shared, customer('share loc')])).toBe(true);
    expect(locationRequested([shared, customer('Kak, Share Loc ya')])).toBe(true);
    expect(locationRequested([shared, customer('shareloc')])).toBe(true);
  });

  it("comes back when the driver's own location request is posted, and hides again after the next share", () => {
    expect(locationRequested([shared, driver('Bisa bagikan lokasi Anda saat ini? Ini akan memudahkan saya menemukan Anda.')])).toBe(true);
    expect(locationRequested([shared, customer('share loc'), shared])).toBe(false);
  });

  it('ignores unrelated words that merely mention a location', () => {
    expect(locationRequested([shared, customer('Rumah saya dekat lokasi pasar'), driver('Saya sudah di lokasi')])).toBe(false);
  });
});

describe('driver quick replies', () => {
  it('offers the three approved replies', () => {
    expect(DRIVER_QUICK_REPLIES).toEqual(['Terima kasih ya Kak', 'Mohon ditunggu', 'Sesuai pesanan ya Kak']);
  });
});
