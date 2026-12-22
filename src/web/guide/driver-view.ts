import { getCached } from '../ui/offline-cache.js';
import { skeleton } from '../ui/components.js';
import { mount } from '../ui/dom.js';
import { driverDemos } from './driver-demos.js';
import { driverGuide } from './driver.js';
import { chaptersFor, type DriverDuty, type Guide } from './types.js';
import { renderGuideChapter, renderGuideList } from './view.js';

/** Work the Admin gave this driver, read the same way the Beranda cards are. Unknown (no signal and nothing stored) counts as not chosen. */
async function driverDuties(): Promise<DriverDuty[]> {
  const [mitra, collector] = await Promise.all([
    getCached<{ partners: unknown[] }>('driver/partner-form').then(({ data }) => data.partners.length > 0, () => false),
    getCached<{ driver: { data_collector?: boolean } }>('driver/home').then(({ data }) => data.driver.data_collector === true, () => false),
  ]);
  return [...(mitra ? ['mitra' as const] : []), ...(collector ? ['collector' as const] : [])];
}

async function withGuide(host: HTMLElement, render: (guide: Guide) => void): Promise<void> {
  mount(host, skeleton(4));
  const duties = await driverDuties();
  // The driver may have opened another screen meanwhile (the router replaces the host).
  if (host.isConnected) render({ ...driverGuide, chapters: chaptersFor(driverGuide.chapters, duties) });
}

/** Entry points the driver shell loads on demand (one chunk for the driver guide text and its mockups). */
export function renderDriverGuideList(host: HTMLElement, navigate: (path: string) => void, tab: 'panduan' | 'faq'): void {
  void withGuide(host, (guide) => renderGuideList(host, guide, navigate, '/profil', tab));
}
export function renderDriverGuideChapter(host: HTMLElement, chapterId: string, navigate: (path: string) => void): void {
  void withGuide(host, (guide) => renderGuideChapter(host, guide, chapterId, driverDemos, navigate));
}
