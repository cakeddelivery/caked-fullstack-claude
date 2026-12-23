import { dateOnly, dateShort } from './format.js';

export const PART_LABEL = { ON_BID: 'ON BID', ORDERS: 'Order Selesai', REWARD: 'Hari Reward', JACKET: 'Jaket', ATTENDANCE: 'Absensi Lengkap', COMPLETION: 'Order Tidak Dibatalkan' } as const;
/** One part of a factor of the Rating Driver, as the server sends it (modules/insights/rating-score.ts); `score: null` = no data yet, not counted. */
export type ScorePart = { code: keyof typeof PART_LABEL; share: number; value: number; target: number; score: number | null };
/** The rating a customer sees of a driver. */
export type CustomerView = { is_new: boolean; average: number | null; count: number };
/** Rating Driver (3 Faktor): the same answer for the driver's own popup and for a row of the Admin list. */
export type ScoreView = {
  status: 'READY' | 'FEW_ORDERS' | 'STARTING' | 'NO_ACTIVITY'; score: number | null; customer: number | null; performance: number | null; professional: number | null;
  weights: { customer: number; performance: number; professional: number }; parts: { performance: ScorePart[]; professional: ScorePart[] };
  period_days: number; window: { from: string; to: string; days: number }; starts_on: string; min_orders: number; lifetime_orders: number; customer_view: CustomerView;
};

/** 4.52 -> "4,5". */
export const scoreText = (value: number): string => value.toFixed(1).replace('.', ',');

/** The words under a driver's name in Pilih Driver, also shown to the driver and Admin so that all three read the same. */
export function customerRating(view: CustomerView): { rated: boolean; text: string } {
  if (view.is_new) return { rated: false, text: 'Driver Baru' };
  return view.average === null ? { rated: false, text: 'Belum Ada Penilaian' } : { rated: true, text: scoreText(view.average) + ' (' + view.count + ')' };
}

/** Name of a part and what the driver reached in it. */
export function partLine(part: ScorePart): [label: string, value: string] {
  const reached = part.value + ' Dari ' + part.target;
  const value = (): string => {
    if (part.code === 'ON_BID') return part.value + ' Hari (Target ' + part.target + ')';
    if (part.code === 'ORDERS') return part.value + ' (Target ' + part.target + ')';
    if (part.score === null) return part.code === 'JACKET' ? 'Dihitung Setelah 7 Foto (Baru ' + part.target + ')' : part.code === 'REWARD' ? 'Tidak Dihitung' : 'Belum Ada';
    return part.code === 'COMPLETION' ? reached : reached + ' Hari';
  };
  return [PART_LABEL[part.code], value()];
}

/** Why there is no score yet, as a sentence and as a short table cell; null when there is one. */
export function scoreWait(view: ScoreView): { long: string; short: string } | null {
  switch (view.status) {
    case 'READY': return null;
    case 'FEW_ORDERS': return { long: 'Skor Muncul Setelah ' + view.min_orders + ' Order Selesai. Sekarang Baru ' + view.lifetime_orders + ' Order.', short: view.lifetime_orders + ' Dari ' + view.min_orders + ' Order' };
    case 'STARTING': return { long: 'Skor Mulai Tampil ' + dateOnly(view.starts_on) + ', Setelah Tujuh Hari Berjalan.', short: 'Mulai ' + dateShort(view.starts_on) };
    case 'NO_ACTIVITY': return { long: 'Belum Ada Aktivitas Dalam ' + view.period_days + ' Hari Terakhir.', short: 'Tidak Ada Aktivitas' };
  }
}

/** The days behind the score: the whole period, or since the driver (or the official start) began. */
export const scoreSpan = (view: ScoreView): string => (view.window.days < view.period_days ? 'Sejak ' + dateShort(view.window.from) : view.period_days + ' Hari Terakhir');
