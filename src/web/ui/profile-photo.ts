import {
  autoHarmony, bottomFade, clamp, evaluateSelfie, harmonize, hijabHalfWidth, laplacianVariance, luma, similarityFor, smoothstep, TEMPLATE,
  type Check, type FaceGeometry, type Harmony, type Point, type SelfieStats, type Tone,
} from './profile-photo-logic.js';

/**
 * Turns a selfie into the jacket profile photo, entirely on the phone: the raw selfie never leaves the device, only the
 * finished picture is uploaded. Face and person cut-out come from MediaPipe (Apache-2.0, served from /vendor/mediapipe
 * because the CSP allows no CDN); everything after that is plain canvas maths.
 */

const BASE = '/vendor/mediapipe/';

type Mask = { width: number; height: number; getAsFloat32Array: () => Float32Array; close: () => void };
type Detector = { detect: (image: HTMLCanvasElement) => { detections: { boundingBox?: { originX: number; originY: number; width: number; height: number }; keypoints: { x: number; y: number }[] }[] } };
type Segmenter = { segment: (image: HTMLCanvasElement) => { confidenceMasks?: Mask[]; close?: () => void } };
type Library = {
  FilesetResolver: { forVisionTasks: (path: string) => Promise<unknown> };
  FaceDetector: { createFromOptions: (fileset: unknown, options: unknown) => Promise<Detector> };
  ImageSegmenter: { createFromOptions: (fileset: unknown, options: unknown) => Promise<Segmenter> };
};
export type Engine = { detector: Detector; segmenter: Segmenter };

let loading: Promise<Engine> | null = null;

/** Loads the models once (about 10 MB the first time, then cached by the browser). Rejects on phones without WebAssembly SIMD. */
export function loadEngine(): Promise<Engine> {
  loading ??= (async () => {
    const url = BASE + 'vision_bundle.mjs';
    const library = (await import(/* webpackIgnore: true */ url)) as Library;
    const fileset = await library.FilesetResolver.forVisionTasks(BASE + 'wasm');
    const [detector, segmenter] = await Promise.all([
      library.FaceDetector.createFromOptions(fileset, { baseOptions: { modelAssetPath: BASE + 'face_detector.tflite', delegate: 'CPU' }, runningMode: 'IMAGE', minDetectionConfidence: 0.5 }),
      library.ImageSegmenter.createFromOptions(fileset, { baseOptions: { modelAssetPath: BASE + 'selfie_segmenter.tflite', delegate: 'CPU' }, runningMode: 'IMAGE', outputConfidenceMasks: true, outputCategoryMask: false }),
    ]);
    return { detector, segmenter };
  })();
  loading.catch(() => { loading = null; });
  return loading;
}

export type Analysis = {
  checks: Check[];
  face: FaceGeometry | null;
  /** Person confidence (0-1) per pixel of the source canvas. */
  mask: Float32Array | null;
  /** Width of `mask` in pixels (its height follows from its length). */
  maskWidth: number;
  skin: Tone | null;
  leftLum: number; rightLum: number;
};

function canvasOf(source: CanvasImageSource, width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  canvas.getContext('2d', { willReadFrequently: true })!.drawImage(source, 0, 0, width, height);
  return canvas;
}

/** Copies a video frame or a decoded photo into a canvas no larger than `maxSide`, upright and unmirrored. */
export function snapshot(source: HTMLVideoElement | ImageBitmap, maxSide = 1280): HTMLCanvasElement {
  const sw = source instanceof HTMLVideoElement ? source.videoWidth : source.width;
  const sh = source instanceof HTMLVideoElement ? source.videoHeight : source.height;
  const scale = Math.min(1, maxSide / Math.max(sw, sh));
  return canvasOf(source, Math.max(1, Math.round(sw * scale)), Math.max(1, Math.round(sh * scale)));
}

function geometryOf(detection: ReturnType<Detector['detect']>['detections'][number], width: number, height: number): FaceGeometry | null {
  const keys = detection.keypoints;
  const box = detection.boundingBox;
  if (keys.length < 6 || !box) return null;
  const at = (index: number): Point => ({ x: keys[index]!.x * width, y: keys[index]!.y * height });
  return { rightEye: at(0), leftEye: at(1), nose: at(2), mouth: at(3), rightEar: at(4), leftEar: at(5), box: { x: box.originX, y: box.originY, w: box.width, h: box.height } };
}

