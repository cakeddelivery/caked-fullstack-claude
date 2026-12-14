import { h } from './dom.js';

const SEEN_KEY = 'ce-splash-seen';
const SHOW_MS = 4300;
const FADE_MS = 900;

/** The launch splash plays once per browser session, never for people who asked for reduced motion. */
export function splashWanted(): boolean {
  try {
    // Automated browsers (smoke tests) go straight to the login form.
    if (navigator.webdriver || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
    return window.sessionStorage.getItem(SEEN_KEY) !== '1';
  } catch { return false; }
}

/**
 * Full-screen launch splash (Owner, 14 Des 2026): the Cak Ed driver rides from the end of the Lamongan road towards the
 * camera under the #adaCakED tagline. Everything is class-driven (CSP forbids inline styles); a tap skips it.
 * `onLeaving` fires when the fade-out starts, so the login screen can already be drawn underneath and be revealed smoothly.
 * Resolves when it has faded out.
 */
export function playSplash(onLeaving?: () => void): Promise<void> {
  try { window.sessionStorage.setItem(SEEN_KEY, '1'); } catch { /* storage may be blocked; the splash then simply plays again next time */ }
  return new Promise((resolve) => {
    const overlay = h('div', { class: 'ce-splash', role: 'img', 'aria-label': 'Cak Ed Indonesia, Ada Cak Ed' },
      h('div', { class: 'ce-splash-stage', 'aria-hidden': 'true' },
        h('div', { class: 'ce-splash-bg' }),
        h('div', { class: 'ce-splash-rays' }),
        h('div', { class: 'ce-splash-rider' },
          h('div', { class: 'ce-splash-shadow' }),
          h('div', { class: 'ce-splash-bob' }, h('img', { src: '/brand/splash-rider.webp', alt: '', decoding: 'async' })),
          h('div', { class: 'ce-splash-glow' })),
        h('div', { class: 'ce-splash-vig' })),
      h('div', { class: 'ce-splash-tag' }, h('div', { class: 'ce-splash-tagbox' }, h('img', { src: '/brand/tagline-adacaked.png', alt: '' }))),
      h('div', { class: 'ce-splash-load', 'aria-hidden': 'true' }, h('i')));
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      overlay.classList.add('is-leaving');
      onLeaving?.();
      window.setTimeout(() => { overlay.remove(); resolve(); }, FADE_MS);
    };
    overlay.addEventListener('click', finish);
    document.body.append(overlay);
    window.setTimeout(finish, SHOW_MS);
  });
}
