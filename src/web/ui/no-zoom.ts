/**
 * Phones must not zoom in any portal, in a browser tab or as an installed app. The viewport meta
 * (maximum-scale=1, user-scalable=no) is honoured by Android, but iOS Safari ignores it since iOS 10, so the pinch
 * gesture, the double-tap zoom and the iOS gesture events are cancelled here as well. Text fields are kept at 16px in
 * ui.css, which is what stops iOS from zooming in on focus.
 */
export function lockZoom(): void {
  // Maps keep their own pinch (the zoom is inside the map, not the page).
  const inMap = (event: Event): boolean => (event.target as HTMLElement | null)?.closest?.('.maplibregl-map, .leaflet-container') != null;
  const stop = (event: Event): void => { if (!inMap(event)) event.preventDefault(); };
  document.addEventListener('gesturestart', stop, { passive: false });
  document.addEventListener('gesturechange', stop, { passive: false });
  document.addEventListener('gestureend', stop, { passive: false });
  // Two-finger pinch on browsers that do not send gesture events.
  document.addEventListener('touchmove', (event) => { if (event.touches.length > 1 && !inMap(event)) event.preventDefault(); }, { passive: false });
  // Double-tap zoom: a second touchend within 300 ms is cancelled (clicks still fire from the first tap).
  let lastEnd = 0;
  document.addEventListener('touchend', (event) => {
    const now = Date.now();
    if (now - lastEnd < 300 && event.touches.length === 0) {
      const target = event.target as HTMLElement | null;
      if (!target?.closest('input, textarea, select, [contenteditable="true"]')) event.preventDefault();
    }
    lastEnd = now;
  }, { passive: false });
}

lockZoom();