function meanColor(data: Uint8ClampedArray, width: number, height: number, cx: number, cy: number, half: number): Tone {
  const x0 = clamp(Math.round(cx - half), 0, width - 1); const x1 = clamp(Math.round(cx + half), x0 + 1, width);
  const y0 = clamp(Math.round(cy - half), 0, height - 1); const y1 = clamp(Math.round(cy + half), y0 + 1, height);
  let r = 0; let g = 0; let b = 0; let n = 0;
  for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) { const i = (y * width + x) * 4; r += data[i]!; g += data[i + 1]!; b += data[i + 2]!; n += 1; }
  return n ? { r: r / n, g: g / n, b: b / n } : { r: 0, g: 0, b: 0 };
}

/** Finds the face, measures light and sharpness, and cuts out the person. Everything the checks screen needs. */
export function analyzeSelfie(engine: Engine, canvas: HTMLCanvasElement): Analysis {
  const { width, height } = canvas;
  const detections = engine.detector.detect(canvas).detections;
  const face = detections.length === 1 ? geometryOf(detections[0]!, width, height) : null;
  if (!face) return { checks: evaluateSelfie({ width, height, faces: detections.length, face: null, stats: null }), face: null, mask: null, maskWidth: 0, skin: null, leftLum: 0, rightLum: 0 };

  // Person cut-out. The selfie model returns one confidence mask; pick the one that is high on the face.
  const result = engine.segmenter.segment(canvas);
  const masks = result.confidenceMasks ?? [];
  const probe = { x: Math.round(face.nose.x), y: Math.round(face.nose.y) };
  let mask: Float32Array | null = null; let maskW = width;
  for (const candidate of masks) {
    const data = candidate.getAsFloat32Array();
    const w = candidate.width; const h = candidate.height;
    const value = data[clamp(Math.round((probe.y / height) * h), 0, h - 1) * w + clamp(Math.round((probe.x / width) * w), 0, w - 1)] ?? 0;
    if (!mask || value > 0.5) { mask = data.slice(); maskW = w; if (value > 0.5) break; }
  }
  for (const candidate of masks) candidate.close();
  result.close?.();
  const maskH = mask ? mask.length / maskW : height;
  const maskAt = (x: number, y: number): number => (mask ? mask[clamp(Math.floor((y / height) * maskH), 0, maskH - 1) * maskW + clamp(Math.floor((x / width) * maskW), 0, maskW - 1)]! : 1);

  const sim = similarityFor(face);
  const cos = Math.cos(sim.angle); const sin = Math.sin(sim.angle);
  const data = canvas.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, width, height).data;
  // Cheek patches: half an eye distance to each side of the nose, three quarters down from the eyes, in the head's own tilted frame.
  const cheek = (side: number): Tone => meanColor(data, width, height, sim.eye.x + (side * 0.5 * sim.ipd) * cos - 0.75 * sim.ipd * sin, sim.eye.y + (side * 0.5 * sim.ipd) * sin + 0.75 * sim.ipd * cos, 0.14 * sim.ipd);
  const left = cheek(-1); const right = cheek(1);
  const skin: Tone = { r: (left.r + right.r) / 2, g: (left.g + right.g) / 2, b: (left.b + right.b) / 2 };

  // Brightness of the whole middle of the face, of the background (pixels the cut-out says are not the person), and clipped highlights.
  let faceSum = 0; let faceN = 0; let clip = 0; let bgSum = 0; let bgN = 0;
  const fx0 = Math.round(face.box.x + face.box.w * 0.2); const fx1 = Math.round(face.box.x + face.box.w * 0.8);
  const fy0 = Math.round(face.box.y + face.box.h * 0.2); const fy1 = Math.round(face.box.y + face.box.h * 0.8);
  for (let y = Math.max(0, fy0); y < Math.min(height, fy1); y += 3) for (let x = Math.max(0, fx0); x < Math.min(width, fx1); x += 3) {
    const i = (y * width + x) * 4; const l = 0.299 * data[i]! + 0.587 * data[i + 1]! + 0.114 * data[i + 2]!;
    faceSum += l; faceN += 1; if (l > 248) clip += 1;
  }
  for (let y = 0; y < height; y += 8) for (let x = 0; x < width; x += 8) {
    if (maskAt(x, y) > 0.15) continue;
    const i = (y * width + x) * 4; bgSum += 0.299 * data[i]! + 0.587 * data[i + 1]! + 0.114 * data[i + 2]!; bgN += 1;
  }
  let touch = 0; let touchN = 0;
  for (let x = 0; x < width; x += 4) { for (let y = 0; y < Math.max(2, Math.round(height * 0.015)); y += 1) { touchN += 1; if (maskAt(x, y) > 0.5) touch += 1; } }

  // Sharpness over the face, measured on a 128 px wide copy so the number does not depend on camera resolution.
  const crop = document.createElement('canvas'); crop.width = 128; crop.height = Math.max(8, Math.round((128 * face.box.h) / Math.max(face.box.w, 1)));
  crop.getContext('2d', { willReadFrequently: true })!.drawImage(canvas, face.box.x, face.box.y, face.box.w, face.box.h, 0, 0, crop.width, crop.height);
  const cropData = crop.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, crop.width, crop.height).data;
  const gray = new Float32Array(crop.width * crop.height);
  for (let i = 0; i < gray.length; i += 1) gray[i] = 0.299 * cropData[i * 4]! + 0.587 * cropData[i * 4 + 1]! + 0.114 * cropData[i * 4 + 2]!;

  const stats: SelfieStats = {
    faceLum: faceN ? faceSum / faceN : luma(skin), leftLum: luma(left), rightLum: luma(right), bgLum: bgN ? bgSum / bgN : 0,
    clipped: faceN ? clip / faceN : 0, sharpness: laplacianVariance(gray, crop.width, crop.height), headTouchesTop: touchN ? touch / touchN : 0,
  };
  return { checks: evaluateSelfie({ width, height, faces: 1, face, stats }), face, mask, maskWidth: maskW, skin, leftLum: stats.leftLum, rightLum: stats.rightLum };
}

