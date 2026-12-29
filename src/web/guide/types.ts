/** Panduan dan FAQ (Cak Ed, 15 Nov 2026): one data file per role, rendered by `view.ts` inside the portal.
 * Content files hold plain data only (no DOM), so tests can check that every screen of a portal has a chapter. */
export type Block =
  | { kind: 'p'; text: string }
  | { kind: 'steps'; title?: string; items: readonly string[] }
  | { kind: 'list'; title?: string; items: readonly string[] }
  | { kind: 'note'; tone: 'info' | 'warn' | 'ok' | 'danger'; title?: string; text: string }
  | { kind: 'demo'; id: string };

/** Work the Admin gives to chosen drivers: Order Mitra Rumah Sakit, or collecting outlet data. */
export type DriverDuty = 'mitra' | 'collector';

export type Faq = { q: string; a: string };

export type Chapter = {
  id: string;
  title: string;
  /** One short line shown on the chapter list. */
  summary: string;
  /** Hash routes of the portal this chapter explains (compared with the shell's routes by tests/guide-coverage.test.ts). */
  routes: readonly string[];
  /** Every feature of those screens this chapter explains: the checklist that nothing is left undocumented. */
  features: readonly string[];
  blocks: readonly Block[];
  faq: readonly Faq[];
  /** YYYY-MM-DD the chapter was last compared with the screens. */
  checked: string;
  /** Admin guide only: the chapter shows for accounts holding this permission (the permission that opens its menu item). */
  permission?: string;
  /** Driver guide only: the chapter shows for drivers the Admin chose for this work (Cak Ed, 22 Des 2026). */
  only?: DriverDuty;
};

export type Guide = { role: 'customer' | 'driver' | 'merchant' | 'admin' | 'ops' | 'hrd' | 'finance' | 'owner'; title: string; intro: string; chapters: readonly Chapter[] };

/** Chapters about work for chosen drivers only (Order Mitra, Collect Data) are left out for everyone else. */
export const chaptersFor = (chapters: readonly Chapter[], duties: readonly DriverDuty[]): Chapter[] => chapters.filter((chapter) => !chapter.only || duties.includes(chapter.only));
