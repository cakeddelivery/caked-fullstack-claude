/** Mirrors DRESSCODE_FULL_PERCENT in src/modules/insights/rating-score.ts (Owner decision, 28 Sep 2026). */
export const JACKET_PERCENT = 40;
export const wearsJacket = (percent: number): boolean => percent >= JACKET_PERCENT;

/**
 * The check-in photo proves face and jacket (Cak Ed, 22 Des 2026). JACKET: may be sent. RETAKE: no jacket seen, take another photo.
 * MARKED: still none on the second photo (or it could not be measured), so it may be sent and Admin sees "Tanpa Jaket": the detector can be wrong in the dark.
 */
export function createJacketCheck(): { judge: (percent: number | null) => 'JACKET' | 'RETAKE' | 'MARKED' } {
  let missed = 0;
  return {
    judge(percent) {
      if (percent === null) return 'MARKED';
      if (wearsJacket(percent)) return 'JACKET';
      missed += 1;
      return missed >= 2 ? 'MARKED' : 'RETAKE';
    },
  };
}
