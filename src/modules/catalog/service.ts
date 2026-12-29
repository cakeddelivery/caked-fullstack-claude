import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, asc, desc, eq, ilike, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Database } from '../../db/client.js';
import { areas, drivers, outletChanges, outlets, products, users } from '../../db/schema.js';
import { nameSimilarity, SIMILAR_NAME_RATIO } from '../../shared/similar-name.js';
import { writeAudit } from '../../shared/audit.js';
import { AppError } from '../../shared/errors.js';
import { CLOSE_TIME_PATTERN, OPEN_TIME_PATTERN } from '../../shared/hours.js';
import { countByColumn, decodeCursor, pageOf, pageQuery, withStats, pageOffset } from '../../shared/pagination.js';
import { normalizeWhatsapp } from '../../shared/security.js';
import type { Principal } from '../auth/service.js';
import { requireOwnDriver } from '../drivers/access.js';
import { branchName, cleanOutletName, hasBranchMark, outletBrand, outletKey, outletNameProblem } from '../../web/ui/outlet-name.js';
import { authorize } from '../rbac/policy.js';

const text = (max: number, min = 1) => z.string().trim().min(min).max(max);
export const normalizeName = (value: string): string => value.trim().toLowerCase().replace(/\s+/g, ' ');
const like = (value: string) => '%' + value.replace(/[%_\\]/g, '') + '%';

const OUTLET_FOOD_CLASSES = ['FOOD', 'ED_FOOD', 'MAKANAN', 'RESTORAN'];
const OUTLET_SHOP_CLASSES = ['SHOP', 'ED_SHOP', 'TOKO'];

const outletBase = {
  name: text(120, 2), service_family: text(40).optional(), address: text(500, 5), region_name: text(120, 2).optional(),
  latitude: z.number().min(-90).max(90).optional(), longitude: z.number().min(-180).max(180).optional(), maps_url: z.string().trim().url().max(500).optional(),
};
export const outletCreateSchema = z.object({ area_id: z.string().uuid(), ...outletBase }).strict().refine((v) => (v.latitude === undefined) === (v.longitude === undefined), { message: 'Isi latitude dan longitude bersamaan.', path: ['longitude'] });
const optionalPhone = z.string().trim().min(8).max(24).transform(normalizeWhatsapp).pipe(z.string().regex(/^\+[1-9]\d{7,14}$/, 'Nomor WhatsApp tidak valid.')).nullable();
export const outletUpdateSchema = z.object(outletBase).partial().extend({
  status: z.enum(['ACTIVE', 'INACTIVE']).optional(), whatsapp_number: optionalPhone.optional(), owner_whatsapp: optionalPhone.optional(),
  open_time: z.string().regex(OPEN_TIME_PATTERN, 'Jam buka memakai format 24 jam HH:MM.').nullable().optional(), close_time: z.string().regex(CLOSE_TIME_PATTERN, 'Jam tutup memakai format 24 jam HH:MM.').nullable().optional(),
}).strict().refine((v) => (v.open_time === undefined && v.close_time === undefined) || ((v.open_time === null) === (v.close_time === null) && (v.open_time === undefined) === (v.close_time === undefined)), { message: 'Jam buka dan jam tutup diisi bersamaan.', path: ['close_time'] });
export const productSchema = z.object({
  name: text(160, 2), product_type: z.enum(['FOOD', 'DRINK', 'GOODS', 'SERVICE']).default('GOODS'), category: text(60).optional(), sku: text(40).optional(), unit: text(20).default('Pcs'),
  price: z.number().int().min(0).max(100_000_000), description: text(500).optional(), sort_order: z.number().int().min(0).max(100_000).default(0), status: z.enum(['ACTIVE', 'INACTIVE']).default('ACTIVE'),
}).strict();
export const productUpdateSchema = productSchema.partial().strict();
const outletQuery = pageQuery.extend({ q: text(80).optional(), status: z.enum(['ACTIVE', 'INACTIVE']).optional(), area_id: z.string().uuid().optional() });
const productQuery = pageQuery.extend({ q: text(80).optional(), status: z.enum(['ACTIVE', 'INACTIVE']).optional(), type: z.enum(['FOOD', 'DRINK', 'GOODS', 'SERVICE']).optional() });
export const outletResolveSchema = z.object({ service_code: z.enum(['ED_FOOD', 'ED_SHOP']).optional(), name: text(120, 2), address: text(500, 5).optional(), region_name: text(120, 2).optional(), confirm_new: z.boolean().optional(), /** Saved by the offline queue: nobody is there to answer "same outlet?". */ unattended: z.boolean().optional() }).strict();
export const productResolveSchema = z.object({ name: text(160, 2), price: z.number().int().min(0).max(100_000_000), unit: text(20).default('Pcs') }).strict();

