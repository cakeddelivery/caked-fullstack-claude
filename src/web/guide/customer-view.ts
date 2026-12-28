import { customerGuide } from './customer.js';
import { renderGuideChapter, renderGuideList } from './view.js';

/** Panduan pelanggan, diunduh saat pertama dibuka. `chapterId` kosong atau tidak dikenal berarti daftar bab. */
export function renderCustomerGuide(host: HTMLElement, chapterId: string | null, navigate: (path: string) => void): void {
  if (chapterId && customerGuide.chapters.some((chapter) => chapter.id === chapterId)) renderGuideChapter(host, customerGuide, chapterId, {}, navigate);
  else renderGuideList(host, customerGuide, navigate, '/profil');
}