// ---- Composition ---------------------------------------------------------------------------------------------------

let watermarkImage: HTMLImageElement | null = null;

/** Loads the jacket template (and, best effort, the watermark logo that the composition tiles over the white background). */
export async function loadTemplate(): Promise<HTMLImageElement> {
  const load = (src: string): Promise<HTMLImageElement> => new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Gambar Tidak Dapat Dimuat.'));
    image.src = src;
  });
  const [template, mark] = await Promise.all([
    load(TEMPLATE.src).catch(() => { throw new Error('Template Jaket Tidak Dapat Dimuat.'); }),
    load(TEMPLATE.watermarkSrc).catch(() => null),
  ]);
  watermarkImage = mark;
  return template;
}

/** Separable box blur of a one-channel float image; radius in pixels. */
function boxBlur(src: Float32Array, width: number, height: number, radius: number): Float32Array {
  if (radius < 1) return src;
  const tmp = new Float32Array(src.length); const out = new Float32Array(src.length); const span = radius * 2 + 1;
  for (let y = 0; y < height; y += 1) {
    let sum = 0; const row = y * width;
    for (let x = -radius; x <= radius; x += 1) sum += src[row + clamp(x, 0, width - 1)]!;
    for (let x = 0; x < width; x += 1) { tmp[row + x] = sum / span; sum += src[row + clamp(x + radius + 1, 0, width - 1)]! - src[row + clamp(x - radius, 0, width - 1)]!; }
  }
  for (let x = 0; x < width; x += 1) {
    let sum = 0;
    for (let y = -radius; y <= radius; y += 1) sum += tmp[clamp(y, 0, height - 1) * width + x]!;
    for (let y = 0; y < height; y += 1) { out[y * width + x] = sum / span; sum += tmp[clamp(y + radius + 1, 0, height - 1) * width + x]! - tmp[clamp(y - radius, 0, height - 1) * width + x]!; }
  }
  return out;
}

/** Edge-aware smoothing of `src` that follows the edges of `guide` (He et al., guided filter), built on the box blur above. */
function guidedFilter(guide: Float32Array, src: Float32Array, width: number, height: number, radius: number, eps: number): Float32Array {
  const n = width * height;
  const meanI = boxBlur(guide, width, height, radius); const meanP = boxBlur(src, width, height, radius);
  const ii = new Float32Array(n); const ip = new Float32Array(n);
  for (let i = 0; i < n; i += 1) { ii[i] = guide[i]! * guide[i]!; ip[i] = guide[i]! * src[i]!; }
  const corrI = boxBlur(ii, width, height, radius); const corrIp = boxBlur(ip, width, height, radius);
  const a = new Float32Array(n); const b = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    const variance = corrI[i]! - meanI[i]! * meanI[i]!; const covariance = corrIp[i]! - meanI[i]! * meanP[i]!;
    a[i] = covariance / (variance + eps); b[i] = meanP[i]! - a[i]! * meanI[i]!;
  }
  const meanA = boxBlur(a, width, height, radius); const meanB = boxBlur(b, width, height, radius);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i += 1) out[i] = clamp(meanA[i]! * guide[i]! + meanB[i]!, 0, 1);
  return out;
}

