/** Pure maths for the photo zoom viewer (no DOM), so it can be unit-tested. */
export interface ZoomState { scale: number; x: number; y: number }
export interface Size { w: number; h: number }
export interface Point { x: number; y: number }

export const MIN_SCALE = 1;
export const MAX_SCALE = 8;
export const BUTTON_STEP = 1.5;

export const clampScale = (scale: number): number => Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale));

/** Keeps the zoomed image covering the frame: no empty gap when panned, centred when smaller than the frame. */
export function clampPan(state: ZoomState, frame: Size, content: Size): ZoomState {
  const scaledW = content.w * state.scale;
  const scaledH = content.h * state.scale;
  const limit = (scaled: number, view: number, offset: number): number => (scaled <= view ? (view - scaled) / 2 : Math.min(0, Math.max(view - scaled, offset)));
  return { scale: state.scale, x: limit(scaledW, frame.w, state.x), y: limit(scaledH, frame.h, state.y) };
}

/** Changes the scale while the point under `anchor` (frame coordinates) stays where it is. */
export function zoomAt(state: ZoomState, nextScale: number, anchor: Point, frame: Size, content: Size): ZoomState {
  const scale = clampScale(nextScale);
  const ratio = scale / state.scale;
  return clampPan({ scale, x: anchor.x - (anchor.x - state.x) * ratio, y: anchor.y - (anchor.y - state.y) * ratio }, frame, content);
}

/** Scale that shows the image whole inside the frame at scale 1 (content is laid out at that size already). */
export const resetState = (frame: Size, content: Size): ZoomState => clampPan({ scale: 1, x: 0, y: 0 }, frame, content);

export const distance = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y);
export const midpoint = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/** Mouse-wheel / trackpad delta to a scale factor (negative deltaY zooms in). */
export const wheelFactor = (deltaY: number): number => Math.exp(-Math.max(-200, Math.min(200, deltaY)) * 0.0015);
