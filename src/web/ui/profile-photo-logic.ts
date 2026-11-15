/**
 * Pure rules of the "Foto Profil Berjaket" feature, free of browser APIs so they can be tested on their own.
 * The driver takes a selfie; the phone checks it, cuts out the head and neck, and places them above the Cak Ed
 * jacket template (public/brand/jaket-template.png, cut from the Owner's reference photo).
 */

/** The jacket template. Coordinates are in template pixels (640 x 840); `ipd` is the distance between the pupils of the reference model. */
export const TEMPLATE = {
  src: '/brand/jaket-template.png',
  /** The faint logo tiled over the white background. */
  watermarkSrc: '/brand/watermark-cak-ed.png',
  width: 640,
  height: 840,
  /** Midpoint between the eyes of the reference model, where the driver's eyes are anchored. */
  eyeX: 312.3,
  eyeY: 258.3,
  ipd: 72.8,
  /** Where the collar window ends (below this the placket covers everything). Measured in multiples of `ipd` below the eyes. */
  placketIpd: 2.35,
  /** The finished photo shows the person from the top of the head down to the chest, just under the logo patch (Owner, 13 Nov 2026 elbows, changed to chest on 15 Nov 2026): these are the rows of the template that are kept. */
  cropTop: 70,
  cropBottom: 570,
  /** The photo is square (1:1, Owner 15 Nov 2026): columns kept, centred on the model's axis. */
  cropLeft: 62,
  cropRight: 562,
} as const;

export type Point = { x: number; y: number };
export type FaceGeometry = { rightEye: Point; leftEye: Point; nose: Point; mouth: Point; rightEar: Point; leftEar: Point; box: { x: number; y: number; w: number; h: number } };
export type Level = 'ok' | 'warn' | 'block';
export type Check = { id: string; level: Level; label: string; hint: string };

export type SelfieStats = {
  /** Mean brightness (0-255) of the middle of the face, of its left and right halves, and of the background ring around the head. */
  faceLum: number; leftLum: number; rightLum: number; bgLum: number;
  /** Share (0-1) of face pixels that are almost white. */
  clipped: number;
  /** Variance of the Laplacian over the face, sampled at 128 px wide. */
  sharpness: number;
  /** Share (0-1) of the person mask that touches the top edge of the photo. */
  headTouchesTop: number;
};

