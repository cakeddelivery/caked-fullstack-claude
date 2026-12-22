import { driverDemos } from './driver-demos.js';
import { driverGuide } from './driver.js';
import { renderGuideChapter, renderGuideList } from './view.js';

/** Entry points the driver shell loads on demand (one chunk for the driver guide text and its mockups). */
export function renderDriverGuideList(host: HTMLElement, navigate: (path: string) => void, tab: 'panduan' | 'faq' | 'video'): void {
  renderGuideList(host, driverGuide, navigate, '/profil', tab);
}
export function renderDriverGuideChapter(host: HTMLElement, chapterId: string, navigate: (path: string) => void): void {
  renderGuideChapter(host, driverGuide, chapterId, driverDemos, navigate);
}
