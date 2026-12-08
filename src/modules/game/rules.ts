// Game Balap Motor rules that never touch the database: what a run may claim, how a score is recomputed, and the monthly month key.
import { z } from 'zod';

export const UPGRADE_KEYS = ['shield', 'magnet', 'gold', 'slow'] as const;
export type UpgradeKey = typeof UPGRADE_KEYS[number];
export const SKINS = ['yellow', 'red', 'blue', 'green', 'white'] as const;
export type SkinKey = typeof SKINS[number];
export const MAX_UPGRADE_LEVEL = 3;
/** Koin Emas: extra share of the coin score per upgrade level (total bonus is capped at 15%, Cak Ed 30 Nov 2026). */
export const GOLD_BONUS = [0, 0.05, 0.1, 0.15] as const;
export const COIN_SCORE = 10;
export const METERS_PER_LEVEL = 300;
/** The fastest the game ever runs is about 97 m/s; anything clearly above that cannot come from the game itself. */
export const MAX_METERS_PER_SECOND = 100;
/** A run left open longer than this is flagged (audit N22), so it cannot win a prize without Admin review. */
export const MAX_RUN_MS = 30 * 60_000;

export type GameConfig = {
  prizes: [number, number, number]; points_per_order: number; bonus_every: number; bonus_points: number; starter_points: number;
  upgrade_costs: [number, number, number]; skin_cost: number; claim_days: number;
};
export const DEFAULT_GAME_CONFIG: GameConfig = {
  prizes: [30_000, 20_000, 10_000], points_per_order: 10, bonus_every: 5, bonus_points: 20, starter_points: 30,
  upgrade_costs: [30, 60, 100], skin_cost: 50, claim_days: 7,
};
const money = z.number().int().min(0).max(1_000_000);
const pts = z.number().int().min(0).max(100_000);
export const gameConfigSchema = z.object({
  prizes: z.tuple([money, money, money]), points_per_order: pts, bonus_every: z.number().int().min(1).max(100), bonus_points: pts, starter_points: pts,
  upgrade_costs: z.tuple([pts, pts, pts]), skin_cost: pts, claim_days: z.number().int().min(1).max(60),
}).strict();

export const levelOfDistance = (distance: number): number => 1 + Math.floor(distance / METERS_PER_LEVEL);
export const expectedScore = (distance: number, coins: number, goldLevel: number): number => Math.round(distance + coins * COIN_SCORE * (1 + (GOLD_BONUS[goldLevel] ?? 0)));

export const finishSchema = z.object({
  score: z.number().int().min(0).max(10_000_000), distance: z.number().int().min(0).max(1_000_000), coins: z.number().int().min(0).max(100_000),
  level: z.number().int().min(1).max(10_000), duration_ms: z.number().int().min(0).max(86_400_000),
}).strict();
export type FinishInput = z.infer<typeof finishSchema>;

export const FLAG_LABEL: Record<string, string> = {
  SKOR_TIDAK_COCOK: 'Skor tidak cocok dengan jarak dan koin', JARAK_TIDAK_WAJAR: 'Jarak terlalu jauh untuk durasi bermain', KOIN_TIDAK_WAJAR: 'Jumlah koin terlalu banyak',
  LEVEL_TIDAK_COCOK: 'Level tidak cocok dengan jarak', DURASI_TIDAK_WAJAR: 'Durasi lebih panjang dari waktu sebenarnya', LARIAN_TERLALU_LAMA: 'Larian dibuka lebih dari 30 menit sebelum skor dikirim',
};

/**
 * A suspicious run is only flagged (Cak Ed, 17 Nov 2026); the score is still recomputed from distance and coins, so a client can never
 * report a higher score than its own distance and coins allow. `serverMs` is the time between the run's start and its finish on the server.
 */
export function judgeRun(input: FinishInput, serverMs: number, goldLevel: number): { score: number; flags: string[] } {
  const flags: string[] = [];
  const expected = expectedScore(input.distance, input.coins, goldLevel);
  if (Math.abs(input.score - expected) > 2) flags.push('SKOR_TIDAK_COCOK');
  const seconds = Math.max(1, serverMs / 1000);
  if (input.distance > seconds * MAX_METERS_PER_SECOND + 50) flags.push('JARAK_TIDAK_WAJAR');
  if (input.coins > input.distance / 20 + 5) flags.push('KOIN_TIDAK_WAJAR');
  if (input.level !== levelOfDistance(input.distance)) flags.push('LEVEL_TIDAK_COCOK');
  if (input.duration_ms > serverMs + 3000) flags.push('DURASI_TIDAK_WAJAR');
  if (serverMs > MAX_RUN_MS) flags.push('LARIAN_TERLALU_LAMA');
  return { score: expected, flags };
}

/** "Bayu Setiawan" -> "Bayu S." so a public ranking shows a short name only. */
export function shortName(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return 'Pemain';
  const first = parts[0]!.slice(0, 14);
  return parts.length > 1 ? first + ' ' + parts[1]!.charAt(0).toUpperCase() + '.' : first;
}

export const monthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