const erode = (src: Float32Array, width: number, height: number): Float32Array => {
  const out = new Float32Array(src.length);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    let low = 1;
    for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) low = Math.min(low, src[clamp(y + dy, 0, height - 1) * width + clamp(x + dx, 0, width - 1)]!);
    out[y * width + x] = low;
  }
  return out;
};

export const autoHarmonyOf = (analysis: Analysis): Harmony => autoHarmony(analysis.skin ?? { r: 180, g: 140, b: 115 }, analysis.leftLum || 128, analysis.rightLum || 128);

/**
 * Places the driver's own head and neck (real photo pixels, no drawn neck) behind the jacket overlay. The head is scaled and
 * levelled so the eyes land on the reference model's eyes; light is matched by `harmony`; the jacket, collar included, is the
 * front layer and casts a soft shadow on the skin next to it. Headscarves need no special mode: the collar covers them.
 */
export function composeProfile(source: HTMLCanvasElement, analysis: Analysis, template: HTMLImageElement, harmony: Harmony): HTMLCanvasElement {
  const { width: W, height: H } = TEMPLATE;
  const face = analysis.face!;
  const sim = similarityFor(face, 1, 0.6);
  const cos = Math.cos(sim.angle); const sin = Math.sin(sim.angle);
  const sw = source.width; const sh = source.height;
  const src = source.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, sw, sh).data;
  const mask = analysis.mask;
  const mw = mask ? analysis.maskWidth : sw; const mh = mask ? Math.round(mask.length / mw) : sh;

  const jacket = canvasOf(template, W, H).getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, W, H).data;
  const jacketAlpha = new Float32Array(W * H);
  for (let i = 0; i < jacketAlpha.length; i += 1) jacketAlpha[i] = jacket[i * 4 + 3]! / 255;
  const shadow = boxBlur(boxBlur(jacketAlpha, W, H, 6), W, H, 5);

  const red = new Float32Array(W * H); const green = new Float32Array(W * H); const blue = new Float32Array(W * H);
  let alpha: Float32Array = new Float32Array(W * H);
  const sample = (x: number, y: number, channel: number): number => {
    const x0 = clamp(Math.floor(x), 0, sw - 1); const y0 = clamp(Math.floor(y), 0, sh - 1); const x1 = Math.min(sw - 1, x0 + 1); const y1 = Math.min(sh - 1, y0 + 1);
    const fx = x - x0; const fy = y - y0;
    const at = (xx: number, yy: number): number => src[(yy * sw + xx) * 4 + channel]!;
    return (at(x0, y0) * (1 - fx) + at(x1, y0) * fx) * (1 - fy) + (at(x0, y1) * (1 - fx) + at(x1, y1) * fx) * fy;
  };
  const maskAt = (x: number, y: number): number => {
    if (!mask) return 1;
    const xm = clamp((x / sw) * mw - 0.5, 0, mw - 1); const ym = clamp((y / sh) * mh - 0.5, 0, mh - 1);
    const x0 = Math.floor(xm); const y0 = Math.floor(ym); const x1 = Math.min(mw - 1, x0 + 1); const y1 = Math.min(mh - 1, y0 + 1); const fx = xm - x0; const fy = ym - y0;
    const at = (xx: number, yy: number): number => mask[yy * mw + xx]!;
    return (at(x0, y0) * (1 - fx) + at(x1, y0) * fx) * (1 - fy) + (at(x0, y1) * (1 - fx) + at(x1, y1) * fx) * fy;
  };

  const faceHalf = 1.25 * TEMPLATE.ipd;
  for (let ty = 0; ty < H; ty += 1) {
    // Head, neck and whatever the driver wears under the chin come straight from the selfie; the jacket overlay (drawn last)
    // hides everything from the collar down, so the only job here is to cut the person out and stop above the placket.
    const hw = hijabHalfWidth(ty); const fade = bottomFade(ty);
    if (fade <= 0) continue;
    for (let tx = 0; tx < W; tx += 1) {
      const dx = tx - TEMPLATE.eyeX; const dy = ty - TEMPLATE.eyeY;
      const clip = Number.isFinite(hw) ? clamp((hw - Math.abs(dx)) / 4 + 0.5, 0, 1) : 1;
      if (clip <= 0) continue;
      const sx = sim.eye.x + (cos * dx - sin * dy) / sim.scale; const sy = sim.eye.y + (sin * dx + cos * dy) / sim.scale;
      if (sx < 0 || sy < 0 || sx > sw - 1 || sy > sh - 1) continue;
      const pr = sample(sx, sy, 0); const pg = sample(sx, sy, 1); const pb = sample(sx, sy, 2);
      const conf = smoothstep(0.3, 0.72, maskAt(sx, sy));
      const i = ty * W + tx; alpha[i] = conf * clip * fade;
      const [r, g, b] = harmonize(pr, pg, pb, (dx + faceHalf) / (2 * faceHalf), harmony);
      red[i] = r; green[i] = g; blue[i] = b;
    }
  }
  // The person mask comes from a 256 px model, so its edge is coarse. Snap it to the real edges of the photo (hair strands,
  // ears, jaw) with an edge-aware guided filter, then tighten it a little so no halo of the selfie's background survives.
  const guide = new Float32Array(W * H);
  for (let i = 0; i < guide.length; i += 1) guide[i] = (0.299 * red[i]! + 0.587 * green[i]! + 0.114 * blue[i]!) / 255;
  alpha = guidedFilter(guide, alpha, W, H, 6, 0.0025);
  for (let i = 0; i < alpha.length; i += 1) alpha[i] = smoothstep(0.42, 0.78, alpha[i]!);
  alpha = boxBlur(erode(alpha, W, H), W, H, 1);

  const out = document.createElement('canvas'); out.width = W; out.height = H;
  const ctx = out.getContext('2d')!;
  const image = ctx.createImageData(W, H); const px = image.data;
  const mark = watermarkLayer(W, H);
  for (let i = 0; i < W * H; i += 1) {
    // The white background carries a faint, tiled "Cak Ed Delivery" watermark; the driver and the jacket are drawn over it.
    const wm = mark[i * 4 + 3]! / 255;
    let r = 255 + (mark[i * 4]! - 255) * wm; let g = 255 + (mark[i * 4 + 1]! - 255) * wm; let b = 255 + (mark[i * 4 + 2]! - 255) * wm;
    const a = alpha[i]!;
    if (a > 0) {
      r += (red[i]! - r) * a; g += (green[i]! - g) * a; b += (blue[i]! - b) * a;
      // The collar casts a soft shadow on the driver's own skin next to it.
      const dark = 1 - a * shadow[i]! * 0.4;
      r *= dark; g *= dark; b *= dark;
    }
    const o = i * 4; px[o] = r; px[o + 1] = g; px[o + 2] = b; px[o + 3] = 255;
  }
  ctx.putImageData(image, 0, 0);
  ctx.drawImage(template, 0, 0, W, H);
  return toChest(out);
}

