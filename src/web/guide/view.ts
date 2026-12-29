import { h, mount } from '../ui/dom.js';
import { backHead, pageHead } from '../ui/components.js';
import { icon } from '../ui/icons.js';
import { dateOnly } from '../ui/format.js';
import { renderDemo, type DemoSpec } from './mockup.js';
import type { Block, Chapter, Guide } from './types.js';
import { renderAppVideos, renderChapterVideos, renderVideoUploader } from './video-view.js';

type Navigate = (path: string) => void;

function blockNode(block: Block, demos: Record<string, DemoSpec>): HTMLElement | null {
  if (block.kind === 'p') return h('p', { class: 'ce-guide-p' }, block.text);
  if (block.kind === 'steps') return h('div', { class: 'ce-guide-block' }, block.title ? h('h3', null, block.title) : null, h('ol', { class: 'ce-guide-steps' }, block.items.map((item) => h('li', null, item))));
  if (block.kind === 'list') return h('div', { class: 'ce-guide-block' }, block.title ? h('h3', null, block.title) : null, h('ul', { class: 'ce-guide-list' }, block.items.map((item) => h('li', null, item))));
  if (block.kind === 'note') return h('div', { class: 'ce-guide-note is-' + block.tone, role: 'note' }, block.title ? h('strong', null, block.title) : null, h('span', null, block.text));
  const spec = demos[block.id];
  return spec ? renderDemo(spec) : null;
}

const faqItem = (question: string, answer: string, open = false): HTMLElement =>
  h('details', { class: 'ce-guide-faq', open }, h('summary', null, question), h('p', null, answer));

const norm = (text: string): string => text.toLowerCase();

/** `back` is the page that opened the guide; null where the guide is a menu of its own (Admin), so it has no back button.
 * Guide list: Panduan (chapters) and FAQ (every question of every chapter) with one search box. Tutorial videos sit inside the chapters they explain; the Owner also gets the bulk uploader under the chapter list. */
export function renderGuideList(host: HTMLElement, guide: Guide, navigate: Navigate, back: string | null, tab: 'panduan' | 'faq' = 'panduan'): void {
  let current = tab;
  let query = '';
  const results = h('div', { class: 'ce-guide-results' });
  const appVideos = guide.role === 'admin' ? renderAppVideos() : null;
  const extras = h('div', { class: 'ce-stack' }, appVideos, guide.role === 'customer' ? null : renderVideoUploader(() => { if (appVideos) renderAppVideos(appVideos); }));
  const tabs = h('div', { class: 'ce-tabs', role: 'group', 'aria-label': 'Panduan Atau FAQ' });
  const search = h('input', { type: 'search', class: 'ce-guide-search', placeholder: 'Cari Panduan Atau Pertanyaan…', 'aria-label': 'Cari Panduan Atau Pertanyaan' }) as HTMLInputElement;
  const matches = (...parts: readonly string[]): boolean => !query || parts.some((part) => norm(part).includes(query));

  function paint(): void {
    extras.hidden = current !== 'panduan';
    mount(tabs, (['panduan', 'faq'] as const).map((value) => h('button', { type: 'button', class: 'ce-tab', 'aria-pressed': String(current === value), onClick: () => { current = value; paint(); } }, value === 'panduan' ? 'Panduan' : 'FAQ')));
    if (current === 'panduan') {
      const rows = guide.chapters.flatMap((chapter, index) => matches(chapter.title, chapter.summary, ...chapter.features, ...chapter.faq.flatMap((item) => [item.q, item.a]))
        ? [h('button', { type: 'button', class: 'ce-list-item ce-tappable-row ce-guide-chapter', onClick: () => navigate('/panduan/' + chapter.id) },
          h('span', { class: 'ce-guide-num', 'aria-hidden': 'true' }, String(index + 1)),
          h('div', null, h('strong', null, chapter.title), h('small', { class: 'ce-desc-hide' }, chapter.summary)),
          icon('chevron', { size: 18 }))]
        : []);
      mount(results, rows.length ? h('div', { class: 'ce-list' }, rows) : h('p', { class: 'ce-muted ce-keep' }, 'Tidak Ada Bab Yang Cocok. Coba Kata Lain, Atau Lihat Tab FAQ.'));
      return;
    }
    const groups = guide.chapters.flatMap((chapter) => {
      const items = chapter.faq.filter((item) => matches(item.q, item.a));
      return items.length ? [h('section', { class: 'ce-guide-faqgroup' }, h('h3', null, chapter.title), h('div', { class: 'ce-guide-faqlist' }, items.map((item) => faqItem(item.q, item.a, Boolean(query) && items.length === 1))), h('button', { type: 'button', class: 'ce-guide-more', onClick: () => navigate('/panduan/' + chapter.id) }, 'Buka Bab ' + chapter.title))] : [];
    });
    mount(results, groups.length ? groups : h('p', { class: 'ce-muted ce-keep' }, 'Tidak Ada Pertanyaan Yang Cocok. Coba Kata Lain.'));
  }
  search.addEventListener('input', () => { query = norm(search.value.trim()); paint(); });

  mount(host, h('div', { class: 'ce-stack ce-guide' },
    back ? [backHead(guide.title, () => navigate(back)), h('p', { class: 'ce-muted ce-desc-hide' }, guide.intro)] : pageHead(guide.title, guide.intro),
    search, tabs, results, extras));
  paint();
}

/** One chapter: its text blocks (with mockups), the FAQ of the chapter, and links to the neighbouring chapters. */
export function renderGuideChapter(host: HTMLElement, guide: Guide, chapterId: string, demos: Record<string, DemoSpec>, navigate: Navigate): void {
  const index = guide.chapters.findIndex((chapter) => chapter.id === chapterId);
  const chapter: Chapter | undefined = guide.chapters[index];
  if (!chapter) { navigate('/panduan'); return; }
  const previous = guide.chapters[index - 1];
  const next = guide.chapters[index + 1];
  mount(host, h('article', { class: 'ce-stack ce-guide' },
    backHead(chapter.title, () => navigate('/panduan'), { sub: 'Bab ' + (index + 1) + ' Dari ' + guide.chapters.length }),
    h('p', { class: 'ce-muted ce-desc-hide' }, chapter.summary),
    renderChapterVideos(guide.role, chapter.id),
    chapter.blocks.map((block) => blockNode(block, demos)),
    chapter.faq.length ? h('section', { class: 'ce-guide-faqgroup' }, h('h2', null, 'Pertanyaan Yang Sering Muncul'), h('div', { class: 'ce-guide-faqlist' }, chapter.faq.map((item) => faqItem(item.q, item.a)))) : null,
    h('p', { class: 'ce-hint ce-desc-hide' }, 'Terakhir Dicek: ' + dateOnly(chapter.checked + 'T00:00:00+07:00')),
    h('div', { class: 'ce-guide-pager' },
      previous ? h('button', { type: 'button', class: 'ce-btn ce-btn-secondary', title: previous.title, onClick: () => navigate('/panduan/' + previous.id) }, '‹ ' + previous.title) : null,
      next ? h('button', { type: 'button', class: 'ce-btn ce-btn-primary ce-guide-next', title: next.title, onClick: () => navigate('/panduan/' + next.id) }, next.title + ' ›') : null)));
  window.scrollTo(0, 0);
}
