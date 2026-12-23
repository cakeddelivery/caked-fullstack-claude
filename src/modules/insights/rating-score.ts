// Rating Driver (3 Faktor): the Skor Gabungan from 0 to 5 that a driver sees in Rating Saya and Admin in Rating Driver > Skor Driver.
// Penilaian Pelanggan 40, Performa 35, Profesionalitas 25; the Owner sets the shares and the targets in Pengaturan Rating. It is a mirror only:
// dispatch, Gacor, the monthly reward and the customer's driver list go by modules/ratings/quality.ts.
// Pure rules without the database (audit 23 Des 2026):
//  - Penilaian Pelanggan is the very number customers see, so a driver never has two customer ratings.
//  - A target grows with the days that have passed. A day that is still running can add to the score but never lower it.
//  - A part without data is left out and the others share its weight; a made-up middle value used to pull the score down.
import { shiftBusinessDate } from '../../shared/time.js';

/** Finished orders a driver needs before a score is shown (Owner, 6 Okt 2026). */
export const RATING_MIN_ORDERS = 50;
/** Finished days before a score is shown. A week holds the weekly day off, so one free day does not read as a missed target. */
export const RATING_MIN_DAYS = 7;

/** Purple share of the check-in photo that counts as "wearing the jacket" (Owner decision, 28 Sep 2026; since 20 Okt 2026
 * the photo is a plain yes/no against this threshold, not a proportional score). */
export const DRESSCODE_FULL_PERCENT = 40;
/** The jacket score looks at the last 14 days of check-in photos and needs at least 7 measured days before it counts (Owner approved 20 Okt 2026). */
export const DRESSCODE_WINDOW_DAYS = 14;
export const DRESSCODE_MIN_DAYS = 7;

/** How a factor is divided over its parts, in percent. */
export const PERFORMANCE_SHARES = { ON_BID: 40, ORDERS: 35, REWARD: 25 } as const;
export const PROFESSIONAL_SHARES = { JACKET: 50, ATTENDANCE: 25, COMPLETION: 25 } as const;

export type ScoreConfig = { periodDays: number; weightCustomer: number; weightPerformance: number; weightProfessional: number; targetOnBidDays: number; targetOrders: number };

/** What a driver did inside the score window (see scoreWindow). */
export type ScoreFigures = {
  /** The smoothed rating customers see; it starts at 4,5 while nobody has rated the driver. */
  customerAverage: number;
  closedDays: number;
  onBidDays: number;
  /** Finished ON BID days on which the driver could earn the daily reward; 0 in Training, which earns none. */
  rewardBase: number;
  rewardDays: number;
  orders: number;
  /** Cancellations held against the driver (modules/ratings/driver-orders.ts). */
  cancelled: number;
  attendanceDays: number;
  attendanceComplete: number;
  jacketMeasured: number;
  jacketDays: number;
  lifetimeOrders: number;
};

export type ScorePartCode = keyof typeof PERFORMANCE_SHARES | keyof typeof PROFESSIONAL_SHARES;
/** One part of a factor: `share` is its percentage inside the factor, `value` of `target` is what happened, `score` 0-5 (null = no data yet, left out). */
export type ScorePart = { code: ScorePartCode; share: number; value: number; target: number; score: number | null };
export type ScoreStatus = 'READY' | 'FEW_ORDERS' | 'STARTING' | 'NO_ACTIVITY';
export type DriverScore = { status: ScoreStatus; score: number | null; customer: number | null; performance: number | null; professional: number | null; parts: { performance: ScorePart[]; professional: ScorePart[] } };

const round1 = (value: number): number => Math.round(value * 10) / 10;

const part = (code: ScorePartCode, share: number, value: number, target: number, known = target > 0): ScorePart => ({ code, share, value, target, score: known ? Math.min(1, value / target) * 5 : null });

/** Weighted average of the parts that have a value; null when none has. */
function weigh(parts: readonly { share: number; score: number | null }[]): number | null {
  const known = parts.filter((item): item is { share: number; score: number } => item.score !== null && item.share > 0);
  const total = known.reduce((sum, item) => sum + item.share, 0);
  return total > 0 ? known.reduce((sum, item) => sum + item.share * item.score, 0) / total : null;
}

/** First business day that counts for a driver, and the finished days from there up to yesterday. */
export function scoreWindow(input: { today: string; periodDays: number; feesStart: string | null; joined: string; firstOnBid: string | null }): { from: string; closedDays: number } {
  const periodStart = shiftBusinessDate(input.today, -input.periodDays);
  // A driver who joined inside the period is measured from the first ON BID day; everyone from the official start (reset) at the earliest.
  const started = input.joined > periodStart ? input.firstOnBid ?? input.joined : periodStart;
  const from = [periodStart, started, input.feesStart ?? periodStart].reduce((latest, day) => (day > latest ? day : latest));
  const closedDays = Math.round((Date.parse(input.today) - Date.parse(from)) / 86_400_000);
  return { from, closedDays: Math.max(0, closedDays) };
}

export function scoreDriver(figures: ScoreFigures, config: ScoreConfig): DriverScore {
  const elapsed = Math.min(1, figures.closedDays / config.periodDays);
  const target = (full: number): number => Math.max(1, Math.round(full * elapsed));
  const performanceParts = [
    part('ON_BID', PERFORMANCE_SHARES.ON_BID, figures.onBidDays, target(config.targetOnBidDays)),
    part('ORDERS', PERFORMANCE_SHARES.ORDERS, figures.orders, target(config.targetOrders)),
    part('REWARD', PERFORMANCE_SHARES.REWARD, figures.rewardDays, figures.rewardBase),
  ];
  const professionalParts = [
    part('JACKET', PROFESSIONAL_SHARES.JACKET, figures.jacketDays, figures.jacketMeasured, figures.jacketMeasured >= DRESSCODE_MIN_DAYS),
    part('ATTENDANCE', PROFESSIONAL_SHARES.ATTENDANCE, figures.attendanceComplete, figures.attendanceDays),
    part('COMPLETION', PROFESSIONAL_SHARES.COMPLETION, figures.orders, figures.orders + figures.cancelled),
  ];
  const shown = (items: ScorePart[]): ScorePart[] => items.map((item) => ({ ...item, score: item.score === null ? null : round1(item.score) }));
  const parts = { performance: shown(performanceParts), professional: shown(professionalParts) };
  const active = figures.onBidDays + figures.orders + figures.cancelled + figures.attendanceDays + figures.jacketMeasured > 0;
  const status: ScoreStatus = figures.lifetimeOrders < RATING_MIN_ORDERS ? 'FEW_ORDERS' : figures.closedDays < RATING_MIN_DAYS ? 'STARTING' : active ? 'READY' : 'NO_ACTIVITY';
  if (status !== 'READY') return { status, score: null, customer: null, performance: null, professional: null, parts };
  const performance = weigh(performanceParts);
  const professional = weigh(professionalParts);
  const score = weigh([{ share: config.weightCustomer, score: figures.customerAverage }, { share: config.weightPerformance, score: performance }, { share: config.weightProfessional, score: professional }]);
  return { status, score: score === null ? null : round1(score), customer: figures.customerAverage, performance: performance === null ? null : round1(performance), professional: professional === null ? null : round1(professional), parts };
}
