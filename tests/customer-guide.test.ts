import { describe, expect, it } from 'vitest';
import { PUBLIC_GROUPS, VIDEO_CHAPTERS, videosForChapter } from '../src/shared/tutorial-videos.js';
import { customerGuide } from '../src/web/guide/customer.js';

/** The customer guide has no router to compare with (guide-coverage.test.ts), so its own rules are checked here. */
describe('Panduan Dan FAQ pelanggan', () => {
  it('has complete chapters with unique ids', () => {
    const ids = customerGuide.chapters.map((chapter) => chapter.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const chapter of customerGuide.chapters) {
      expect(chapter.blocks.length, chapter.id).toBeGreaterThan(0);
      expect(chapter.faq.length, chapter.id).toBeGreaterThan(1);
      for (const item of chapter.faq) { expect(item.q.endsWith('?'), item.q).toBe(true); expect(item.a.length).toBeGreaterThan(20); }
    }
  });

  it('puts the matching videos in the chapters', () => {
    const of = (chapter: string) => videosForChapter('customer', chapter).map((video) => video.id);
    expect(of('invoice')).toEqual(['info-nota', 'info-invoice', 'sos-invoice']);
    expect(of('gratis-ongkir')).toEqual(['info-nota', 'info-invoice']);
    expect(of('pesan')).toEqual(['sos-fitur', 'pesan-food', 'pesan-shop', 'pesan-bike', 'pesan-send', 'pesan-car', 'pesan-random', 'pesan-tunai']);
    expect(of('rating')).toEqual(['edu-rating']);
    expect(of('bantuan')).toEqual(['edu-bantuan']);
    expect(of('gabung')).toEqual(['sos-merchant', 'sos-driver']);
    // Chapter ids repeat between guides ("mulai"); a driver or merchant video must not leak into the customer's.
    for (const chapter of customerGuide.chapters) for (const video of videosForChapter('customer', chapter.id)) expect(PUBLIC_GROUPS).toContain(video.group);
    expect(VIDEO_CHAPTERS['sos-website']).toEqual(['mulai']);
  });

  it('never tells how the Gratis Ongkir reward is calculated', () => {
    expect(JSON.stringify(customerGuide)).not.toMatch(/%|persen/i);
  });
  it('follows the wording rules of the project', () => {
    expect(JSON.stringify(customerGuide)).not.toMatch(/Bapak|Ibu|Jenis Kelamin/);
  });
});
