import { describe, expect, it } from 'vitest';
import {
  autoHarmony, bottomFade, chinOf, evaluateSelfie, harmonize, hijabHalfWidth, laplacianVariance, neckHalfWidth, shirtLikeness, similarityFor, TEMPLATE, toTemplate, withSliders, worstLevel,
  type FaceGeometry, type SelfieStats,
} from '../src/web/ui/profile-photo-logic.js';

const face = (over: Partial<FaceGeometry> = {}): FaceGeometry => ({
  rightEye: { x: 400, y: 500 }, leftEye: { x: 520, y: 500 }, nose: { x: 460, y: 580 }, mouth: { x: 460, y: 640 }, rightEar: { x: 340, y: 520 }, leftEar: { x: 580, y: 520 },
  box: { x: 290, y: 330, w: 360, h: 380 }, ...over,
});
const stats = (over: Partial<SelfieStats> = {}): SelfieStats => ({ faceLum: 140, leftLum: 140, rightLum: 140, bgLum: 150, clipped: 0, sharpness: 80, headTouchesTop: 0, ...over });
const check = (checks: ReturnType<typeof evaluateSelfie>, id: string) => checks.find((item) => item.id === id)?.level;

describe('head placement', () => {
  it('puts the driver eyes exactly on the jacket model eyes, level and the same distance apart', () => {
    const sim = similarityFor(face());
    const right = toTemplate(sim, { x: 400, y: 500 }); const left = toTemplate(sim, { x: 520, y: 500 });
    expect((right.x + left.x) / 2).toBeCloseTo(TEMPLATE.eyeX, 5);
    expect((right.y + left.y) / 2).toBeCloseTo(TEMPLATE.eyeY, 5);
    expect(left.x - right.x).toBeCloseTo(TEMPLATE.ipd, 5);
    expect(left.y).toBeCloseTo(right.y, 5);
  });

  it('levels a tilted head', () => {
    const tilted = face({ rightEye: { x: 400, y: 480 }, leftEye: { x: 520, y: 530 } });
    const sim = similarityFor(tilted);
    const right = toTemplate(sim, tilted.rightEye); const left = toTemplate(sim, tilted.leftEye);
    expect(left.y).toBeCloseTo(right.y, 5);
    expect(Math.hypot(left.x - right.x, left.y - right.y)).toBeCloseTo(TEMPLATE.ipd, 5);
  });

  it('stands the whole face upright when asked to follow the eyes-to-mouth line', () => {
    const leaning = face({ rightEye: { x: 400, y: 500 }, leftEye: { x: 520, y: 500 }, mouth: { x: 490, y: 600 } });
    const eyesOnly = similarityFor(leaning);
    const upright = similarityFor(leaning, 1, 1);
    expect(eyesOnly.angle).toBeCloseTo(0, 5);
    expect(upright.angle).not.toBeCloseTo(0, 2);
    const mouth = toTemplate(upright, leaning.mouth);
    expect(mouth.x).toBeCloseTo(TEMPLATE.eyeX, 3);
  });

  it('keeps the whole face but only a neck-wide column below the jaw, and nothing under the placket', () => {
    expect(neckHalfWidth(TEMPLATE.eyeY)).toBe(Infinity);
    expect(neckHalfWidth(TEMPLATE.eyeY + 2.6 * TEMPLATE.ipd)).toBeLessThan(TEMPLATE.ipd);
    expect(bottomFade(TEMPLATE.eyeY)).toBe(1);
    expect(bottomFade(TEMPLATE.eyeY + 3 * TEMPLATE.ipd)).toBe(0);
  });

  it('keeps the jaw whole and drops a white or blue collar beside the chin', () => {
    const chin = TEMPLATE.eyeY + 1.75 * TEMPLATE.ipd;
    // the jaw one third of the way to the chin is never clipped to a neck, the neck below the chin is
    expect(neckHalfWidth(chin - 0.5 * TEMPLATE.ipd, chin)).toBeGreaterThan(0.9 * TEMPLATE.ipd);
    expect(neckHalfWidth(chin + 0.8 * TEMPLATE.ipd, chin)).toBeLessThan(0.8 * TEMPLATE.ipd);
    expect(shirtLikeness(245, 245, 240, 0.5)).toBeGreaterThan(0.9);
    expect(shirtLikeness(150, 190, 230, 0.5)).toBeGreaterThan(0.9);
    expect(shirtLikeness(200, 150, 120, 0.5)).toBeLessThan(0.1);
    expect(shirtLikeness(245, 245, 240, -0.2)).toBe(0);
  });

  it('keeps a headscarf within the collar opening so the jacket overlay can cover it', () => {
    expect(hijabHalfWidth(TEMPLATE.eyeY)).toBe(Infinity);
    const chin = hijabHalfWidth(TEMPLATE.eyeY + 1.7 * TEMPLATE.ipd);
    const chest = hijabHalfWidth(TEMPLATE.eyeY + 3.2 * TEMPLATE.ipd);
    expect(chest).toBeGreaterThan(chin);
    expect(chest).toBeLessThanOrEqual(1.5 * TEMPLATE.ipd + 0.001);
  });

  it('takes the chin from the bottom of the face box', () => {
    expect(chinOf(face())).toEqual({ x: 460, y: 710 });
  });
});

