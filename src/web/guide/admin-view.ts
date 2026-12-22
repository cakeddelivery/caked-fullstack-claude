import type { AppContext } from '../session.js';
import { adminDemos } from './admin-demos.js';
import { adminGuide } from './admin.js';
import type { Guide } from './types.js';
import { renderGuideChapter, renderGuideList } from './view.js';

/** The guide as one account sees it: chapters whose permission the account lacks are left out (same rule as the sidebar). */
function visibleGuide(app: AppContext): Guide {
  const granted = new Set(app.identity.permissions);
  return { ...adminGuide, chapters: adminGuide.chapters.filter((chapter) => !chapter.permission || granted.has(chapter.permission)) };
}

/** Entry points the admin shell loads on demand (one chunk for the admin guide text and its mockups). */
export function renderAdminGuideList(host: HTMLElement, app: AppContext, navigate: (path: string) => void, tab: 'panduan' | 'faq' | 'video'): void {
  renderGuideList(host, visibleGuide(app), navigate, '/dashboard', tab);
}
export function renderAdminGuideChapter(host: HTMLElement, app: AppContext, chapterId: string, navigate: (path: string) => void): void {
  renderGuideChapter(host, visibleGuide(app), chapterId, adminDemos, navigate);
}
