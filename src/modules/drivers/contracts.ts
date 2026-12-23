import { z } from 'zod';
import { normalizeWhatsapp } from '../../shared/security.js';
import { businessDate } from '../../shared/time.js';

const phone = z.string().min(8).max(30).transform(normalizeWhatsapp).pipe(z.string().regex(/^\+[1-9]\d{7,14}$/));
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => !Number.isNaN(Date.parse(value + 'T00:00:00Z')), 'invalid date');
const photo = z.string().min(64).max(900_000);
const text = (max: number, min = 1) => z.string().trim().min(min).max(max);

const todayKey = (): string => businessDate();

export const applicationSchema = z
  .object({
    whatsapp_number: phone,
    full_name: text(120, 2),
    email: z.string().trim().toLowerCase().email().max(160),
    nik: z.string().regex(/^\d{16}$/, 'NIK terdiri dari 16 digit'),
    gender: z.enum(['L', 'P']),
    birth_date: isoDate,
    education: text(60).optional(),
    address_text: text(500, 5),
    region_name: text(120, 2),
    vehicle_brand_model: text(120, 2),
    plate_number: z.string().trim().toUpperCase().regex(/^[A-Z0-9 ]{3,12}$/),
    vehicle_year: z.number().int().min(1990).max(new Date().getUTCFullYear() + 1),
    sim_expires_on: isoDate,
    stnk_expires_on: isoDate,
    bank_name: text(80, 2).optional(),
    bank_account_number: z.string().trim().regex(/^\d{5,30}$/).optional(),
    platform_experience: z.enum(['YES', 'NO']),
    platform_name: text(120, 2).optional(),
    area_code: z.string().trim().toUpperCase().regex(/^[A-Z0-9_-]{2,12}$/).optional(),
    selfie_photo: photo,
    sim_photo: photo,
    stnk_photo: photo,
    vehicle_photo: photo,
    ktp_photo: photo,
    consent: z.literal(true, { message: 'Anda harus menyetujui persetujuan data dan lokasi sebelum mendaftar.' }),
  })
  .strict()
  .superRefine((value, context) => {
    const today = todayKey();
    const age = (Date.parse(today + 'T00:00:00Z') - Date.parse(value.birth_date + 'T00:00:00Z')) / 31_557_600_000;
    if (age < 17 || age > 80) context.addIssue({ code: 'custom', path: ['birth_date'], message: 'Usia tidak memenuhi syarat.' });
    if (value.sim_expires_on <= today) context.addIssue({ code: 'custom', path: ['sim_expires_on'], message: 'SIM sudah kedaluwarsa.' });
    if (value.stnk_expires_on <= today) context.addIssue({ code: 'custom', path: ['stnk_expires_on'], message: 'STNK sudah kedaluwarsa.' });
    if (Boolean(value.bank_name) !== Boolean(value.bank_account_number)) context.addIssue({ code: 'custom', path: ['bank_account_number'], message: 'Nama bank dan nomor rekening diisi bersamaan.' });
    if (value.platform_experience === 'YES' && !value.platform_name) context.addIssue({ code: 'custom', path: ['platform_name'], message: 'Sebutkan nama delivery lokal/ojek online yang pernah diikuti.' });
  });
export type ApplicationInput = z.infer<typeof applicationSchema>;

export const applicationListQuery = z
  .object({ status: z.enum(['PENDING', 'INTERVIEW', 'APPROVED', 'REJECTED']).default('PENDING'), limit: z.coerce.number().int().min(1).max(100).default(25), cursor: z.string().max(400).optional(), page: z.coerce.number().int().min(1).max(10_000).optional() })
  .strict();

export const approveSchema = z.object({ area_id: z.string().uuid(), note: text(500).optional(), initial_status: z.enum(['ACTIVE', 'TRAINING']).default('ACTIVE'),
  username: z.string().trim().regex(/^[A-Za-z0-9_.]{3,30}$/, 'Nama Stay 3-30 karakter: huruf, angka, titik, atau garis bawah.').optional() }).strict();
export const interviewAttendanceSchema = z.object({ result: z.enum(['ARRIVED', 'NO_SHOW']) }).strict();
export const interviewAnswerSchema = z.object({ response: z.enum(['ATTENDING', 'DECLINED', 'RESCHEDULE']), note: z.string().trim().max(300).optional() }).strict();
export const interviewSchema = z.object({ scheduled_at: z.string().datetime({ offset: true }), location: text(500, 3) }).strict();
export const rejectSchema = z.object({ note: text(500, 3) }).strict();

export const driverListQuery = z
  .object({ status: z.enum(['ACTIVE', 'TRAINING', 'INACTIVE', 'SUSPENDED', 'BLACKLISTED']).optional(), q: text(80).optional(), limit: z.coerce.number().int().min(1).max(100).default(25), cursor: z.string().max(400).optional(), page: z.coerce.number().int().min(1).max(10_000).optional() })
  .strict();

const coordinate = (min: number, max: number) => z.number().min(min).max(max);
const bothCoordinates = (value: { latitude?: number | undefined; longitude?: number | undefined }, context: z.RefinementCtx) => {
  if ((value.latitude === undefined) !== (value.longitude === undefined)) context.addIssue({ code: 'custom', path: ['latitude'], message: 'Lintang dan bujur dikirim bersamaan.' });
};
/** ON BID carries the phone's position: without it the server refuses (GPS_REQUIRED, Cak Ed 22 Des 2026). */
export const statusSchema = z.object({
  bid_status: z.enum(['ON_BID', 'OFF_BID']), reason: text(200).optional(),
  latitude: coordinate(-90, 90).optional(), longitude: coordinate(-180, 180).optional(), accuracy_m: z.number().min(0).max(100_000).optional(),
}).strict().superRefine(bothCoordinates);

export const attendanceSchema = z
  .object({
    type: z.enum(['CHECK_IN', 'CHECK_OUT']),
    photo: photo,
    latitude: coordinate(-90, 90).optional(),
    longitude: coordinate(-180, 180).optional(),
    accuracy_m: z.number().int().min(0).max(100_000).optional(),
    location_note: text(300).optional(),
    dresscode_purple_percent: z.number().int().min(0).max(100).optional(),
  })
  .strict()
  .superRefine(bothCoordinates);

export const attendanceListQuery = z
  .object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), driver_id: z.string().uuid().optional(), limit: z.coerce.number().int().min(1).max(100).default(25), cursor: z.string().max(400).optional(), page: z.coerce.number().int().min(1).max(10_000).optional() })
  .strict();

export const jacketRemeasureSchema = z.object({ items: z.array(z.object({ id: z.string().uuid(), percent: z.number().int().min(0).max(100) }).strict()).min(1).max(100) }).strict();
