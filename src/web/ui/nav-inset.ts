/**
 * Some Android browsers and in-app WebViews (3-button system navigation) report a layout viewport taller than what is
 * visible and an empty safe-area inset, so the fixed bottom navigation ends up under the system bar. When the visual
 * viewport is a little shorter than the layout viewport (and no text field is focused, which means the keyboard is
 * not the cause) the difference is added to --nav-inset so the bar and its "+" button are lifted above it.
 */
const MAX_GAP = 120;

function update(): void {
  const vv = window.visualViewport;
  const root = document.documentElement;
  if (!vv) return;
  const typing = document.activeElement instanceof HTMLElement && document.activeElement.matches('input, textarea, select, [contenteditable="true"]');
  const gap = Math.round(window.innerHeight - vv.height - vv.offsetTop);
  if (!typing && gap > 8 && gap <= MAX_GAP) root.style.setProperty('--nav-inset', `max(env(safe-area-inset-bottom, 0px), ${gap}px)`);
  else if (!typing) root.style.removeProperty('--nav-inset');
}

export function watchNavInset(): void {
  update();
  window.visualViewport?.addEventListener('resize', update);
  window.addEventListener('orientationchange', update);
}

watchNavInset();
