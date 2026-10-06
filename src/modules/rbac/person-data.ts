import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, eq, isNull, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Database } from '../../db/client.js';
import { areas, driverVehicles, drivers, users } from '../../db/schema.js';
import { writeAudit } from '../../shared/audit.js';
import { AppError } from '../../shared/errors.js';
import { normalizeWhatsapp } from '../../shared/security.js';
import type { Principal } from '../auth/service.js';
import { authorize } from './policy.js';

const text = (max: number, min = 1) => z.string().trim().min(min).max(max);
const phone = z.string().min(8).max(30).transform(normalizeWhatsapp).pipe(z.string().regex(/^\+[1-9]\d{7,14}$/));

/** Owner edits any person's details directly (Owner decision, 5 Okt 2026). Roles stay on the governed path. */
export const personUpdateSchema = z.object({
  display_name: text(120).optional(),
  whatsapp_number: phone.optional(),
  email: z.string().trim().toLowerCase().email().max(200).optional(),
  driver: z.object({
    nik: z.string().regex(/^\d{16}$/, 'NIK harus 16 digit.').optional(),
    username: z.string().trim().regex(/^[A-Za-z0-9_.]{3,30}$/, 'Username 3-30 karakter: huruf, angka, titik, atau garis bawah.').nullable().optional(),
    area_id: z.string().uuid().optional(),
    vehicle: z.object({
      brand_model: text(120),
      plate_number: text(20),
      manufacture_year: z.number().int().min(1990).max(2100).optional(),
    }).strict().optional(),
  }).strict().optional(),
}).strict().refine((value) => Object.keys(value).length > 0, 'Tidak ada perubahan.');

