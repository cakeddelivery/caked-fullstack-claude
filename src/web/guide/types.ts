/** Panduan dan FAQ (Cak Ed, 15 Nov 2026): one data file per role, rendered by `view.ts` inside the portal.
 * Content files hold plain data only (no DOM), so tests can check that every screen of a portal has a chapter. */
export type Block =
  | { kind: 'p'; text: string }
  | { kind: 'steps'; title?: string; items: readonly string[] }
  | { kind: 'list'; title?: string; items: readonly string[] }
  | { kind: 'note'; tone: 'info' | 'warn' | 'ok' | 'danger'; title?: string; text: string }
  | { kind: 'demo'; id: string };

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
};

export type Guide = { role: 'driver' | 'merchant' | 'admin' | 'ops' | 'hrd' | 'finance' | 'owner'; title: string; intro: string; chapters: readonly Chapter[] };