export const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));
export const smoothstep = (edge0: number, edge1: number, value: number): number => {
  const t = clamp((value - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
};

/** Eyes sorted so `left` is the one with the smaller x in the image (the subject's right eye). */
export function eyePair(face: Pick<FaceGeometry, 'rightEye' | 'leftEye'>): { a: Point; b: Point } {
  return face.rightEye.x <= face.leftEye.x ? { a: face.rightEye, b: face.leftEye } : { a: face.leftEye, b: face.rightEye };
}

export type Similarity = { scale: number; angle: number; eye: Point; ipd: number };

/**
 * Scale and rotation that put the driver's eyes where the reference model's eyes are, the same distance apart. With
 * `axisWeight` above 0 the rotation also takes the line from the eyes to the mouth into account, so the whole face, not just
 * the eye line, stands upright above the jacket (0 = eyes exactly level, 1 = the eyes-to-mouth line exactly vertical).
 */
export function similarityFor(face: Pick<FaceGeometry, 'rightEye' | 'leftEye'> & Partial<Pick<FaceGeometry, 'mouth'>>, maxScaleDown = 1, axisWeight = 0): Similarity {
  const { a, b } = eyePair(face);
  const ipd = Math.hypot(b.x - a.x, b.y - a.y);
  const eyeAngle = Math.atan2(b.y - a.y, b.x - a.x);
  const eye = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  let angle = eyeAngle;
  if (axisWeight > 0 && face.mouth && face.mouth.y - eye.y > ipd * 0.3) {
    const axisAngle = Math.atan2(-(face.mouth.x - eye.x), face.mouth.y - eye.y);
    angle = eyeAngle + axisWeight * clamp(axisAngle - eyeAngle, -0.35, 0.35);
  }
  return { scale: (TEMPLATE.ipd / Math.max(ipd, 1)) * maxScaleDown, angle, eye, ipd };
}

/** Where a point of the selfie lands in the template (the inverse of the mapping `composeProfile` samples with). */
export function toTemplate(sim: Similarity, point: Point): Point {
  const dx = point.x - sim.eye.x; const dy = point.y - sim.eye.y;
  const cos = Math.cos(sim.angle); const sin = Math.sin(sim.angle);
  return { x: TEMPLATE.eyeX + sim.scale * (cos * dx + sin * dy), y: TEMPLATE.eyeY + sim.scale * (-sin * dx + cos * dy) };
}

/** The chin: the detector's face box ends at the chin (about 1.7 eye distances below the eyes), the mouth gives the horizontal position. */
export function chinOf(face: Pick<FaceGeometry, 'mouth' | 'box'>): Point {
  return { x: face.mouth.x, y: face.box.y + face.box.h };
}

/**
 * Half the width (in template pixels) the head layer may have at template row `y`. Above the chin the whole face is kept;
 * below it only a neck-wide column is, so the selfie's own shoulders and clothes never show next to the collar.
 */
export function neckHalfWidth(y: number, chinY: number = TEMPLATE.eyeY + 1.75 * TEMPLATE.ipd): number {
  // Down from mid-face the head layer follows an ellipse around the face (so the jaw and ears are never cut), and below the
  // chin it is only as wide as a neck. Shoulders and collars of the selfie therefore never show beside the chin.
  const top = TEMPLATE.eyeY + 0.7 * TEMPLATE.ipd;
  if (y <= top) return Infinity;
  const t = (y - top) / Math.max(chinY + 0.2 * TEMPLATE.ipd - top, 1);
  const ellipse = t < 1 ? 1.4 * TEMPLATE.ipd * Math.sqrt(1 - t * t) + 0.12 * TEMPLATE.ipd : 0;
  return Math.max(ellipse, 0.76 * TEMPLATE.ipd);
}

/**
 * How much a pixel below the mouth looks like a white or blue shirt rather than skin (0 = skin, 1 = shirt); used to drop
 * a collar that sits right beside the chin. Skin is clearly more saturated and warmer than white or blue cloth.
 */
export function shirtLikeness(r: number, g: number, b: number, rowsBelowMouth: number): number {
  const max = Math.max(r, g, b, 1); const sat = (max - Math.min(r, g, b)) / max;
  const lum = 0.299 * r + 0.587 * g + 0.114 * b;
  const white = smoothstep(0.26, 0.14, sat) * smoothstep(110, 165, lum);
  const blue = smoothstep(0.98, 1.2, b / Math.max(r, 1));
  return Math.max(white, blue) * smoothstep(0, 0.15, rowsBelowMouth);
}

/**
 * Headscarf mode: half the width the scarf may have at template row `y`. The scarf lies behind the jacket, so it only has to
 * reach the collar opening (about 1.5 eye distances each side); the jacket overlay hides whatever lies beyond.
 */
export function hijabHalfWidth(y: number): number {
  const below = (y - TEMPLATE.eyeY) / TEMPLATE.ipd;
  if (below <= 0.8) return Infinity;
  return (1.25 + 0.25 * smoothstep(1.2, 3.2, below)) * TEMPLATE.ipd;
}

/** 1 above the collar, fading to 0 just inside the placket so nothing of the selfie's chest remains. */
export function bottomFade(y: number): number {
  const below = (y - TEMPLATE.eyeY) / TEMPLATE.ipd;
  return 1 - smoothstep(TEMPLATE.placketIpd - 0.05, TEMPLATE.placketIpd + 0.25, below);
}

// ---- Selfie checks -------------------------------------------------------------------------------------------------

export function evaluateSelfie(input: { width: number; height: number; faces: number; face: FaceGeometry | null; stats: SelfieStats | null }): Check[] {
  const checks: Check[] = [];
  const add = (id: string, level: Level, label: string, hint: string): void => { checks.push({ id, level, label, hint }); };
  if (input.faces === 0 || !input.face || !input.stats) {
    add('face', 'block', 'Wajah Tidak Terdeteksi', 'Hadapkan Wajah Ke Kamera Depan, Lepas Helm, Masker, Dan Kacamata Hitam, Lalu Ulangi.');
    return checks;
  }
  if (input.faces > 1) { add('face', 'block', 'Terdeteksi Lebih Dari Satu Wajah', 'Pastikan Hanya Wajah Anda Yang Ada Di Bingkai.'); return checks; }
  add('face', 'ok', 'Wajah Terdeteksi', '');
  const { face, stats } = input;
  const { a, b } = eyePair(face);
  const ipd = Math.hypot(b.x - a.x, b.y - a.y);

  const share = face.box.w / input.width;
  if (share < 0.22) add('size', 'block', 'Wajah Terlalu Jauh', 'Dekatkan Wajah Sampai Mengisi Bingkai Oval.');
  else if (share < 0.3) add('size', 'warn', 'Wajah Agak Jauh', 'Dekatkan Sedikit Agar Wajah Lebih Jelas.');
  else if (share > 0.85) add('size', 'block', 'Wajah Terlalu Dekat', 'Jauhkan HP Sedikit, Kepala Dan Leher Harus Terlihat.');
  else if (share > 0.7) add('size', 'warn', 'Wajah Agak Dekat', 'Jauhkan HP Sedikit Agar Leher Ikut Terlihat.');
  else add('size', 'ok', 'Jarak Pas', '');

  const roll = Math.abs((Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI);
  if (roll > 22) add('roll', 'block', 'Kepala Terlalu Miring', 'Tegakkan Kepala Dan Pegang HP Lurus.');
  else if (roll > 10) add('roll', 'warn', 'Kepala Agak Miring', 'Tegakkan Kepala Agar Hasil Lebih Rapi.');
  else add('roll', 'ok', 'Kepala Tegak', '');

  const eyeMidX = (a.x + b.x) / 2;
  const yaw = Math.abs(face.nose.x - eyeMidX) / Math.max(ipd, 1);
  if (yaw > 0.4) add('yaw', 'block', 'Wajah Menoleh', 'Hadap Lurus Ke Kamera, Pandangan Mata Ke Lensa.');
  else if (yaw > 0.22) add('yaw', 'warn', 'Wajah Agak Menoleh', 'Hadap Lurus Ke Kamera Dan Lihat Ke Lensa.');
  else add('yaw', 'ok', 'Menghadap Kamera', '');

  if (stats.faceLum < 55) add('light', 'block', 'Terlalu Gelap', 'Cari Tempat Terang, Hadapkan Wajah Ke Sumber Cahaya.');
  else if (stats.faceLum > 235) add('light', 'block', 'Terlalu Silau', 'Mundur Dari Cahaya Langsung Atau Pindah Ke Tempat Teduh.');
  else if (stats.bgLum > 0 && stats.faceLum / stats.bgLum < 0.45) add('light', 'block', 'Cahaya Dari Belakang', 'Balikkan Badan Agar Cahaya Jatuh Di Wajah, Bukan Di Belakang Kepala.');
  else if (stats.faceLum < 85) add('light', 'warn', 'Agak Gelap', 'Cahaya Akan Disesuaikan Otomatis, Tapi Lebih Baik Cari Tempat Lebih Terang.');
  else if (stats.faceLum > 205 || stats.clipped > 0.08) add('light', 'warn', 'Agak Silau', 'Hindari Cahaya Langsung Di Wajah.');
  else if (stats.bgLum > 0 && stats.faceLum / stats.bgLum < 0.6) add('light', 'warn', 'Cahaya Agak Dari Belakang', 'Hadapkan Wajah Ke Sumber Cahaya.');
  else add('light', 'ok', 'Cahaya Cukup', '');

  const side = Math.abs(stats.leftLum - stats.rightLum) / Math.max(stats.leftLum, stats.rightLum, 1);
  if (side > 0.5) add('side', 'block', 'Cahaya Hanya Dari Samping', 'Hadapkan Wajah Ke Cahaya Agar Kedua Sisi Wajah Sama Terang.');
  else if (side > 0.3) add('side', 'warn', 'Cahaya Dari Samping', 'Putar Badan Sedikit Ke Arah Cahaya, Kedua Sisi Wajah Akan Diseimbangkan Otomatis.');
  else add('side', 'ok', 'Cahaya Merata', '');

  if (stats.sharpness < 8) add('sharp', 'block', 'Foto Buram', 'Tahan HP Dengan Dua Tangan Dan Tunggu Fokus.');
  else if (stats.sharpness < 20) add('sharp', 'warn', 'Foto Agak Buram', 'Tahan HP Lebih Stabil Atau Bersihkan Lensa.');
  else add('sharp', 'ok', 'Foto Tajam', '');

  if (stats.headTouchesTop > 0.02) add('headroom', 'warn', 'Kepala Terpotong Di Atas', 'Turunkan HP Sedikit Agar Seluruh Rambut Masuk Bingkai.');
  return checks;
}

export const worstLevel = (checks: readonly Check[]): Level => (checks.some((c) => c.level === 'block') ? 'block' : checks.some((c) => c.level === 'warn') ? 'warn' : 'ok');

/** Variance of the Laplacian of a grayscale image: a standard blur measure (low = soft). */
export function laplacianVariance(gray: ArrayLike<number>, width: number, height: number): number {
  let sum = 0; let sumSq = 0; let n = 0;
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const i = y * width + x;
      const value = 4 * gray[i]! - gray[i - 1]! - gray[i + 1]! - gray[i - width]! - gray[i + width]!;
      sum += value; sumSq += value * value; n += 1;
    }
  }
  if (!n) return 0;
  const mean = sum / n;
  return sumSq / n - mean * mean;
}

// ---- Light matching ------------------------------------------------------------------------------------------------

export type Tone = { r: number; g: number; b: number };
export type Harmony = {
  /** Multiplier on brightness (1 = unchanged). */
  gain: number;
  /** Multipliers on red and blue to pull an indoor yellow or bluish cast back toward normal skin colour. */
  red: number; blue: number;
  /** Brightness multipliers for the left and right of the face, evening out light that comes from one side. */
  left: number; right: number;
};

export const luma = (tone: Tone): number => 0.299 * tone.r + 0.587 * tone.g + 0.114 * tone.b;

/**
 * The automatic light match. A face lit like the jacket (soft, from the front, normal colour) is left almost untouched,
 * so darker and lighter skin keep their own tone. It only pulls a face back when it is under- or over-exposed, tilted
 * toward a colour cast, or lit from one side; each correction is capped so the result never looks repainted.
 */
export function autoHarmony(skin: Tone, leftLum: number, rightLum: number): Harmony {
  const lum = luma(skin);
  let gain = 1;
  if (lum < 105) gain = clamp(105 / Math.max(lum, 1), 1, 1.45);
  else if (lum > 185) gain = clamp(185 / lum, 0.75, 1);
  // Healthy skin has green about 74-84 % and blue about 56-72 % of red. Outside that band, nudge toward it.
  const gr = skin.g / Math.max(skin.r, 1);
  const br = skin.b / Math.max(skin.r, 1);
  const green = clamp(gr < 0.74 ? 0.74 / gr : gr > 0.84 ? 0.84 / gr : 1, 0.82, 1.2);
  const blueTarget = clamp(br < 0.56 ? 0.56 / br : br > 0.72 ? 0.72 / br : 1, 0.8, 1.25);
  const mean = (leftLum + rightLum) / 2;
  const left = clamp(Math.pow(mean / Math.max(leftLum, 1), 0.6), 0.85, 1.2);
  const right = clamp(Math.pow(mean / Math.max(rightLum, 1), 0.6), 0.85, 1.2);
  // Green is the reference channel; scaling red down by the same factor as green is up keeps hue while evening the cast.
  return { gain, red: 1 / green, blue: blueTarget / green, left, right };
}

/** Driver's manual sliders, each -1..+1, applied on top of the automatic match. */
export function withSliders(base: Harmony, bright: number, warm: number): Harmony {
  return { ...base, gain: base.gain * Math.pow(1.28, clamp(bright, -1, 1)), red: base.red * (1 + 0.08 * clamp(warm, -1, 1)), blue: base.blue * (1 - 0.1 * clamp(warm, -1, 1)) };
}

/** Skin pixel after the match; `side` is 0 at the far left of the face and 1 at the far right. */
export function harmonize(r: number, g: number, b: number, side: number, h: Harmony): [number, number, number] {
  const g2 = h.gain * (h.left + (h.right - h.left) * clamp(side, 0, 1));
  return [clamp(r * g2 * h.red, 0, 255), clamp(g * g2, 0, 255), clamp(b * g2 * h.blue, 0, 255)];
}