export function createCatalogService(db: Database) {
  const outletView = (row: typeof outlets.$inferSelect) => ({
    id: row.id, area_id: row.areaId, name: row.name, service_family: row.serviceFamily, address: row.address, region_name: row.regionName,
    latitude: row.latitude === null ? null : Number(row.latitude), longitude: row.longitude === null ? null : Number(row.longitude), maps_url: row.mapsUrl, status: row.status,
    whatsapp_number: row.whatsappNumber, owner_whatsapp: row.ownerWhatsapp, open_time: row.openTime, close_time: row.closeTime,
    created_at: row.createdAt, created_by_driver_id: row.createdByDriverId, created_by_user_id: row.createdByUserId,
  });
  type Store = Pick<Database, 'select' | 'insert'>;
  /** Riwayat perubahan outlet (poin 24): one row per creation or change, with the driver or staff who made it. */
  const logOutletChange = async (store: Store, row: { outletId: string; userId: string | null; driverId?: string | null | undefined; action: 'CREATED' | 'UPDATED'; before?: Record<string, unknown> | null; after: Record<string, unknown> }) => {
    await store.insert(outletChanges).values({ outletId: row.outletId, actorUserId: row.userId, actorDriverId: row.driverId ?? null, action: row.action, before: row.before ?? null, after: row.after });
  };
  /** The names of who put each outlet in the master, for the Master Outlet list. */
  const creatorNames = async (store: Store, rows: { created_by_user_id: string | null }[]) => {
    const ids = [...new Set(rows.map((row) => row.created_by_user_id).filter((id): id is string => Boolean(id)))];
    if (!ids.length) return new Map<string, { name: string; driver_code: string | null }>();
    const found = await store.select({ id: users.id, name: users.displayName, code: drivers.driverCode }).from(users).leftJoin(drivers, eq(drivers.userId, users.id)).where(inArray(users.id, ids));
    return new Map(found.map((row) => [row.id, { name: row.name, driver_code: row.code }]));
  };
  const productView = (row: typeof products.$inferSelect) => ({ id: row.id, name: row.name, product_type: row.productType, category: row.category, sku: row.sku, unit: row.unit, price: row.price, description: row.description, status: row.status, sort_order: row.sortOrder });

  return {
    async listOutlets(principal: Principal, query: { q?: string | undefined; status?: 'ACTIVE' | 'INACTIVE' | undefined; area_id?: string | undefined; limit: number; cursor?: string | undefined }) {
      await authorize(db, principal.userId, principal.sessionId, 'masterdata.read');
      const cursor = decodeCursor(query.cursor);
      const rows = await db.select().from(outlets).where(and(isNull(outlets.deletedAt), query.status ? eq(outlets.status, query.status) : undefined, query.area_id ? eq(outlets.areaId, query.area_id) : undefined,
        query.q ? or(ilike(outlets.name, like(query.q)), ilike(outlets.address, like(query.q))) : undefined,
        cursor ? or(lt(outlets.createdAt, new Date(cursor.t)), and(eq(outlets.createdAt, new Date(cursor.t)), lt(outlets.id, cursor.id))) : undefined))
        .orderBy(desc(outlets.createdAt), desc(outlets.id)).limit(query.limit + 1).offset(pageOffset(query));
      const scope = and(isNull(outlets.deletedAt), query.area_id ? eq(outlets.areaId, query.area_id) : undefined, query.q ? or(ilike(outlets.name, like(query.q)), ilike(outlets.address, like(query.q))) : undefined);
      const views = rows.map(outletView);
      const names = await creatorNames(db, views);
      const named = views.map((row) => ({ ...row, created_by: row.created_by_user_id ? names.get(row.created_by_user_id) ?? null : null }));
      return withStats(pageOf(named, query.limit, (row) => ({ t: row.created_at.toISOString(), id: row.id })), { counts: await countByColumn(db, outlets, outlets.status, scope) });
    },

    /** Riwayat perubahan of one outlet, newest first (poin 24). */
    async outletChanges(principal: Principal, outletId: string) {
      await authorize(db, principal.userId, principal.sessionId, 'masterdata.read');
      const rows = await db.select({ id: outletChanges.id, action: outletChanges.action, before: outletChanges.before, after: outletChanges.after, created_at: outletChanges.createdAt, actor_name: users.displayName, driver_code: drivers.driverCode })
        .from(outletChanges).leftJoin(users, eq(users.id, outletChanges.actorUserId)).leftJoin(drivers, eq(drivers.id, outletChanges.actorDriverId))
        .where(and(eq(outletChanges.outletId, outletId), sql`coalesce(${outletChanges.after}->>'source', '') <> 'DRIVER_SIGHTING'`)).orderBy(desc(outletChanges.createdAt)).limit(100);
      return rows;
    },

    async createOutlet(principal: Principal, input: z.infer<typeof outletCreateSchema>, requestId: string) {
      const actor = await authorize(db, principal.userId, principal.sessionId, 'catalog.manage');
      const [area] = await db.select({ id: areas.id }).from(areas).where(and(eq(areas.id, input.area_id), isNull(areas.deletedAt)));
      if (!area) throw new AppError(404, 'NOT_FOUND', 'Area tidak ditemukan.');
      return db.transaction(async (tx) => {
        const [duplicate] = await tx.select({ id: outlets.id }).from(outlets).where(and(eq(outlets.areaId, input.area_id), eq(outlets.nameNormalized, normalizeName(input.name)), isNull(outlets.deletedAt)));
        if (duplicate) throw new AppError(409, 'OUTLET_NAME_TAKEN', 'Outlet dengan nama ini sudah ada di area tersebut.');
        const [created] = await tx.insert(outlets).values({
          areaId: input.area_id, name: input.name, nameNormalized: normalizeName(input.name), serviceFamily: input.service_family ?? null, address: input.address, regionName: input.region_name ?? null,
          latitude: input.latitude === undefined ? null : input.latitude.toFixed(6), longitude: input.longitude === undefined ? null : input.longitude.toFixed(6), mapsUrl: input.maps_url ?? null,
          createdByUserId: actor.user.id,
        }).returning();
        await logOutletChange(tx, { outletId: created!.id, userId: actor.user.id, action: 'CREATED', after: { name: input.name, address: input.address, region_name: input.region_name ?? null } });
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'catalog.outlet.created', entityType: 'outlet', entityId: created!.id, after: { name: input.name } });
        return outletView(created!);
      });
    },

    async updateOutlet(principal: Principal, outletId: string, input: z.infer<typeof outletUpdateSchema>, requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await authorize(tx, principal.userId, principal.sessionId, 'catalog.manage');
        const [existing] = await tx.select().from(outlets).where(and(eq(outlets.id, outletId), isNull(outlets.deletedAt))).for('update');
        if (!existing) throw new AppError(404, 'NOT_FOUND', 'Outlet tidak ditemukan.');
        if (input.name && normalizeName(input.name) !== existing.nameNormalized) {
          const [duplicate] = await tx.select({ id: outlets.id }).from(outlets).where(and(eq(outlets.areaId, existing.areaId), eq(outlets.nameNormalized, normalizeName(input.name)), isNull(outlets.deletedAt)));
          if (duplicate) throw new AppError(409, 'OUTLET_NAME_TAKEN', 'Outlet dengan nama ini sudah ada di area tersebut.');
        }
        const [updated] = await tx.update(outlets).set({
          ...(input.name ? { name: input.name, nameNormalized: normalizeName(input.name) } : {}), ...(input.service_family !== undefined ? { serviceFamily: input.service_family } : {}), ...(input.address ? { address: input.address } : {}),
          ...(input.region_name !== undefined ? { regionName: input.region_name } : {}), ...(input.latitude !== undefined ? { latitude: input.latitude.toFixed(6) } : {}), ...(input.longitude !== undefined ? { longitude: input.longitude.toFixed(6) } : {}),
          ...(input.maps_url !== undefined ? { mapsUrl: input.maps_url } : {}), ...(input.status ? { status: input.status } : {}),
          ...(input.whatsapp_number !== undefined ? { whatsappNumber: input.whatsapp_number } : {}), ...(input.owner_whatsapp !== undefined ? { ownerWhatsapp: input.owner_whatsapp } : {}),
          ...(input.open_time !== undefined ? { openTime: input.open_time, closeTime: input.close_time ?? null } : {}), updatedAt: new Date(),
        }).where(eq(outlets.id, outletId)).returning();
        const fields = ['name', 'address', 'region_name', 'service_family', 'status', 'whatsapp_number', 'owner_whatsapp', 'open_time', 'close_time', 'maps_url', 'latitude', 'longitude'] as const;
        const was = outletView(existing) as Record<string, unknown>;
        const now = outletView(updated!) as Record<string, unknown>;
        const changed = fields.filter((key) => String(was[key] ?? '') !== String(now[key] ?? ''));
        if (changed.length) await logOutletChange(tx, { outletId, userId: actor.user.id, action: 'UPDATED', before: Object.fromEntries(changed.map((key) => [key, was[key] ?? null])), after: Object.fromEntries(changed.map((key) => [key, now[key] ?? null])) });
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'catalog.outlet.updated', entityType: 'outlet', entityId: outletId, before: { name: existing.name, status: existing.status }, after: input });
        return outletView(updated!);
      });
    },

    async listProducts(principal: Principal, query: { q?: string | undefined; status?: 'ACTIVE' | 'INACTIVE' | undefined; type?: 'FOOD' | 'DRINK' | 'GOODS' | 'SERVICE' | undefined; limit: number; cursor?: string | undefined }) {
      await authorize(db, principal.userId, principal.sessionId, 'masterdata.read');
      const cursor = decodeCursor(query.cursor);
      const rows = await db.select().from(products).where(and(isNull(products.deletedAt), query.status ? eq(products.status, query.status) : undefined, query.type ? eq(products.productType, query.type) : undefined,
        query.q ? or(ilike(products.name, like(query.q)), ilike(products.sku, like(query.q))) : undefined,
        cursor ? or(lt(products.createdAt, new Date(cursor.t)), and(eq(products.createdAt, new Date(cursor.t)), lt(products.id, cursor.id))) : undefined))
        .orderBy(desc(products.createdAt), desc(products.id)).limit(query.limit + 1).offset(pageOffset(query));
      const scope = and(isNull(products.deletedAt), query.type ? eq(products.productType, query.type) : undefined, query.q ? or(ilike(products.name, like(query.q)), ilike(products.sku, like(query.q))) : undefined);
      return withStats(pageOf(rows.map((row) => ({ ...productView(row), created_at: row.createdAt })), query.limit, (row) => ({ t: row.created_at.toISOString(), id: row.id })), { counts: await countByColumn(db, products, products.status, scope) });
    },

    async createProduct(principal: Principal, input: z.infer<typeof productSchema>, requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await authorize(tx, principal.userId, principal.sessionId, 'catalog.manage');
        const [duplicate] = await tx.select({ id: products.id }).from(products).where(and(eq(products.nameNormalized, normalizeName(input.name)), isNull(products.deletedAt)));
        if (duplicate) throw new AppError(409, 'PRODUCT_NAME_TAKEN', 'Produk dengan nama ini sudah ada.');
        const [created] = await tx.insert(products).values({ name: input.name, nameNormalized: normalizeName(input.name), productType: input.product_type, category: input.category ?? null, sku: input.sku ?? null, unit: input.unit, price: input.price, description: input.description ?? null, sortOrder: input.sort_order, status: input.status }).returning();
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'catalog.product.created', entityType: 'product', entityId: created!.id, after: { name: input.name, price: input.price } });
        return productView(created!);
      });
    },

    async updateProduct(principal: Principal, productId: string, input: z.infer<typeof productUpdateSchema>, requestId: string) {
      return db.transaction(async (tx) => {
        const actor = await authorize(tx, principal.userId, principal.sessionId, 'catalog.manage');
        const [existing] = await tx.select().from(products).where(and(eq(products.id, productId), isNull(products.deletedAt))).for('update');
        if (!existing) throw new AppError(404, 'NOT_FOUND', 'Produk tidak ditemukan.');
        if (input.name && normalizeName(input.name) !== existing.nameNormalized) {
          const [duplicate] = await tx.select({ id: products.id }).from(products).where(and(eq(products.nameNormalized, normalizeName(input.name)), isNull(products.deletedAt)));
          if (duplicate) throw new AppError(409, 'PRODUCT_NAME_TAKEN', 'Produk dengan nama ini sudah ada.');
        }
        const [updated] = await tx.update(products).set({
          ...(input.name ? { name: input.name, nameNormalized: normalizeName(input.name) } : {}), ...(input.product_type ? { productType: input.product_type } : {}), ...(input.category !== undefined ? { category: input.category } : {}),
          ...(input.sku !== undefined ? { sku: input.sku } : {}), ...(input.unit ? { unit: input.unit } : {}), ...(input.price !== undefined ? { price: input.price } : {}), ...(input.description !== undefined ? { description: input.description } : {}),
          ...(input.sort_order !== undefined ? { sortOrder: input.sort_order } : {}), ...(input.status ? { status: input.status } : {}), updatedAt: new Date(),
        }).where(eq(products.id, productId)).returning();
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'catalog.product.updated', entityType: 'product', entityId: productId, before: { price: existing.price, status: existing.status }, after: input });
        return productView(updated!);
      });
    },

    // ---- Driver-facing lookups for the order form ------------------------------------------------
    async driverOutlets(principal: Principal, q: string | undefined, service?: 'ED_FOOD' | 'ED_SHOP') {
      const { driver } = await requireOwnDriver(db, principal, 'orders.create.own');
      // Cak Ed, 1 Des 2026: an outlet is classified by its service, so a Food outlet does not show up under Shop; one not classified yet shows under both.
      const classes = service === 'ED_FOOD' ? OUTLET_FOOD_CLASSES : service === 'ED_SHOP' ? OUTLET_SHOP_CLASSES : null;
      const rows = await db.select().from(outlets).where(and(isNull(outlets.deletedAt), eq(outlets.status, 'ACTIVE'), eq(outlets.areaId, driver.areaId), classes ? or(isNull(outlets.serviceFamily), sql`upper(trim(${outlets.serviceFamily})) in (${sql.join(classes.map((item) => sql`${item}`), sql`, `)})`) : undefined, q ? or(ilike(outlets.name, like(q)), ilike(outlets.address, like(q))) : undefined)).orderBy(asc(outlets.name)).limit(30);
      return rows.map(outletView);
    },
    /** "Outlet favorit belum ada" (Cak Ed, 13 Des 2026): the customer's outlet name search reads the outlets the drivers entered (address and region known), never the registered merchants. Public, short rows, 8 at most. */
    async publicOutlets(q: string, service?: 'ED_FOOD' | 'ED_SHOP') {
      const [area] = await db.select({ id: areas.id }).from(areas).where(and(eq(areas.status, 'ACTIVE'), isNull(areas.deletedAt))).orderBy(areas.code).limit(1);
      if (!area) return [];
      const classes = service === 'ED_FOOD' ? OUTLET_FOOD_CLASSES : service === 'ED_SHOP' ? OUTLET_SHOP_CLASSES : null;
      const rows = await db.select().from(outlets).where(and(isNull(outlets.deletedAt), eq(outlets.status, 'ACTIVE'), eq(outlets.areaId, area.id), ilike(outlets.name, like(q)),
        classes ? or(isNull(outlets.serviceFamily), sql`upper(trim(${outlets.serviceFamily})) in (${sql.join(classes.map((item) => sql`${item}`), sql`, `)})`) : undefined)).orderBy(asc(outlets.name)).limit(8);
      return rows.map((row) => ({ id: row.id, name: row.name, address: row.address === '-' ? '' : row.address, region_name: row.regionName, latitude: row.latitude === null ? null : Number(row.latitude), longitude: row.longitude === null ? null : Number(row.longitude) }));
    },
    async driverProducts(principal: Principal, q: string | undefined) {
      await requireOwnDriver(db, principal, 'orders.create.own');
      const rows = await db.select().from(products).where(and(isNull(products.deletedAt), eq(products.status, 'ACTIVE'), q ? ilike(products.name, like(q)) : undefined)).orderBy(asc(products.sortOrder), asc(products.name)).limit(200);
      return rows.map(productView);
    },

    /**
     * Driver types an outlet name that may or may not already exist. Matches by name (scoped to the driver's own
     * area) and reuses it; otherwise creates a new one immediately active, per Owner decision — Finance/Ops tidy
     * up duplicates later from Master Data. Audited with a distinct action so admin-created and driver-created
     * outlets stay distinguishable.
     */
    async findOrCreateOutlet(principal: Principal, input: { name: string; service_code?: 'ED_FOOD' | 'ED_SHOP' | undefined; address?: string | undefined; region_name?: string | undefined; confirm_new?: boolean | undefined; unattended?: boolean | undefined }, requestId: string) {
      return db.transaction(async (tx) => {
        const { actor, driver } = await requireOwnDriver(tx, principal, 'orders.create.own');
        const family = input.service_code === 'ED_FOOD' ? 'FOOD' : input.service_code === 'ED_SHOP' ? 'SHOP' : null;
        // Cak Ed, 30 Nov 2026: a pasted chat line ("Geprekin Mana Aja Kirim Ke SMP ... 0897...") is cut back to the outlet's own name first.
        const cleaned = cleanOutletName(input.name);
        const problem = outletNameProblem(input.name);
        if (problem) throw new AppError(422, 'OUTLET_NAME_INVALID', problem);
        let name = cleaned.name;
        let normalized = normalizeName(name);
        const [existing] = await tx.select().from(outlets).where(and(eq(outlets.areaId, driver.areaId), eq(outlets.nameNormalized, normalized), eq(outlets.status, 'ACTIVE'), isNull(outlets.deletedAt)));
        // The same name in another region is another branch (Cak Ed, 30 Nov 2026): it gets the branch mark "Brand - Desa" instead of reusing the outlet.
        const regionDiffers = Boolean(existing && existing.regionName && input.region_name && existing.regionName.trim().toLowerCase() !== input.region_name.trim().toLowerCase());
        if (existing && regionDiffers) {
          name = branchName(name, input.region_name, input.address);
          normalized = normalizeName(name);
          const [branch] = await tx.select().from(outlets).where(and(eq(outlets.areaId, driver.areaId), eq(outlets.nameNormalized, normalized), eq(outlets.status, 'ACTIVE'), isNull(outlets.deletedAt)));
          if (branch) return outletView(branch);
        }
        if (existing && !regionDiffers) {
          // A driver who knows the address or region of an outlet saved without one fills it in; the change is logged under their name.
          const fill = { ...(!existing.serviceFamily && family ? { serviceFamily: family } : {}), ...(existing.address === '-' && input.address ? { address: input.address } : {}), ...(!existing.regionName && input.region_name ? { regionName: input.region_name } : {}) };
          if (!Object.keys(fill).length) return outletView(existing);
          const [filled] = await tx.update(outlets).set({ ...fill, updatedAt: new Date() }).where(eq(outlets.id, existing.id)).returning();
          await logOutletChange(tx, { outletId: existing.id, userId: actor.user.id, driverId: driver.id, action: 'UPDATED', before: { ...(fill.address ? { address: existing.address } : {}), ...(fill.regionName ? { region_name: existing.regionName } : {}) }, after: { ...(fill.address ? { address: fill.address } : {}), ...(fill.regionName ? { region_name: fill.regionName } : {}) } });
          return outletView(filled!);
        }
        // Cak Ed, 22 Nov 2026 (poin 24): a name 80% or more like an outlet already in the master asks the driver first, so a typo does not make a second outlet.
        // Related outlets: a name 80% or more alike, or one whose words are all inside the other ("Geprekin" and "Ayam Geprekin Aja Basra").
        const area = await tx.select().from(outlets).where(and(eq(outlets.areaId, driver.areaId), eq(outlets.status, 'ACTIVE'), isNull(outlets.deletedAt))).limit(5000);
        const words = (value: string) => normalizeName(value).split(' ').filter((word) => word.length > 1);
        const mine = words(outletBrand(name));
        const related = area.map((row) => {
          const theirs = words(outletBrand(row.name));
          const [small, large] = mine.length <= theirs.length ? [mine, theirs] : [theirs, mine];
          const contained = small.length > 0 && small.join('').length >= 5 && small.every((word) => large.includes(word));
          const score = Math.max(nameSimilarity(row.name, name), nameSimilarity(outletKey(row.name), outletKey(name)), contained ? 0.85 : 0);
          return { row, score };
        }).filter((item) => item.score >= SIMILAR_NAME_RATIO).sort((x, y) => y.score - x.score).slice(0, 5);
        // Cak Ed, 29 Des 2026: an outlet typed while offline no longer skips this check. It reuses the outlet of the same region that is
        // clearly the same place; a name that differs by a letter or number ("Toko A", "Toko B") stays a new outlet.
        if (input.unattended) {
          const region = input.region_name?.trim().toLowerCase();
          const same = related.find(({ row }) => {
            if (!region || row.regionName?.trim().toLowerCase() !== region) return false;
            const a = outletKey(outletBrand(row.name)); const b = outletKey(outletBrand(name));
            if (a.replace(/ /g, '') === b.replace(/ /g, '')) return true;
            return nameSimilarity(a, b) >= 0.85 && [...a.split(' '), ...b.split(' ')].every((word) => word.length > 2);
          });
          if (same) return outletView(same.row);
        }
        if (!input.confirm_new && !input.unattended && related.length) {
          const candidates = related.map((item) => ({ ...outletView(item.row), similarity: Math.round(item.score * 100) / 100 }));
          throw new AppError(409, 'OUTLET_SIMILAR', 'Ada outlet dengan nama mirip. Pilih outlet yang sama atau simpan sebagai outlet baru.', { candidates: candidates.map((row) => ({ id: row.id, name: row.name, address: row.address, region_name: row.region_name, similarity: row.similarity })) });
        }
        // A new outlet beside a related one is a branch: it must carry the branch mark, so the master never holds two outlets that read alike.
        if (related.length && !hasBranchMark(name)) {
          const marked = branchName(name, input.region_name, input.address);
          if (!hasBranchMark(marked)) throw new AppError(422, 'OUTLET_BRANCH_NEEDED', 'Outlet ini cabang baru. Isi Region atau alamatnya agar nama bisa ditulis: Nama Brand - Desa/Cabang.');
          name = marked;
          normalized = normalizeName(name);
          const [taken] = await tx.select().from(outlets).where(and(eq(outlets.areaId, driver.areaId), eq(outlets.nameNormalized, normalized), isNull(outlets.deletedAt)));
          if (taken) return outletView(taken);
        }
        const [created] = await tx.insert(outlets).values({ areaId: driver.areaId, name, nameNormalized: normalized, address: input.address ?? '-', regionName: input.region_name ?? null, serviceFamily: family, createdByUserId: actor.user.id, createdByDriverId: driver.id }).returning();
        await logOutletChange(tx, { outletId: created!.id, userId: actor.user.id, driverId: driver.id, action: 'CREATED', after: { name, address: input.address ?? null, region_name: input.region_name ?? null } });
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'catalog.outlet.created_by_driver', entityType: 'outlet', entityId: created!.id, after: { name, area_id: driver.areaId } });
        return outletView(created!);
      });
    },
    /** Same "find or create" behaviour as outlets, but products are not area-scoped (matches the existing driverProducts read scope). */
    async findOrCreateProduct(principal: Principal, input: { name: string; price: number; unit: string }, requestId: string) {
      return db.transaction(async (tx) => {
        const { actor } = await requireOwnDriver(tx, principal, 'orders.create.own');
        const normalized = normalizeName(input.name);
        const [existing] = await tx.select().from(products).where(and(eq(products.nameNormalized, normalized), eq(products.status, 'ACTIVE'), isNull(products.deletedAt)));
        if (existing) return productView(existing);
        const [created] = await tx.insert(products).values({ name: input.name, nameNormalized: normalized, unit: input.unit, price: input.price }).returning();
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'catalog.product.created_by_driver', entityType: 'product', entityId: created!.id, after: { name: input.name, price: input.price } });
        return productView(created!);
      });
    },
  };
}

