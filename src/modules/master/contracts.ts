import { z } from 'zod';

const text = (max: number, min = 1) => z.string().trim().min(min).max(max);
const money = z.number().int().min(0).max(100_000_000);
const clockTime = z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/, 'Format jam HH:MM');
const uuid = z.string().uuid();
const page = { limit: z.coerce.number().int().min(1).max(100).default(25), cursor: z.string().max(400).optional(), page: z.coerce.number().int().min(1).max(10_000).optional() };

export const areaCreateSchema = z.object({ code: z.string().trim().toUpperCase().regex(/^[A-Z0-9_-]{2,12}$/), name: text(80, 2) }).strict();
export const areaUpdateSchema = z.object({ name: text(80, 2).optional(), status: z.enum(['ACTIVE', 'INACTIVE']).optional() }).strict().refine((v) => Object.keys(v).length > 0, 'Tidak ada perubahan');

export const serviceUpdateSchema = z
  .object({
    name: text(80, 2).optional(),
    description: text(300).optional(),
    fare_ratio: z.number().min(0.1).max(10).optional(),
    minimum_fare: money.optional(),
    same_direction_surcharge: money.optional(),
    status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'Tidak ada perubahan');

export const setupChargeListQuery = z
  .object({ q: text(80).optional(), tariff_type: z.enum(['LAMKOT', 'NO_LAMKOT']).optional(), status: z.enum(['ACTIVE', 'INACTIVE']).default('ACTIVE'), area_id: uuid.optional(), ...page })
  .strict();
export const setupChargeCreateSchema = z.object({ area_id: uuid, region_name: text(120, 2), tariff_type: z.enum(['LAMKOT', 'NO_LAMKOT']), amount: money.min(1) }).strict();
export const setupChargeUpdateSchema = z
  .object({ region_name: text(120, 2).optional(), amount: money.min(1).optional(), status: z.enum(['ACTIVE', 'INACTIVE']).optional() })
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'Tidak ada perubahan');

export const chargeUpdateSchema = z
  .object({
    name: text(80, 2).optional(),
    ratio_percent: z.number().min(0).max(100).optional(),
    minimum_amount: money.optional(),
    fixed_amount: money.optional(),
    threshold_amount: money.optional(),
    /** WAITING only: free minutes per block before the fixed amount applies (Owner, 4 Okt 2026). */
    threshold_minutes: z.number().int().min(1).max(480).optional(),
    status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'Tidak ada perubahan');

export const commissionSetSchema = z.object({ percent: z.number().min(0).max(100) }).strict();
export const merchantFeeSetSchema = z.object({ amount: z.number().int().min(0).max(1_000_000) }).strict();

export const operatingHoursSchema = z.object({ opens_at: clockTime, closes_at: clockTime, night_starts_at: clockTime, night_ends_at: clockTime }).strict();

export const geofenceSchema = z
  .object({ name: text(80, 2), latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180), radius_m: z.number().int().min(50).max(100_000), enforced: z.boolean() })
  .strict();

export const unitCreateSchema = z.object({ service_family: z.enum(['FOOD', 'SHOP', 'DELIVERY', 'BIKE', 'CAR', 'HEWAN', 'RANDOM_SARAN', 'RANDOM_LARANG']), name: text(40, 1), sort_order: z.number().int().min(0).max(1000).default(0) }).strict();
export const unitUpdateSchema = z
  .object({ name: text(40, 1).optional(), sort_order: z.number().int().min(0).max(1000).optional(), status: z.enum(['ACTIVE', 'INACTIVE']).optional() })
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'Tidak ada perubahan');

export const itemSizeTierCreateSchema = z.object({ kind: z.enum(['DIMENSION', 'WEIGHT', 'SIDE']), min_value: z.number().min(0).max(1000), max_value: z.number().min(0).max(1000), amount: z.number().int().min(0).max(10_000_000), ratio_percent: z.number().min(0).max(100).optional() }).strict()
  .refine((v) => v.max_value > v.min_value, { message: 'Batas atas harus lebih besar dari batas bawah.', path: ['max_value'] });
export const itemSizeTierUpdateSchema = z
  .object({ min_value: z.number().min(0).max(1000).optional(), max_value: z.number().min(0).max(1000).optional(), amount: z.number().int().min(0).max(10_000_000).optional(), ratio_percent: z.number().min(0).max(100).optional(), status: z.enum(['ACTIVE', 'INACTIVE']).optional() })
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'Tidak ada perubahan');

export const quantityTierCreateSchema = z.object({ service_code: text(30, 2), unit: text(40).nullable().optional(), min_qty: z.number().int().min(0).max(100_000), max_qty: z.number().int().min(0).max(100_000).nullable(), ratio_percent: z.number().min(0).max(1000), kind: z.enum(['ORDER', 'ITEM']).default('ORDER'), amount_per_item: z.number().int().min(0).max(1_000_000).default(0) }).strict();
export const quantityTierUpdateSchema = z
  .object({ unit: text(40).nullable().optional(), min_qty: z.number().int().min(0).max(100_000).optional(), max_qty: z.number().int().min(0).max(100_000).nullable().optional(), ratio_percent: z.number().min(0).max(1000).optional(), amount_per_item: z.number().int().min(0).max(1_000_000).optional(), status: z.enum(['ACTIVE', 'INACTIVE']).optional() })
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'Tidak ada perubahan');
