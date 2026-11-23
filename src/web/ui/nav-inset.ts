/**
 * Installed Android PWAs (standalone) with viewport-fit=cover can be laid out underneath the system navigation bar while
 * reporting a 0 safe-area inset, which hides the bottom navigation behind the bar. On Android the page is therefore
 * laid out inside the safe area instead (viewport-fit=auto); iOS keeps cover because its insets are reported correctly.
 * Nothing here listens to viewport resizes, so the fixed bottom bars never move when a browser toolbar shows or hides.
 */
function fitAndroidStandalone(): void {
  const standalone = window.matchMedia('(display-mode: standalone)').matches || window.matchMedia('(display-mode: fullscreen)').matches;
  if (!standalone || !/Android/i.test(navigator.userAgent)) return;
  const meta = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
  if (meta) meta.content = meta.content.replace(/,?\s*viewport-fit=cover/i, '');
}

fitAndroidStandalone();