/** The Cak Ed logo, small and many, tilted 45 degrees and staggered row by row, drawn faintly (RGBA pixels; empty without the logo). */
function watermarkLayer(W: number, H: number): Uint8ClampedArray {
  const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H;
  const c = canvas.getContext('2d', { willReadFrequently: true })!;
  if (watermarkImage && watermarkImage.naturalWidth > 0) {
    const w = 74; const h = w * (watermarkImage.naturalHeight / watermarkImage.naturalWidth);
    const stepX = 150; const stepY = 62; const reach = Math.hypot(W, H) / 2 + stepX;
    c.translate(W / 2, H / 2); c.rotate(-Math.PI / 4); c.globalAlpha = 0.11;
    for (let row = 0, y = -reach; y <= reach; row += 1, y += stepY) {
      for (let x = -reach + (row % 2) * (stepX / 2); x <= reach; x += stepX) c.drawImage(watermarkImage, x - w / 2, y - h / 2, w, h);
    }
  }
  return c.getImageData(0, 0, W, H).data;
}

/** The photo is a square (1:1) from just above the head to the chest, centred on the jacket. */
function toChest(full: HTMLCanvasElement): HTMLCanvasElement {
  const width = TEMPLATE.cropRight - TEMPLATE.cropLeft; const height = TEMPLATE.cropBottom - TEMPLATE.cropTop;
  const cropped = document.createElement('canvas'); cropped.width = width; cropped.height = height;
  cropped.getContext('2d')!.drawImage(full, TEMPLATE.cropLeft, TEMPLATE.cropTop, width, height, 0, 0, width, height);
  return cropped;
}

export function canvasToJpeg(canvas: HTMLCanvasElement, quality = 0.86): Promise<string> {
  return Promise.resolve(canvas.toDataURL('image/jpeg', quality));
}