describe('selfie checks', () => {
  const run = (f: FaceGeometry | null, s: SelfieStats | null, faces = f ? 1 : 0, width = 960) => evaluateSelfie({ width, height: 1280, faces, face: f, stats: s });

  it('accepts a good selfie', () => {
    const checks = run(face(), stats());
    expect(worstLevel(checks)).toBe('ok');
  });

  it('blocks when there is no face or more than one', () => {
    expect(worstLevel(run(null, null))).toBe('block');
    expect(worstLevel(run(face(), stats(), 2))).toBe('block');
  });

  it('flags a face that is too far, too close, tilted or turned', () => {
    expect(check(run(face({ box: { x: 400, y: 400, w: 150, h: 200 } }), stats()), 'size')).toBe('block');
    expect(check(run(face({ box: { x: 400, y: 400, w: 260, h: 300 } }), stats()), 'size')).toBe('warn');
    expect(check(run(face({ box: { x: 20, y: 100, w: 900, h: 900 } }), stats()), 'size')).toBe('block');
    expect(check(run(face({ leftEye: { x: 520, y: 600 } }), stats()), 'roll')).toBe('block');
    expect(check(run(face({ nose: { x: 520, y: 580 } }), stats()), 'yaw')).toBe('block');
  });

  it('flags dark, glaring, back-lit, side-lit and blurry photos', () => {
    expect(check(run(face(), stats({ faceLum: 40 })), 'light')).toBe('block');
    expect(check(run(face(), stats({ faceLum: 245 })), 'light')).toBe('block');
    expect(check(run(face(), stats({ faceLum: 90, bgLum: 230 })), 'light')).toBe('block');
    expect(check(run(face(), stats({ faceLum: 75 })), 'light')).toBe('warn');
    expect(check(run(face(), stats({ leftLum: 60, rightLum: 150 })), 'side')).toBe('block');
    expect(check(run(face(), stats({ leftLum: 100, rightLum: 150 })), 'side')).toBe('warn');
    expect(check(run(face(), stats({ sharpness: 3 })), 'sharp')).toBe('block');
    expect(check(run(face(), stats({ sharpness: 12 })), 'sharp')).toBe('warn');
  });

  it('measures blur with the variance of the Laplacian', () => {
    const flat = new Float32Array(64 * 64).fill(120);
    const sharp = new Float32Array(64 * 64).map((_, i) => ((i + Math.floor(i / 64)) % 2 ? 255 : 0));
    expect(laplacianVariance(flat, 64, 64)).toBe(0);
    expect(laplacianVariance(sharp, 64, 64)).toBeGreaterThan(1000);
  });
});

describe('light matching', () => {
  const skin = { r: 190, g: 145, b: 115 };

  it('leaves a well lit face with normal colour almost untouched', () => {
    const harmony = autoHarmony(skin, 150, 150);
    expect(harmony.gain).toBe(1);
    expect(harmony.red).toBeCloseTo(1, 1);
    expect(harmony.left).toBeCloseTo(1, 5);
  });

  it('brightens an under-exposed face and calms an over-exposed one, within limits', () => {
    expect(autoHarmony({ r: 70, g: 52, b: 42 }, 55, 55).gain).toBeGreaterThan(1.3);
    expect(autoHarmony({ r: 70, g: 52, b: 42 }, 55, 55).gain).toBeLessThanOrEqual(1.45);
    expect(autoHarmony({ r: 250, g: 200, b: 175 }, 215, 215).gain).toBeLessThan(1);
    expect(autoHarmony({ r: 250, g: 200, b: 175 }, 215, 215).gain).toBeGreaterThanOrEqual(0.75);
  });

  it('evens out light from one side', () => {
    const harmony = autoHarmony(skin, 90, 150);
    expect(harmony.left).toBeGreaterThan(1);
    expect(harmony.right).toBeLessThan(1);
  });

  it('applies the manual sliders on top and never leaves 0-255', () => {
    const base = autoHarmony(skin, 150, 150);
    expect(withSliders(base, 1, 0).gain).toBeGreaterThan(base.gain);
    expect(withSliders(base, -1, 0).gain).toBeLessThan(base.gain);
    expect(withSliders(base, 0, 1).red).toBeGreaterThan(base.red);
    const [r, g, b] = harmonize(250, 250, 250, 0.5, withSliders(base, 1, 1));
    expect(Math.max(r, g, b)).toBeLessThanOrEqual(255);
    expect(Math.min(r, g, b)).toBeGreaterThanOrEqual(0);
  });
});