type Authenticate = (request: FastifyRequest) => Promise<Principal>;

export function registerCatalogRoutes(app: FastifyInstance, db: Database, authenticate: Authenticate) {
  const service = createCatalogService(db);
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });
  const paged = (request: FastifyRequest, result: { data: unknown; page: unknown }) => ({ data: result.data, meta: { request_id: request.id, page: result.page } });
  const id = (params: unknown, name: string): string => z.object({ [name]: z.string().uuid() }).parse(params)[name]!;
  const search = z.object({ q: text(80).optional(), service: z.enum(['ED_FOOD', 'ED_SHOP']).optional() }).passthrough();

  app.get('/api/v1/admin/outlets', async (request) => paged(request, await service.listOutlets(await authenticate(request), outletQuery.parse(request.query))));
  app.post('/api/v1/admin/outlets', async (request, reply) => reply.code(201).send(envelope(request, await service.createOutlet(await authenticate(request), outletCreateSchema.parse(request.body), request.id))));
  app.patch('/api/v1/admin/outlets/:outlet_id', async (request) => envelope(request, await service.updateOutlet(await authenticate(request), id(request.params, 'outlet_id'), outletUpdateSchema.parse(request.body), request.id)));
  app.get('/api/v1/admin/outlets/:outlet_id/changes', async (request) => envelope(request, await service.outletChanges(await authenticate(request), id(request.params, 'outlet_id'))));
  app.get('/api/v1/admin/products', async (request) => paged(request, await service.listProducts(await authenticate(request), productQuery.parse(request.query))));
  app.post('/api/v1/admin/products', async (request, reply) => reply.code(201).send(envelope(request, await service.createProduct(await authenticate(request), productSchema.parse(request.body), request.id))));
  app.patch('/api/v1/admin/products/:product_id', async (request) => envelope(request, await service.updateProduct(await authenticate(request), id(request.params, 'product_id'), productUpdateSchema.parse(request.body), request.id)));
  app.get('/api/v1/driver/outlets', async (request) => envelope(request, await service.driverOutlets(await authenticate(request), search.parse(request.query).q, search.parse(request.query).service)));
  app.get('/api/v1/marketplace/outlet-search', { config: { rateLimit: { max: 60, timeWindow: '1 minute', keyGenerator: (request: FastifyRequest) => request.ip } } }, async (request) => {
    const query = z.object({ q: text(80, 2), service: z.enum(['ED_FOOD', 'ED_SHOP']).optional() }).passthrough().parse(request.query);
    return envelope(request, await service.publicOutlets(query.q, query.service));
  });
  app.get('/api/v1/driver/products', async (request) => envelope(request, await service.driverProducts(await authenticate(request), search.parse(request.query).q)));
  app.post('/api/v1/driver/outlets/resolve', async (request) => envelope(request, await service.findOrCreateOutlet(await authenticate(request), outletResolveSchema.parse(request.body), request.id)));
  app.post('/api/v1/driver/products/resolve', async (request) => envelope(request, await service.findOrCreateProduct(await authenticate(request), productResolveSchema.parse(request.body), request.id)));
}
