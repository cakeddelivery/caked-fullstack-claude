import { merchantDemos } from './merchant-demos.js';
import { merchantGuide } from './merchant.js';
import { renderGuideChapter, renderGuideList } from './view.js';

/** Entry points the merchant shell loads on demand (one chunk for the merchant guide text and its mockups). */
export function renderMerchantGuideList(host: HTMLElement, navigate: (path: string) => void, tab: 'panduan' | 'faq'): void {
  renderGuideList(host, merchantGuide, navigate, '/saya', tab);
}
/** The chapter's name, which the merchant shell shows in its own title bar. */
export const merchantChapterTitle = (chapterId: string): string | undefined => merchantGuide.chapters.find((chapter) => chapter.id === chapterId)?.title;
export function renderMerchantGuideChapter(host: HTMLElement, chapterId: string, navigate: (path: string) => void): void {
  renderGuideChapter(host, merchantGuide, chapterId, merchantDemos, navigate);
}
