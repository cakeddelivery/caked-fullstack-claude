import { h } from './dom.js';
import { icon } from './icons.js';
import {
  BUTTON_STEP, clampPan, clampScale, distance, midpoint, resetState, wheelFactor, zoomAt,
  type Point, type ZoomState,
} from './zoom-logic.js';

/**
 * Photo viewer with zoom for every document photo (SIM, STNK, KTP, bike, selfie, proofs) in every portal:
 * pinch with two fingers, mouse wheel / trackpad, + and - buttons, keyboard (+ - 0 and arrows), drag to move,
 * double tap or double click to zoom in or back out, and a Reset button. The page-wide phone zoom lock
 * (no-zoom.ts) cancels touch gestures, so this uses pointer events with `touch-action: none` on the frame only.
 */
export function zoomableImage(url: string, alt: string): HTMLElement {
  const image = h('img', { src: url, alt, draggable: 'false', class: 'ce-zoom-img' });
  const stage = h('div', { class: 'ce-zoom-stage' }, image);
  const frame = h('div', { class: 'ce-zoom-frame', tabindex: '0', role: 'group', 'aria-label': alt + '. Gunakan tombol plus dan minus untuk memperbesar atau memperkecil.' }, stage);
  const label = h('span', { class: 'ce-zoom-level', 'aria-live': 'polite' }, '100%');

  let state: ZoomState = { scale: 1, x: 0, y: 0 };
  const frameSize = (): { w: number; h: number } => ({ w: frame.clientWidth, h: frame.clientHeight });
  // The stage fills the frame (the image is centred inside it), so the zoomed stage is what must keep covering the frame.
  const contentSize = frameSize;
  const apply = (next: ZoomState): void => {
    state = clampPan(next, frameSize(), contentSize());
    stage.style.transform = `translate(${state.x}px, ${state.y}px) scale(${state.scale})`;
    label.textContent = Math.round(state.scale * 100) + '%';
    frame.classList.toggle('ce-zoomed', state.scale > 1.001);
  };
  const center = (): Point => ({ x: frame.clientWidth / 2, y: frame.clientHeight / 2 });
  const localPoint = (event: { clientX: number; clientY: number }): Point => {
    const box = frame.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  };
  const zoomBy = (factor: number, anchor: Point = center()): void => apply(zoomAt(state, state.scale * factor, anchor, frameSize(), contentSize()));
  const reset = (): void => apply(resetState(frameSize(), contentSize()));

  const pointers = new Map<number, Point>();
  let pinchStart: { dist: number; scale: number } | null = null;
  let lastTap = 0;

  frame.addEventListener('pointerdown', (event) => {
    frame.setPointerCapture?.(event.pointerId);
    pointers.set(event.pointerId, localPoint(event));
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()] as [Point, Point];
      pinchStart = { dist: Math.max(1, distance(a, b)), scale: state.scale };
    }
  });
  frame.addEventListener('pointermove', (event) => {
    const previous = pointers.get(event.pointerId);
    if (!previous) return;
    const current = localPoint(event);
    pointers.set(event.pointerId, current);
    if (pointers.size >= 2 && pinchStart) {
      const [a, b] = [...pointers.values()] as [Point, Point];
      apply(zoomAt(state, pinchStart.scale * (distance(a, b) / pinchStart.dist), midpoint(a, b), frameSize(), contentSize()));
    } else if (pointers.size === 1 && state.scale > 1) {
      apply({ scale: state.scale, x: state.x + current.x - previous.x, y: state.y + current.y - previous.y });
    }
  });
  const release = (event: PointerEvent): void => {
    const wasSingle = pointers.size === 1;
    pointers.delete(event.pointerId);
    if (pointers.size < 2) pinchStart = null;
    if (event.type === 'pointerup' && wasSingle) {
      const now = Date.now();
      if (now - lastTap < 300) { lastTap = 0; if (state.scale > 1.001) reset(); else zoomBy(2.5, localPoint(event)); } else lastTap = now;
    }
  };
  frame.addEventListener('pointerup', release);
  frame.addEventListener('pointercancel', release);
  frame.addEventListener('wheel', (event) => { event.preventDefault(); zoomBy(wheelFactor(event.deltaY), localPoint(event)); }, { passive: false });
  frame.addEventListener('keydown', (event) => {
    const step = 40;
    if (event.key === '+' || event.key === '=') zoomBy(BUTTON_STEP);
    else if (event.key === '-' || event.key === '_') zoomBy(1 / BUTTON_STEP);
    else if (event.key === '0') reset();
    else if (event.key === 'ArrowLeft') apply({ ...state, x: state.x + step });
    else if (event.key === 'ArrowRight') apply({ ...state, x: state.x - step });
    else if (event.key === 'ArrowUp') apply({ ...state, y: state.y + step });
    else if (event.key === 'ArrowDown') apply({ ...state, y: state.y - step });
    else return;
    event.preventDefault();
  });
  // Re-fit after the image has loaded and when the dialog changes size (phone rotation).
  image.addEventListener('load', reset);
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(() => apply({ ...state, scale: clampScale(state.scale) })).observe(frame);

  const tool = (name: 'plus' | 'minus', text: string, onClick: () => void): HTMLElement =>
    h('button', { type: 'button', class: 'ce-btn ce-btn-secondary ce-btn-sm ce-zoom-btn', 'aria-label': text, title: text, onClick }, icon(name, { size: 18 }));
  const toolbar = h('div', { class: 'ce-zoom-toolbar' },
    tool('minus', 'Perkecil', () => zoomBy(1 / BUTTON_STEP)),
    label,
    tool('plus', 'Perbesar', () => zoomBy(BUTTON_STEP)),
    h('button', { type: 'button', class: 'ce-btn ce-btn-ghost ce-btn-sm', onClick: reset }, 'Reset'));
  return h('div', { class: 'ce-zoom' }, frame, toolbar, h('small', { class: 'ce-hint ce-zoom-hint' }, 'Cubit dua jari, putar roda mouse, atau tekan dua kali untuk memperbesar. Geser untuk menggeser foto.'));
}
