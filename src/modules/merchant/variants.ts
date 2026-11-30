import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { FileStorage } from '../../adapters/storage.js';
import type { Database, Transaction } from '../../db/client.js';
import { fileAssets, merchantBranches, merchantProductPhotos, merchantProductSkus, merchantProductVariantGroups, merchantProductVariantOptions, merchantProducts } from '../../db/schema.js';
import { writeAudit } from '../../shared/audit.js';
import { AppError } from '../../shared/errors.js';
import { decodeImageDataUrl } from '../../shared/images.js';
import type { Principal } from '../auth/service.js';
import { requireOwnMerchant } from './access.js';

/** Owner decisions (5 Okt 2026): up to 3 variant groups; every combination is priced; nothing unsold is left out; up to 9 photos. */
export const VARIANT_LIMITS = { groups: 3, optionsPerGroup: 12, combinations: 200, photos: 9 } as const;
const PERMISSION = 'merchant.manage.own' as const;
const name = (max: number) => z.string().trim().min(1).max(max).refine((value) => !value.includes('|'), 'Nama tidak boleh memakai tanda |.');

export const variantSchema = z.object({
  groups: z.array(z.object({ name: name(40), options: z.array(name(60)).min(1).max(VARIANT_LIMITS.optionsPerGroup) }).strict())
    .min(1).max(VARIANT_LIMITS.groups),
  // One row per combination, keyed by the option names in group order (e.g. "Goreng|Pedas"). Price is required for each.
  skus: z.array(z.object({ key: z.string().max(400), price: z.number().int().min(0).max(100_000_000), status: z.enum(['ACTIVE', 'INACTIVE']) }).strict()),
}).strict();
export type VariantInput = z.infer<typeof variantSchema>;

/** Cartesian product of the groups' options, as option-name lists in group order. */
export function combinations(groups: { options: string[] }[]): string[][] {
  return groups.reduce<string[][]>((acc, group) => acc.flatMap((prefix) => group.options.map((option) => [...prefix, option])), [[]]);
}

/** Validates the whole matrix before anything is written: no duplicate names, every combination priced exactly once. */
export function checkVariants(input: VariantInput): { combos: string[][] } {
  const groupNames = input.groups.map((group) => group.name.toLowerCase());
  if (new Set(groupNames).size !== groupNames.length) throw new AppError(422, 'VARIANT_INVALID', 'Nama grup variasi tidak boleh sama.');
  for (const group of input.groups) {
    const options = group.options.map((option) => option.toLowerCase());
    if (new Set(options).size !== options.length) throw new AppError(422, 'VARIANT_INVALID', 'Opsi di dalam satu grup tidak boleh sama: ' + group.name + '.');
  }
  const combos = combinations(input.groups);
  if (combos.length > VARIANT_LIMITS.combinations) throw new AppError(422, 'VARIANT_TOO_MANY', 'Kombinasi variasi terlalu banyak (maksimal ' + VARIANT_LIMITS.combinations + '). Kurangi opsi.');
  const expected = new Set(combos.map((combo) => combo.join('|')));
  const given = input.skus.map((sku) => sku.key);
  if (new Set(given).size !== given.length) throw new AppError(422, 'VARIANT_INVALID', 'Ada kombinasi yang diisi dua kali.');
  const missing = [...expected].filter((key) => !given.includes(key));
  const unknown = given.filter((key) => !expected.has(key));
  if (missing.length || unknown.length) throw new AppError(422, 'VARIANT_INCOMPLETE', 'Setiap kombinasi wajib punya harga. Kurang ' + missing.length + ' kombinasi, dan ' + unknown.length + ' kombinasi tidak dikenal.', { missing: missing.slice(0, 20) });
  return { combos };
}