export function createPersonDataService(db: Database) {
  return {
    /** Current details of one person, plus the driver block (NIK, area, vehicle) when the account is a driver. */
    async read(principal: Principal, userId: string) {
      await authorize(db, principal.userId, principal.sessionId, 'owner.users.manage');
      const [person] = await db.select({ id: users.id, display_name: users.displayName, user_type: users.userType, status: users.status, whatsapp_number: users.whatsappNumber, email: users.email }).from(users).where(and(eq(users.id, userId), isNull(users.deletedAt)));
      if (!person) throw new AppError(404, 'NOT_FOUND', 'Pengguna tidak ditemukan.');
      const [driver] = await db.select({ id: drivers.id, nik: drivers.nik, username: drivers.username, area_id: drivers.areaId, area_name: areas.name }).from(drivers).innerJoin(areas, eq(areas.id, drivers.areaId)).where(and(eq(drivers.userId, userId), isNull(drivers.deletedAt)));
      const [vehicle] = driver ? await db.select({ brand_model: driverVehicles.brandModel, plate_number: driverVehicles.plateNumber, manufacture_year: driverVehicles.manufactureYear }).from(driverVehicles).where(and(eq(driverVehicles.driverId, driver.id), eq(driverVehicles.status, 'ACTIVE'))).limit(1) : [];
      return { ...person, driver: driver ? { nik: driver.nik, username: driver.username, area_id: driver.area_id, area_name: driver.area_name, vehicle: vehicle ?? null } : null };
    },

    async update(principal: Principal, userId: string, input: z.infer<typeof personUpdateSchema>, requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await authorize(tx, principal.userId, principal.sessionId, 'owner.users.manage', true);
        const [target] = await tx.select().from(users).where(and(eq(users.id, userId), isNull(users.deletedAt))).for('update');
        if (!target) throw new AppError(404, 'NOT_FOUND', 'Pengguna tidak ditemukan.');

        if (input.whatsapp_number && input.whatsapp_number !== target.whatsappNumber) {
          const [taken] = await tx.select({ id: users.id }).from(users).where(and(eq(users.whatsappNumber, input.whatsapp_number), isNull(users.deletedAt), ne(users.id, userId)));
          if (taken) throw new AppError(409, 'IDENTITY_TAKEN', 'Nomor WhatsApp ini sudah dipakai akun lain.');
        }
        if (input.email && input.email !== target.email) {
          const [taken] = await tx.select({ id: users.id }).from(users).where(and(eq(users.email, input.email), isNull(users.deletedAt), ne(users.id, userId)));
          if (taken) throw new AppError(409, 'IDENTITY_TAKEN', 'Email ini sudah dipakai akun lain.');
        }

        const before: Record<string, unknown> = { display_name: target.displayName, whatsapp_number: target.whatsappNumber, email: target.email };
        const after: Record<string, unknown> = { ...before };
        const now = new Date();
        const userPatch: Partial<typeof users.$inferInsert> = { updatedAt: now };
        if (input.display_name !== undefined) { userPatch.displayName = input.display_name; after.display_name = input.display_name; }
        if (input.whatsapp_number !== undefined) { userPatch.whatsappNumber = input.whatsapp_number; after.whatsapp_number = input.whatsapp_number; }
        if (input.email !== undefined) { userPatch.email = input.email; after.email = input.email; }
        if (Object.keys(userPatch).length > 1) await tx.update(users).set(userPatch).where(eq(users.id, userId));

        if (input.driver) {
          const [driver] = await tx.select().from(drivers).where(and(eq(drivers.userId, userId), isNull(drivers.deletedAt))).for('update');
          if (!driver) throw new AppError(422, 'NOT_A_DRIVER', 'Akun ini bukan driver, jadi data driver tidak bisa diubah.');
          const driverBefore: Record<string, unknown> = { nik: driver.nik, username: driver.username, area_id: driver.areaId };
          const driverAfter: Record<string, unknown> = { ...driverBefore };
          const driverPatch: Partial<typeof drivers.$inferInsert> = { updatedAt: now };
          if (input.driver.nik !== undefined && input.driver.nik !== driver.nik) {
            const [nikTaken] = await tx.select({ id: drivers.id }).from(drivers).where(and(eq(drivers.nik, input.driver.nik), isNull(drivers.deletedAt), ne(drivers.id, driver.id)));
            if (nikTaken) throw new AppError(409, 'IDENTITY_TAKEN', 'NIK ini sudah terdaftar pada driver lain.');
            driverPatch.nik = input.driver.nik; driverAfter.nik = input.driver.nik;
          }
          if (input.driver.username !== undefined && input.driver.username !== driver.username) {
            const username = input.driver.username?.trim() || null;
            if (username) {
              const [taken] = await tx.select({ id: drivers.id }).from(drivers).where(and(sql`lower(${drivers.username}) = lower(${username})`, isNull(drivers.deletedAt), ne(drivers.id, driver.id)));
              if (taken) throw new AppError(409, 'USERNAME_TAKEN', 'Username ini sudah dipakai driver lain.');
            }
            driverPatch.username = username; driverAfter.username = username;
          }
          if (input.driver.area_id !== undefined && input.driver.area_id !== driver.areaId) {
            const [area] = await tx.select({ id: areas.id }).from(areas).where(and(eq(areas.id, input.driver.area_id), isNull(areas.deletedAt)));
            if (!area) throw new AppError(422, 'AREA_NOT_FOUND', 'Area tidak ditemukan.');
            driverPatch.areaId = input.driver.area_id; driverAfter.area_id = input.driver.area_id;
          }
          if (Object.keys(driverPatch).length > 1) await tx.update(drivers).set(driverPatch).where(eq(drivers.id, driver.id));
          if (input.driver.vehicle) {
            const vehicle = input.driver.vehicle;
            const [current] = await tx.select().from(driverVehicles).where(and(eq(driverVehicles.driverId, driver.id), eq(driverVehicles.status, 'ACTIVE'))).limit(1);
            const values = { brandModel: vehicle.brand_model, plateNumber: vehicle.plate_number, manufactureYear: vehicle.manufacture_year ?? null, updatedAt: now };
            if (current) await tx.update(driverVehicles).set(values).where(eq(driverVehicles.id, current.id));
            else await tx.insert(driverVehicles).values({ driverId: driver.id, ...values, status: 'ACTIVE' });
            Object.assign(driverAfter, { vehicle: vehicle.brand_model + ' · ' + vehicle.plate_number });
          }
          await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'owner.driver_data.updated', entityType: 'driver', entityId: driver.id, before: driverBefore, after: driverAfter });
        }

        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'owner.person_data.updated', entityType: 'user', entityId: userId, before, after });
        return { user_id: userId, ...after };
      });
    },
  };
}

export function registerPersonDataRoutes(app: FastifyInstance, db: Database, authenticate: (request: FastifyRequest) => Promise<Principal>): void {
  const service = createPersonDataService(db);
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });
  app.get('/api/v1/owner/people/:user_id', async request => {
    const principal = await authenticate(request);
    const { user_id } = z.object({ user_id: z.string().uuid() }).parse(request.params);
    return envelope(request, await service.read(principal, user_id));
  });
  app.patch('/api/v1/owner/people/:user_id', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async request => {
    const principal = await authenticate(request);
    const { user_id } = z.object({ user_id: z.string().uuid() }).parse(request.params);
    return envelope(request, await service.update(principal, user_id, personUpdateSchema.parse(request.body), request.id));
  });
}
