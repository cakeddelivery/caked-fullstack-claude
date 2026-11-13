import {
  autoHarmony, bottomFade, chinOf, clamp, evaluateSelfie, harmonize, hijabFade, hijabHalfWidth, laplacianVariance, luma, neckHalfWidth, shirtLikeness, similarityFor, smoothstep, TEMPLATE, toTemplate,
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

export function loadTemplate(): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Template Jaket Tidak Dapat Dimuat.'));
    image.src = TEMPLATE.src;
  });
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
 * Places the driver's head and neck above the jacket. The head is scaled and levelled so the eyes land on the reference
 * model's eyes; the neck is a column cut to the collar opening; light is matched by `harmony`; and the collar casts a soft
 * shadow on the neck so the join does not look pasted.
 */
export function composeProfile(source: HTMLCanvasElement, analysis: Analysis, template: HTMLImageElement, harmony: Harmony, options: { hijab?: boolean } = {}): HTMLCanvasElement {
  const { width: W, height: H } = TEMPLATE;
  const hijab = options.hijab === true;
  const face = analysis.face!;
  const sim = similarityFor(face);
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
  const skinTone = analysis.skin ?? { r: 180, g: 140, b: 115 }; const skinSum = skinTone.r + skinTone.g + skinTone.b;
  const skinR = skinTone.r / skinSum; const skinG = skinTone.g / skinSum; const skinLum = luma(skinTone);
  const chinT = toTemplate(sim, chinOf(face)).y;
  for (let ty = 0; ty < H; ty += 1) {
    const hw = hijab ? hijabHalfWidth(ty) : neckHalfWidth(ty, chinT); const fade = hijab ? hijabFade(ty) : bottomFade(ty);
    // The selfie is kept down to the chin and fades out just below it; the neck below is drawn from the driver's own skin tone.
    const chinFade = hijab ? 1 : 1 - smoothstep(chinT + 0.5 * TEMPLATE.ipd, chinT + 0.95 * TEMPLATE.ipd, ty);
    if (fade <= 0 || chinFade <= 0) continue;
    for (let tx = 0; tx < W; tx += 1) {
      const dx = tx - TEMPLATE.eyeX; const dy = ty - TEMPLATE.eyeY;
      const clip = Number.isFinite(hw) ? clamp((hw - Math.abs(dx)) / (hijab ? 4 : 11) + 0.5, 0, 1) : 1;
      if (clip <= 0) continue;
      const sx = sim.eye.x + (cos * dx - sin * dy) / sim.scale; const sy = sim.eye.y + (sin * dx + cos * dy) / sim.scale;
      if (sx < 0 || sy < 0 || sx > sw - 1 || sy > sh - 1) continue;
      const pr = sample(sx, sy, 0); const pg = sample(sx, sy, 1); const pb = sample(sx, sy, 2);
      // Around and below the chin a white or blue collar is dropped so only skin remains next to the jaw.
      const shirt = hijab ? 0 : shirtLikeness(pr, pg, pb, (ty - (chinT - 0.9 * TEMPLATE.ipd)) / TEMPLATE.ipd) * smoothstep(0.45, 0.7, Math.abs(dx) / TEMPLATE.ipd);
      // Below the chin only the driver's own skin is kept (their real neck); clothing of any colour is replaced by the drawn neck.
      let keep = 1 - shirt;
      const below = (ty - (chinT - 0.15 * TEMPLATE.ipd)) / TEMPLATE.ipd;
      if (!hijab && below > 0) {
        const sum = pr + pg + pb + 1; const lr = luma({ r: pr, g: pg, b: pb }) / Math.max(skinLum, 1);
        const chroma = 1 - smoothstep(0.05, 0.11, Math.abs(pr / sum - skinR) + Math.abs(pg / sum - skinG));
        const lit = smoothstep(0.25, 0.45, lr) * (1 - smoothstep(1.08, 1.3, lr));
        keep *= 1 - smoothstep(0, 0.3, below) * (1 - chroma * lit);
      }
      const conf = smoothstep(0.3, 0.72, maskAt(sx, sy)) * keep;
      const i = ty * W + tx; alpha[i] = conf * clip * fade * chinFade;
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

  if (hijab) {
    // Headscarf: the scarf lies over the front of the jacket and no neck is drawn. It casts a soft shadow on the jacket below it.
    const lift = new Float32Array(W * H);
    for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) lift[y * W + x] = alpha[Math.max(0, y - 5) * W + x]!;
    const cast = boxBlur(lift, W, H, 5);
    const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H;
    const context = canvas.getContext('2d')!;
    const picture = context.createImageData(W, H); const data = picture.data;
    for (let i = 0; i < W * H; i += 1) {
      const ja = jacketAlpha[i]!; const a = alpha[i]!;
      let r = 255 + (jacket[i * 4]! - 255) * ja; let g = 255 + (jacket[i * 4 + 1]! - 255) * ja; let b = 255 + (jacket[i * 4 + 2]! - 255) * ja;
      const dark = 1 - ja * (1 - a) * cast[i]! * 0.4;
      r *= dark; g *= dark; b *= dark;
      if (a > 0) { r += (red[i]! - r) * a; g += (green[i]! - g) * a; b += (blue[i]! - b) * a; }
      const o = i * 4; data[o] = r; data[o + 1] = g; data[o + 2] = b; data[o + 3] = 255;
    }
    context.putImageData(picture, 0, 0);
    return toElbows(canvas);
  }

  // Neck base: the driver's own skin tone, shaded under the chin, inside the collar opening. It is narrow under the jaw and
  // widens toward the collar (like a real neck), is darker at its sides and just under the chin, carries a little grain like a
  // photo, and is the only thing shown where the selfie had a shirt there.
  const skin = analysis.skin ?? { r: 180, g: 140, b: 115 };
  const [nr, ng, nb] = harmonize(skin.r * 0.97, skin.g * 0.92, skin.b * 0.88, 0.5, harmony);
  const chinShadow = boxBlur(alpha, W, H, 9);

  const out = document.createElement('canvas'); out.width = W; out.height = H;
  const ctx = out.getContext('2d')!;
  const image = ctx.createImageData(W, H); const px = image.data;
  for (let ty = 0; ty < H; ty += 1) {
    const fromChin = (ty - chinT) / TEMPLATE.ipd;
    // The neck starts behind the jaw (hidden by the face in the middle, in shadow beside it) so its top edge is never seen.
    const neckRow = smoothstep(-1.0, -0.45, fromChin) * bottomFade(ty);
    const neckHalf = (0.52 + 0.42 * smoothstep(-0.1, 0.9, fromChin)) * TEMPLATE.ipd;
    for (let tx = 0; tx < W; tx += 1) {
      const i = ty * W + tx; const dx = Math.abs(tx - TEMPLATE.eyeX);
      const neck = neckRow * clamp((neckHalf - dx) / 10 + 0.5, 0, 1);
      let r = 255; let g = 255; let b = 255;
      if (neck > 0) {
        const side = clamp(dx / neckHalf, 0, 1);
        const above = chinShadow[Math.max(0, ty - 8) * W + tx]!;
        const tone = (0.92 + 0.08 * smoothstep(0, 0.7, fromChin)) * (1 - 0.42 * side * side) * (1 - 0.3 * above);
        const noise = Math.sin(tx * 12.9898 + ty * 78.233) * 43758.5453; const grain = (noise - Math.floor(noise) - 0.5) * 7;
        r += (nr * tone + grain - r) * neck; g += (ng * tone + grain - g) * neck; b += (nb * tone + grain - b) * neck;
      }
      const a = alpha[i]!;
      if (a > 0) { r += (red[i]! - r) * a; g += (green[i]! - g) * a; b += (blue[i]! - b) * a; }
      // The collar casts a soft shadow on whatever skin is next to it.
      const covered = Math.max(a, neck);
      if (covered > 0) {
        const dark = 1 - covered * shadow[i]! * 0.4;
        r *= dark; g *= dark; b *= dark;
      }
      const o = i * 4; px[o] = r; px[o + 1] = g; px[o + 2] = b; px[o + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  ctx.drawImage(template, 0, 0, W, H);
  return toElbows(out);
}

/** The photo ends at the elbows: only the rows from just above the head to the elbow are kept. */
function toElbows(full: HTMLCanvasElement): HTMLCanvasElement {
  const height = TEMPLATE.cropBottom - TEMPLATE.cropTop;
  const cropped = document.createElement('canvas'); cropped.width = full.width; cropped.height = height;
  cropped.getContext('2d')!.drawImage(full, 0, TEMPLATE.cropTop, full.width, height, 0, 0, full.width, height);
  return cropped;
}

export function canvasToJpeg(canvas: HTMLCanvasElement, quality = 0.86): Promise<string> {
  return Promise.resolve(canvas.toDataURL('image/jpeg', quality));
}