/** Variant groups, options, and the full SKU matrix of a product, as the portal and the store page read them. */
export async function readVariants(store: Database | Transaction, productId: string) {
  const groups = await store.select().from(merchantProductVariantGroups).where(and(eq(merchantProductVariantGroups.merchantProductId, productId), isNull(merchantProductVariantGroups.deletedAt))).orderBy(asc(merchantProductVariantGroups.sortOrder));
  const options = groups.length ? await store.select().from(merchantProductVariantOptions).where(inArray(merchantProductVariantOptions.groupId, groups.map((group) => group.id))).orderBy(asc(merchantProductVariantOptions.sortOrder)) : [];
  const skus = await store.select().from(merchantProductSkus).where(and(eq(merchantProductSkus.merchantProductId, productId), isNull(merchantProductSkus.deletedAt))).orderBy(asc(merchantProductSkus.comboKey));
  return {
    groups: groups.map((group) => ({ name: group.name, options: options.filter((option) => option.groupId === group.id).map((option) => option.name) })),
    skus: skus.map((sku) => ({ key: sku.comboKey, label: sku.label, price: sku.price, status: sku.status })),
  };
}

/** The product's base price follows its cheapest sold combination, so listings and old screens still show a real price. */
export function lowestSoldPrice(skus: { price: number; status: string }[]): number | null {
  const sold = skus.filter((sku) => sku.status === 'ACTIVE').map((sku) => sku.price);
  return sold.length ? Math.min(...sold) : null;
}

export function createVariantService(db: Database, storage: FileStorage) {
  return {
    async getVariants(principal: Principal, productId: string) {
      const { merchant } = await requireOwnMerchant(db, principal, PERMISSION);
      await ownProduct(db, merchant.id, productId);
      return readVariants(db, productId);
    },

    async saveVariants(principal: Principal, productId: string, input: VariantInput, requestId: string) {
      const { actor, merchant } = await requireOwnMerchant(db, principal, PERMISSION);
      await ownProduct(db, merchant.id, productId);
      const { combos } = checkVariants(input);
      const priceByKey = new Map(input.skus.map((sku) => [sku.key, sku]));
      return db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'merchant-variants:' + productId}))`);
        const before = await readVariants(tx, productId);
        // Groups and options are rebuilt from the input; the SKU matrix is rewritten in full, so it never drifts from the groups.
        const oldGroups = await tx.select({ id: merchantProductVariantGroups.id }).from(merchantProductVariantGroups).where(eq(merchantProductVariantGroups.merchantProductId, productId));
        if (oldGroups.length) await tx.delete(merchantProductVariantOptions).where(inArray(merchantProductVariantOptions.groupId, oldGroups.map((group) => group.id)));
        await tx.delete(merchantProductVariantGroups).where(eq(merchantProductVariantGroups.merchantProductId, productId));
        await tx.delete(merchantProductSkus).where(eq(merchantProductSkus.merchantProductId, productId));
        for (const [index, group] of input.groups.entries()) {
          const [row] = await tx.insert(merchantProductVariantGroups).values({ merchantProductId: productId, name: group.name.trim(), sortOrder: index }).returning({ id: merchantProductVariantGroups.id });
          await tx.insert(merchantProductVariantOptions).values(group.options.map((option, optionIndex) => ({ groupId: row!.id, name: option.trim(), sortOrder: optionIndex })));
        }
        const rows = combos.map((combo) => {
          const key = combo.join('|');
          const sku = priceByKey.get(key)!;
          return { merchantProductId: productId, comboKey: key, label: combo.join(' · '), price: sku.price, status: sku.status };
        });
        if (rows.length) await tx.insert(merchantProductSkus).values(rows);
        const sold = rows.filter((row) => row.status === 'ACTIVE').map((row) => row.price);
        await tx.update(merchantProducts).set({ price: sold.length ? Math.min(...sold) : 0, updatedAt: new Date() }).where(eq(merchantProducts.id, productId));
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'merchant.product.variants_saved', entityType: 'merchant_product', entityId: productId, before, after: { groups: input.groups.length, combinations: rows.length, sold: sold.length } });
        return readVariants(tx, productId);
      });
    },

    async addPhoto(principal: Principal, productId: string, image: string, requestId: string) {
      const { actor, merchant } = await requireOwnMerchant(db, principal, PERMISSION);
      await ownProduct(db, merchant.id, productId);
      const decoded = decodeImageDataUrl(image, 'foto produk', 700_000);
      const stored = await storage.put(decoded.bytes, decoded.extension, 'products'); // uploaded before the transaction opens (perf audit, 13 Okt 2026)
      return db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${'merchant-photos:' + productId}))`);
        const existing = await tx.select({ id: merchantProductPhotos.id, sortOrder: merchantProductPhotos.sortOrder }).from(merchantProductPhotos).where(eq(merchantProductPhotos.merchantProductId, productId)).orderBy(asc(merchantProductPhotos.sortOrder));
        if (existing.length >= VARIANT_LIMITS.photos) throw new AppError(422, 'PHOTO_LIMIT', 'Satu produk maksimal ' + VARIANT_LIMITS.photos + ' foto.');
        const [asset] = await tx.insert(fileAssets).values({ objectKey: stored.objectKey, mimeType: decoded.mimeType, sizeBytes: stored.sizeBytes, checksum: stored.checksum, ownerType: 'MERCHANT_PRODUCT', ownerId: productId, uploadedBy: actor.user.id, visibility: 'PUBLIC' }).returning({ id: fileAssets.id });
        const nextOrder = existing.length ? Math.max(...existing.map((row) => row.sortOrder)) + 1 : 0;
        const [photo] = await tx.insert(merchantProductPhotos).values({ merchantProductId: productId, photoAssetId: asset!.id, sortOrder: nextOrder }).returning({ id: merchantProductPhotos.id });
        // The first photo doubles as the product's main photo, the one listings show.
        if (!existing.length) await tx.update(merchantProducts).set({ photoAssetId: asset!.id, updatedAt: new Date() }).where(eq(merchantProducts.id, productId));
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'merchant.product.photo_added', entityType: 'merchant_product', entityId: productId, after: { photos: existing.length + 1 } });
        return { id: photo!.id, count: existing.length + 1 };
      });
    },

    async deletePhoto(principal: Principal, productId: string, photoId: string, requestId: string) {
      const { actor, merchant } = await requireOwnMerchant(db, principal, PERMISSION);
      await ownProduct(db, merchant.id, productId);
      return db.transaction(async (tx) => {
        const [photo] = await tx.select().from(merchantProductPhotos).where(and(eq(merchantProductPhotos.id, photoId), eq(merchantProductPhotos.merchantProductId, productId)));
        if (!photo) throw new AppError(404, 'NOT_FOUND', 'Foto tidak ditemukan.');
        // Every product keeps at least one photo (Owner, 30 Nov 2026): replace it by adding a new one first, then remove the old one.
        const [{ total } = { total: 0 }] = await tx.select({ total: sql<number>`count(*)::int` }).from(merchantProductPhotos).where(eq(merchantProductPhotos.merchantProductId, productId));
        if (total <= 1) throw new AppError(422, 'PHOTO_REQUIRED', 'Produk Wajib Punya Minimal 1 Foto. Tambahkan Foto Baru Dulu, Lalu Hapus Yang Lama.');
        await tx.delete(merchantProductPhotos).where(eq(merchantProductPhotos.id, photoId));
        const remaining = await tx.select({ assetId: merchantProductPhotos.photoAssetId }).from(merchantProductPhotos).where(eq(merchantProductPhotos.merchantProductId, productId)).orderBy(asc(merchantProductPhotos.sortOrder)).limit(1);
        await tx.update(merchantProducts).set({ photoAssetId: remaining[0]?.assetId ?? null, updatedAt: new Date() }).where(eq(merchantProducts.id, productId));
        await writeAudit(tx, { correlationId: requestId, actorId: actor.user.id, action: 'merchant.product.photo_removed', entityType: 'merchant_product', entityId: productId, before: { photo_id: photoId } });
        return { id: photoId, deleted: true };
      });
    },

    /** Public photo of a product from an ACTIVE merchant, only when it is PUBLIC. Nothing else of the merchant is reachable. */
    async publicPhoto(productId: string, photoId: string) {
      const [row] = await db.select({ assetId: merchantProductPhotos.photoAssetId }).from(merchantProductPhotos)
        .innerJoin(merchantProducts, eq(merchantProducts.id, merchantProductPhotos.merchantProductId))
        .where(and(eq(merchantProductPhotos.id, photoId), eq(merchantProductPhotos.merchantProductId, productId), eq(merchantProducts.status, 'ACTIVE'), isNull(merchantProducts.deletedAt)));
      if (!row) throw new AppError(404, 'NOT_FOUND', 'Foto belum tersedia.');
      const [asset] = await db.select().from(fileAssets).where(and(eq(fileAssets.id, row.assetId), eq(fileAssets.visibility, 'PUBLIC'), isNull(fileAssets.deletedAt)));
      if (!asset) throw new AppError(404, 'NOT_FOUND', 'Foto belum tersedia.');
      return { bytes: await storage.read(asset.objectKey), mimeType: asset.mimeType };
    },

    /** The merchant's own photos, in order, for the portal (the file itself comes from photoFile). */
    async listPhotos(principal: Principal, productId: string) {
      const { merchant } = await requireOwnMerchant(db, principal, PERMISSION);
      await ownProduct(db, merchant.id, productId);
      return db.select({ id: merchantProductPhotos.id, sort_order: merchantProductPhotos.sortOrder }).from(merchantProductPhotos).where(eq(merchantProductPhotos.merchantProductId, productId)).orderBy(asc(merchantProductPhotos.sortOrder));
    },

    /** One of the merchant's own photos, for the portal preview. Works even while the product is inactive. */
    async photoFile(principal: Principal, productId: string, photoId: string) {
      const { merchant } = await requireOwnMerchant(db, principal, PERMISSION);
      await ownProduct(db, merchant.id, productId);
      const [row] = await db.select({ assetId: merchantProductPhotos.photoAssetId }).from(merchantProductPhotos).where(and(eq(merchantProductPhotos.id, photoId), eq(merchantProductPhotos.merchantProductId, productId)));
      if (!row) throw new AppError(404, 'NOT_FOUND', 'Foto tidak ditemukan.');
      const [asset] = await db.select().from(fileAssets).where(and(eq(fileAssets.id, row.assetId), isNull(fileAssets.deletedAt)));
      if (!asset) throw new AppError(404, 'NOT_FOUND', 'Foto tidak ditemukan.');
      return { bytes: await storage.read(asset.objectKey), mimeType: asset.mimeType };
    },

    /** Photos of a product for the portal and the store page, in order. */
    async photos(store: Database | Transaction, productId: string) {
      return store.select({ id: merchantProductPhotos.id, sort_order: merchantProductPhotos.sortOrder }).from(merchantProductPhotos).where(eq(merchantProductPhotos.merchantProductId, productId)).orderBy(asc(merchantProductPhotos.sortOrder));
    },
  };
}

async function ownProduct(db: Database, merchantId: string, productId: string) {
  const [row] = await db.select({ id: merchantProducts.id }).from(merchantProducts).innerJoin(merchantBranches, eq(merchantBranches.id, merchantProducts.merchantBranchId))
    .where(and(eq(merchantProducts.id, productId), eq(merchantBranches.merchantId, merchantId), isNull(merchantProducts.deletedAt)));
  if (!row) throw new AppError(404, 'NOT_FOUND', 'Produk tidak ditemukan.');
  return row;
}

