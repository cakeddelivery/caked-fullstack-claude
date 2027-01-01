import { z } from 'zod';
import { normalizeWhatsapp } from '../../shared/security.js';
import { partySchema, recipientPartySchema, resolveDriverOrderParties } from './parties.js';
import { orderFilterFields, REGION_FILTERS } from './list-filter.js';

const text = (max: number, min = 1) => z.string().trim().min(min).max(max);
const phone = z.string().min(8).max(30).transform(normalizeWhatsapp).pipe(z.string().regex(/^\+[1-9]\d{7,14}$/));
const photo = z.string().min(64).max(700_000);
const tariffType = z.enum(['LAMKOT', 'NO_LAMKOT']);
/** Foto nota yang dikirim untuk dibaca AI: hanya gambar JPEG atau PNG dalam bentuk data URL. */
export const notaReadSchema = z.object({ photo: photo.regex(/^data:image\/(jpeg|png);base64,[A-Za-z0-9+/]+={0,2}$/) }).strict();

export const SERVICE_CODES = ['ED_FOOD', 'ED_BIKE', 'ED_SEND', 'ED_SHOP', 'ED_CAR'] as const;
const pricingFields = {
  service_code: z.enum(SERVICE_CODES),
  tariff_type: tariffType,
  route: z.enum(['SEARAH', 'SEJALAN', 'BEDA_ARAH']),
  destination_tariff_type: tariffType.optional(),
  origin_tariff_type: tariffType.optional(),
  order_count: z.number().int().min(0).max(10_000).default(0),
  /** Jumlah item (Ed Shop): jumlah jenis produk yang dibeli. */
  item_count: z.number().int().min(0).max(1_000).default(0),
  extra_stops: z.number().int().min(0).max(1_000).default(0),
  waiting_minutes: z.number().int().min(0).max(1_440).default(0),
  /** Parkir nominal chosen by the driver (Owner, 4 Okt 2026): 0 when none. Capped to keep it a plausible parking fee. */
  parking_amount: z.number().int().min(0).max(50_000).default(0),
  night: z.boolean().default(false),
  rain: z.boolean().default(false),
  out_of_operation: z.boolean().default(false),
  round_trip: z.boolean().default(false),
};

const itemsField = z.array(z.object({ product_id: z.string().uuid(), quantity: z.number().int().min(1).max(999) }).strict()).max(50).default([]);

const sizeNumber = (max: number) => z.number().min(0.1).max(max);
const itemCheckNumbers = { length_cm: sizeNumber(1000), width_cm: sizeNumber(1000), height_cm: sizeNumber(1000), weight_kg: sizeNumber(1000) };
export const itemCheckSchema = z.object({ photo, size_class: z.enum(['KECIL', 'SEDANG', 'BESAR']), ...itemCheckNumbers }).strict();
const itemCheckQuote = z.object(itemCheckNumbers).strict();
const purchaseAmount = z.number().int().min(0).max(100_000_000);
const stopService = z.enum(['ED_FOOD', 'ED_SHOP', 'ED_SEND']);
/** Porsi (Food), dus (Send) or order (Shop) at one place; the order's jumlah order is the total over all places (Owner, 22 Okt 2026). */
const placeQuantity = z.number().int().min(0).max(10_000);
const pickupStop = z.object({ service_code: stopService.optional(), outlet_id: z.string().uuid().optional(), outlet_name: text(160).optional(), address: text(500, 5), region_name: text(120, 2).optional(), purchase_amount: purchaseAmount.optional(), quantity: placeQuantity.optional() }).strict();
/** An Ed Send recipient after the first (Penerima 2...): address, region, how many items and its own Validasi Barang. */
const extraDestination = z.object({ address: text(500, 5), region_name: text(120, 2), recipient_name: text(120).optional(), recipient_whatsapp: phone.optional(), quantity: placeQuantity.optional(), item_check: itemCheckSchema.optional() }).strict();
const quoteExtraDestination = z.object({ region_name: text(120, 2).optional(), quantity: placeQuantity.optional(), item_check: itemCheckQuote.optional() }).strict();
const quotePlace = z.object({ service_code: z.enum(SERVICE_CODES).optional(), region_name: text(120, 2).optional(), quantity: placeQuantity.optional() }).strict();
const driverPartiesSchema = z.object({
  customer_role: z.enum(['SENDER', 'RECIPIENT', 'OTHER', 'CUSTOMER']),
  sender: recipientPartySchema.optional(),
  service_recipient: recipientPartySchema.optional(),
  other_customer: partySchema.optional(),
  delivery_fee_payer: z.enum(['SENDER', 'RECIPIENT']).optional(),
}).strict();

export const quoteSchema = z.object({ ...pricingFields, places: z.array(quotePlace).max(10).default([]), destination_quantity: placeQuantity.optional(), extra_destinations: z.array(quoteExtraDestination).max(9).default([]), order_unit: text(40).optional(), destination_region: text(120, 2), origin_region: text(120, 2).optional(), customer_whatsapp: phone.optional(), items: itemsField, purchase_amount: purchaseAmount.optional(), item_check: itemCheckQuote.optional() }).strict();
export type QuoteRequest = z.infer<typeof quoteSchema>;

export const orderSchema = z
  .object({
    ...pricingFields,
    customer_name: text(120),
    customer_whatsapp: phone,
    parties: driverPartiesSchema,
    pickup: z.object({ service_code: stopService.optional(), outlet_id: z.string().uuid().optional(), outlet_name: text(160).optional(), address: text(500, 5).optional(), region_name: text(120, 2).optional(), /** Outlet Menyusul (Cak Ed, 29 Nov 2026): the customer left the outlet to the driver, who sets it with Tetapkan Outlet once found. */ outlet_pending: z.boolean().optional(), notes: text(300).optional(), purchase_amount: purchaseAmount.optional(), quantity: placeQuantity.optional() }).strict(),
    extra_pickups: z.array(pickupStop).max(9).default([]),
    item_check: itemCheckSchema.optional(),
    items: itemsField,
    destination: z.object({ address: text(500, 5), region_name: text(120, 2), notes: text(300).optional(), quantity: placeQuantity.optional() }).strict(),
    extra_destinations: z.array(extraDestination).max(9).default([]),
    order_unit: text(40).default('Pcs'),
    item_description: text(1000).optional(),
    notes: text(1000).optional(),
    payment_method: z.enum(['CASH_COD', 'BANK_TRANSFER']),
    payment_proof: photo.optional(),
  })
  .strict()
  .superRefine((value, context) => {
    if (value.payment_method === 'BANK_TRANSFER' && !value.payment_proof) context.addIssue({ code: 'custom', path: ['payment_proof'], message: 'Bukti transfer wajib untuk pembayaran transfer.' });
    if (value.item_check && value.service_code !== 'ED_SEND') context.addIssue({ code: 'custom', path: ['item_check'], message: 'Validasi barang hanya untuk Ed Send.' });
    if (value.extra_destinations.length && value.service_code !== 'ED_SEND') context.addIssue({ code: 'custom', path: ['extra_destinations'], message: 'Penerima tambahan hanya untuk Ed Send.' });
    if (value.pickup.outlet_pending) {
      if (value.service_code !== 'ED_FOOD' && value.service_code !== 'ED_SHOP') context.addIssue({ code: 'custom', path: ['pickup', 'outlet_pending'], message: 'Outlet terserah hanya untuk Ed Food dan Ed Shop.' });
      if (!value.pickup.region_name) context.addIssue({ code: 'custom', path: ['pickup', 'region_name'], message: 'Region pencarian wajib diisi.' });
      if (value.pickup.outlet_id || value.pickup.outlet_name || value.pickup.purchase_amount) context.addIssue({ code: 'custom', path: ['pickup', 'outlet_pending'], message: 'Outlet terserah tidak memakai outlet atau pembelian yang sudah diisi.' });
      if (value.extra_pickups.length) context.addIssue({ code: 'custom', path: ['extra_pickups'], message: 'Outlet terserah tidak bisa digabung dengan tempat tambahan. Tambahkan tempat setelah outlet ditetapkan.' });
    } else if (!value.pickup.address && !value.pickup.outlet_id) context.addIssue({ code: 'custom', path: ['pickup', 'address'], message: 'Alamat jemput atau outlet wajib diisi.' });
    if (value.tariff_type === 'NO_LAMKOT' && !value.pickup.region_name && !value.pickup.outlet_id) context.addIssue({ code: 'custom', path: ['pickup', 'region_name'], message: 'Region asal wajib untuk tarif NO LAMKOT.' });
    try {
      const { customer } = resolveDriverOrderParties({ service_code: value.service_code, ...value.parties });
      if (customer.name !== value.customer_name) context.addIssue({ code: 'custom', path: ['customer_name'], message: 'Nama pelanggan harus sesuai dengan pilihan Pelanggan.' });
      if (customer.whatsapp !== value.customer_whatsapp) context.addIssue({ code: 'custom', path: ['customer_whatsapp'], message: 'WhatsApp pelanggan harus sesuai dengan pilihan Pelanggan.' });
    } catch (error) {
      context.addIssue({ code: 'custom', path: ['parties'], message: error instanceof Error ? error.message : 'Data pihak pesanan tidak valid.' });
    }
  });
export type OrderRequest = z.infer<typeof orderSchema>;

export const PROGRESS_TYPES = ['GOING_TO_PICKUP', 'ARRIVED_PICKUP', 'PICKED_UP', 'GOING_TO_CUSTOMER', 'ARRIVED_CUSTOMER', 'COMPLETED'] as const;
export const feePayerChangeSchema = z.object({ delivery_fee_payer: z.enum(['SENDER', 'RECIPIENT']) }).strict();
/** Driver changes how the customer pays after the order exists: cash at the door, or transfer with its proof (Owner, 4 Okt 2026). */
export const paymentChangeSchema = z
  .object({ payment_method: z.enum(['CASH_COD', 'BANK_TRANSFER']), payment_proof: photo.optional() })
  .strict()
  .superRefine((value, context) => {
    if (value.payment_method === 'BANK_TRANSFER' && !value.payment_proof) context.addIssue({ code: 'custom', path: ['payment_proof'], message: 'Bukti transfer wajib untuk pembayaran transfer.' });
  });

const optionalPosition = { latitude: z.number().min(-90).max(90).optional(), longitude: z.number().min(-180).max(180).optional() };
const positionPair = (value: { latitude?: number | undefined; longitude?: number | undefined }): boolean => (value.latitude === undefined) === (value.longitude === undefined);
const POSITION_PAIR = { path: ['latitude'], message: 'Lintang dan bujur dikirim bersamaan.' };

/** A purchase row is named "Outlet 1 — <outlet name> - <address>", so it must fit a full address (500) and outlet name (160), not 160 in all (30 Nov 2026: a long address made Pesanan Diambil fail). */
const PURCHASE_NAME_MAX = 700;

/** Entered when the order reaches Pesanan Diambil (Owner, 5 Okt 2026): the nota popup. Everything is optional. */
export const pickupDetailsSchema = z.object({
  order_count: z.number().int().min(0).max(10_000).optional(),
  item_count: z.number().int().min(0).max(1_000).optional(),
  rain: z.boolean().optional(),
  round_trip: z.boolean().optional(),
  parking_amount: z.number().int().min(0).max(50_000).optional(),
  /** Parkir per outlet, in the order of the pickup places (the first is the order's own pickup) (Owner, 6 Okt 2026). */
  parking_by_place: z.array(z.number().int().min(0).max(50_000)).max(10).optional(),
  /** Satuan of the order (Send: Jumlah barang). Purchases: when true, every purchase row is replaced (Ubah pembelian). */
  order_unit: text(40).optional(),
  purchases_replace: z.boolean().optional(),
  item_description: text(1000).optional(),
  /** Ed Shop Rincian Order (Cak Ed, 29 Nov 2026): total barang dan satuannya, hanya dicatat, tidak mengubah ongkir. */
  goods: z.object({ count: z.number().int().min(1).max(10_000), unit: text(40) }).strict().optional(),
  item_check: itemCheckSchema.optional(),
  /** Charge hujan switched on by hand: a live camera photo of the rain is required (Cak Ed, 22 Nov 2026). */
  rain_photo: photo.optional(),
  /** When and where that photo was taken, read on the phone at the shutter (Cak Ed, 22 Des 2026); a photo that is sent later keeps its own time. */
  rain_photo_info: z.object({ taken_at: z.string().datetime({ offset: true }), ...optionalPosition, accuracy_m: z.number().int().min(0).max(100_000).optional() }).strict().refine(positionPair, POSITION_PAIR).optional(),
  purchases: z.array(z.object({ service_code: stopService.optional(), place_index: z.number().int().min(0).max(20).optional(), name: text(PURCHASE_NAME_MAX), amount: purchaseAmount, quantity: z.number().int().min(1).max(10_000).default(1), unit: text(40).optional() }).strict()).max(10).optional(),
}).strict();

/** Rute & Ongkir Tempat (Owner, 2 Nov 2026): visiting order of the places, a region per place, and the Rute of each NO LAMKOT link. */
const stopKey = z.string().regex(/^[PD]\d{1,2}$/);
export const routePlanSchema = z.object({
  order: z.array(stopKey).min(2).max(25),
  regions: z.record(stopKey, z.string().trim().min(2).max(120)).optional(),
  links: z.record(z.string().regex(/^[PD]\d{1,2}>[PD]\d{1,2}$/), z.enum(['BEDA_ARAH', 'SEARAH', 'SEJALAN'])).optional(),
  /** Charge Tempat per added place (Cak Ed, 22 Nov 2026): false = within 25 m, no charge. Ops Admin and HRD only. */
  charges: z.record(stopKey, z.boolean()).optional(),
  dry_run: z.boolean().optional(),
}).strict();
export type RoutePlanInput = z.infer<typeof routePlanSchema>;

export const pickupPlaceSchema = z.object({ service_code: stopService.optional(), outlet_name: text(160).optional(), address: text(500, 5), region_name: text(120, 2).optional(), over_25m: z.boolean().optional(), latitude: z.number().min(-90).max(90).optional(), longitude: z.number().min(-180).max(180).optional(), accuracy_m: z.number().int().min(0).max(100_000).optional() }).strict();

/**
 * Ganti Outlet / Ganti Alamat (Cak Ed, 22 Nov 2026, poin 10): a place that is closed, sold out or not found, or an address the customer
 * moved, is replaced (or an added place removed) with a camera photo as proof. Outlet reasons are for Food and Shop pickups; address
 * reasons for Send, Bike, Car and every destination.
 */
export const OUTLET_CHANGE_REASONS = ['TUTUP', 'MENU_HABIS', 'TIDAK_DITEMUKAN'] as const;
export const ADDRESS_CHANGE_REASONS = ['PINDAH_PELANGGAN', 'ALAMAT_TIDAK_DITEMUKAN', 'TIDAK_ADA_ORANG'] as const;
export const placeChangeSchema = z.object({
  target: z.enum(['PICKUP', 'DESTINATION']),
  place_index: z.number().int().min(0).max(20),
  reason: z.enum([...OUTLET_CHANGE_REASONS, ...ADDRESS_CHANGE_REASONS]),
  photo,
  remove: z.boolean().optional(),
  /** The outlet picked from the master (Cak Ed, 1 Des 2026): name, address and region then come from the master; without it the outlet is new. */
  outlet_id: z.string().uuid().optional(),
  outlet_name: text(160).optional(),
  address: text(500, 5).optional(),
  region_name: text(120, 2).optional(),
}).strict().superRefine((value, context) => {
  if (value.remove && value.place_index === 0) context.addIssue({ code: 'custom', path: ['remove'], message: 'Tempat utama tidak bisa dihapus, hanya diganti.' });
  if (!value.remove && !value.address) context.addIssue({ code: 'custom', path: ['address'], message: 'Alamat baru wajib diisi.' });
});
export type PlaceChangeInput = z.infer<typeof placeChangeSchema>;

/**
 * Tetapkan Outlet (Cak Ed, 29 Nov 2026, Outlet Menyusul): the driver names the outlet found for an order whose outlet was left to them.
 * An outlet from the master is sent as `outlet_id` (its name, address and region come from the master); a new one is sent by name and
 * address (the app first saves it with /driver/outlets/resolve). The phone's position and a camera photo are required.
 */
export const outletSetSchema = z.object({
  outlet_id: z.string().uuid(),
  region_name: text(120, 2).optional(),
  /** Front photo of the outlet: only a new outlet (one without a point yet) needs it; a listed outlet is checked by the phone's position. */
  photo: photo.optional(),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  accuracy_m: z.number().int().min(0).max(100_000).optional(),
}).strict();
export type OutletSetInput = z.infer<typeof outletSetSchema>;
/** Admin OPS answers an outlet whose ongkir rose above the limit: approve keeps it, reject sends the driver back to searching. */
export const outletApprovalSchema = z.object({ approve: z.boolean(), note: text(300).optional() }).strict();

/** Boncengan (Owner, 21 Okt 2026): the main driver marks the second driver; null removes the boncengan. */
export const boncenganSchema = z.object({ driver_id: z.string().uuid().nullable() }).strict();

/** Validasi Region (Cak Ed, 30 Nov 2026): the position reads as another region, and the driver picks which region the place really is. */
const regionAnswerFields = {
  region_choice: z.string().trim().min(2).max(120).optional(),
  /** The pin the driver placed on the map for that choice (Pilih Di Peta); the chosen region must lie at it. */
  region_point: z.object({ latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180) }).strict().optional(),
};
export const regionCheckSchema = z.object({ latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180), accuracy_m: z.number().min(0).max(100_000).optional(), ...regionAnswerFields }).strict();

export const progressSchema = z
  .object({
    progress_type: z.enum(PROGRESS_TYPES),
    note: text(500).optional(),
    latitude: z.number().min(-90).max(90).optional(),
    longitude: z.number().min(-180).max(180).optional(),
    accuracy_m: z.number().int().min(0).max(100_000).optional(),
    evidence_photo: photo.optional(),
    expected_version: z.number().int().min(1).optional(),
    pickup_details: pickupDetailsSchema.optional(),
    /** Set by the driver app when this step was saved on the phone without signal and is sent later; the gap rule does not apply. */
    queued: z.boolean().optional(),
    /** With `queued`: how long ago the step was pressed, for the charge tunggu. */
    waited_seconds: z.number().int().min(0).max(86_400).optional(),
    ...regionAnswerFields,
  })
  .strict()
  .superRefine((value, context) => {
    if ((value.latitude === undefined) !== (value.longitude === undefined)) context.addIssue({ code: 'custom', path: ['latitude'], message: 'Lintang dan bujur dikirim bersamaan.' });
  });

export const cancelSchema = z.object({ reason_code: z.string().regex(/^[A-Z_]{3,40}$/), note: text(500).optional(), place_count: z.number().int().min(1).max(10).optional(), position_region: z.string().trim().min(2).max(120).optional(), position_lat: z.number().min(-90).max(90).optional(), position_lng: z.number().min(-180).max(180).optional(), accept_fee: z.boolean().optional() }).strict();
export const correctionReviewSchema = z.object({ decision: z.enum(['APPROVE', 'REJECT']), note: z.string().trim().max(300).optional() }).strict();
export const completedCorrectionSchema = z.object({
  delivery_fee: z.number().int().min(0).max(10_000_000).refine((value) => value % 1000 === 0, { message: 'Ongkir kelipatan Rp1.000.' }).optional(),
  rain: z.boolean().optional(), round_trip: z.boolean().optional(),
  parking_amount: z.number().int().min(0).max(500_000).optional(),
  reason: text(300, 3),
}).strict().refine((value) => Object.keys(value).some((key) => key !== 'reason'), { message: 'Tidak ada perubahan.', path: ['delivery_fee'] });
export const rainCheckSchema = z.object({ ...optionalPosition, apply: z.boolean().optional() }).strict().refine(positionPair, POSITION_PAIR);
export const rainPhotoCheckSchema = z.object({ photo }).strict();
export const rainRequestSchema = z.object({ photo, latitude: z.number().min(-90).max(90).optional(), longitude: z.number().min(-180).max(180).optional(), note: text(300).optional() }).strict();
export const rainSetSchema = z.object({ rain: z.boolean(), reason: text(300).min(3) }).strict();
export const rainReviewSchema = z.object({ approve: z.boolean(), note: text(300).optional() }).strict();
export const assignDriverSchema = z.object({ driver_id: z.string().uuid() }).strict();

/** sku_key: the variant combination picked (option names in group order, e.g. "Goreng|Pedas"). Required for a product that has variants.
 * One product may be sent more than once, each line with its own choices and note (Cak Ed, 22 Des 2026). */
const marketplaceItemsField = z.array(z.object({ product_id: z.string().uuid(), quantity: z.number().int().min(1).max(999), option_choice_ids: z.array(z.string().uuid()).max(50).optional(), sku_key: z.string().min(1).max(400).optional(), note: text(120).optional() }).strict()).min(1).max(50);
export const marketplaceQuoteSchema = z.object({ merchant_branch_id: z.string().uuid(), items: marketplaceItemsField, destination_region: text(120, 2) }).strict();
export type MarketplaceQuoteRequest = z.infer<typeof marketplaceQuoteSchema>;
/** Drivers the customer can pick for a Marketplace order (Cak Ed, 13 Nov 2026): who is ON BID, who is free, how long the busy ones take. */
/** A store order names its branch; Ed Bike / Send / Car / Random name their service instead (Cak Ed, 23 Des 2026). */
export const marketplaceDriversSchema = z.object({ merchant_branch_id: z.string().uuid().optional(), service_code: z.enum(['ED_BIKE', 'ED_SEND', 'ED_CAR', 'ED_RANDOM', 'ED_CASH']).optional(), destination_region: text(120, 2), gender: z.enum(['L', 'P']).optional() }).strict()
  .refine((value) => Boolean(value.merchant_branch_id) !== Boolean(value.service_code), { message: 'Isi cabang toko atau layanan.' });
export type MarketplaceDriversRequest = z.infer<typeof marketplaceDriversSchema>;
export const marketplaceOrderSchema = z.object({
  merchant_branch_id: z.string().uuid(), items: marketplaceItemsField,
  /** The driver the customer picked (agreeing to any wait) and/or the gender they asked for. */
  requested_driver_id: z.string().uuid().optional(), requested_gender: z.enum(['L', 'P']).optional(),
  destination: z.object({ address: text(500, 5), region_name: text(120, 2), notes: text(300).optional() }).strict(),
  payment_method: z.enum(['CASH_COD', 'BANK_TRANSFER']), payment_proof: photo.optional(), notes: text(1000).optional(),
}).strict().superRefine((value, context) => {
  if (value.payment_method === 'BANK_TRANSFER' && !value.payment_proof) context.addIssue({ code: 'custom', path: ['payment_proof'], message: 'Bukti transfer wajib untuk pembayaran transfer.' });
});
export type MarketplaceOrderRequest = z.infer<typeof marketplaceOrderSchema>;

/** Keranjang multi toko (Cak Ed, 7 Des 2026): no limit of stores by decision; 30 only guards the request size. One branch appears once. */
const cartStoresField = z.array(z.object({ merchant_branch_id: z.string().uuid(), items: marketplaceItemsField }).strict()).min(1).max(30)
  .refine((stores) => new Set(stores.map((store) => store.merchant_branch_id)).size === stores.length, { message: 'Satu toko hanya boleh muncul sekali di keranjang.' });
export const marketplaceCartQuoteSchema = z.object({ stores: cartStoresField, destination_region: text(120, 2) }).strict();
export type MarketplaceCartQuoteRequest = z.infer<typeof marketplaceCartQuoteSchema>;
export const marketplaceCartOrderSchema = z.object({
  stores: cartStoresField,
  requested_driver_id: z.string().uuid().optional(), requested_gender: z.enum(['L', 'P']).optional(),
  destination: z.object({ address: text(500, 5), region_name: text(120, 2), notes: text(300).optional() }).strict(),
  payment_method: z.enum(['CASH_COD', 'BANK_TRANSFER']), payment_proof: photo.optional(), notes: text(1000).optional(),
}).strict().superRefine((value, context) => {
  if (value.payment_method === 'BANK_TRANSFER' && !value.payment_proof) context.addIssue({ code: 'custom', path: ['payment_proof'], message: 'Bukti transfer wajib untuk pembayaran transfer.' });
});
export type MarketplaceCartOrderRequest = z.infer<typeof marketplaceCartOrderSchema>;
/** Ed Food / Ed Shop join for "Outlet favorit belum ada" (Cak Ed, 13 Des 2026): the customer names an outlet that is not registered and lists the order lines. */
export const CUSTOMER_SERVICE_CODES = ['ED_BIKE', 'ED_SEND', 'ED_CAR', 'ED_RANDOM', 'ED_FOOD', 'ED_SHOP', 'ED_CASH'] as const;
/**
 * Tarik/Setor Tunai (Cak Ed, 23 Des 2026). SETOR names the account the driver transfers to; TARIK names where the customer transfers:
 * 'DRIVER' or the id of a rekening TF Cak Ed. The Nominal has no limit of Cak Ed's own; 1 miliar only keeps the number storable.
 */
const cashInput = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('SETOR'), amount: z.number().int().min(1000).max(1_000_000_000), bank_name: text(60, 2), account_number: z.string().trim().regex(/^\d[\d .-]{3,29}$/, 'Nomor rekening hanya angka.'), account_holder: text(120, 2) }).strict(),
  z.object({ kind: z.literal('TARIK'), amount: z.number().int().min(1000).max(1_000_000_000), pay_to: z.union([z.literal('DRIVER'), z.string().uuid()]) }).strict(),
]);
export type CashRequest = z.infer<typeof cashInput>;
/** The cash block belongs to ED_CASH and only to it. */
function checkCash(value: { service_code: string; cash?: unknown }, context: z.RefinementCtx): void {
  if (value.service_code === 'ED_CASH' && !value.cash) context.addIssue({ code: 'custom', path: ['cash'], message: 'Pilih Setor Tunai atau Tarik Tunai.' });
  if (value.service_code !== 'ED_CASH' && value.cash) context.addIssue({ code: 'custom', path: ['cash'], message: 'Data uang tunai hanya untuk Tarik/Setor Tunai.' });
}
const mapPoint = z.object({ latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180) }).strict();
/** pickup_region_name and the two points are optional: with both points the fare follows the road route (ongkir rute marketplace, Cak Ed 8 Des 2026). */
export const serviceQuoteSchema = z.object({ service_code: z.enum(CUSTOMER_SERVICE_CODES), destination_region: text(120, 2), pickup_region_name: text(120, 2).optional(), pickup_point: mapPoint.optional(), destination_point: mapPoint.optional() }).strict();
export type ServiceQuoteRequest = z.infer<typeof serviceQuoteSchema>;
const SCHEDULE_MAX_AHEAD_MS = 30 * 24 * 3_600_000;
export const serviceOrderSchema = z.object({
  service_code: z.enum(CUSTOMER_SERVICE_CODES),
  customer_name: text(120).optional(), customer_whatsapp: phone.optional(),
  pickup: z.object({ address: text(500, 5).optional(), region_name: text(120, 2).optional(), notes: text(300).optional(), latitude: z.number().min(-90).max(90).optional(), longitude: z.number().min(-180).max(180).optional() }).strict(),
  outlet: z.object({ id: z.string().uuid().optional(), name: text(120, 2) }).strict().optional(),
  items: z.array(z.object({ name: text(120, 2), quantity: z.number().int().min(1).max(10000), unit: text(30).optional() }).strict()).min(1).max(40).optional(),
  destination: z.object({ address: text(500, 5), region_name: text(120, 2), notes: text(300).optional(), latitude: z.number().min(-90).max(90).optional(), longitude: z.number().min(-180).max(180).optional() }).strict(),
  recipient: z.object({ name: text(120, 2), whatsapp: phone }).strict().optional(),
  item_description: text(1000, 3).optional(),
  passenger_count: z.number().int().min(1).max(6).optional(),
  /** The driver the customer picked (Ed Bike / Send / Car / Random). */
  requested_driver_id: z.string().uuid().optional(),
  scheduled_pickup_at: z.string().datetime({ offset: true }).optional(),
  cash: cashInput.optional(),
  payment_method: z.enum(['CASH_COD', 'BANK_TRANSFER']), payment_proof: photo.optional(), notes: text(1000).optional(),
}).strict().superRefine((value, context) => {
  checkCash(value, context);
  // Tarik/Setor Tunai: the server sets how it is paid, and the proof of a Tarik transfer may follow later.
  if (value.service_code !== 'ED_CASH' && value.payment_method === 'BANK_TRANSFER' && !value.payment_proof) context.addIssue({ code: 'custom', path: ['payment_proof'], message: 'Bukti transfer wajib untuk pembayaran transfer.' });
  const marketplaceFood = value.service_code === 'ED_FOOD' || value.service_code === 'ED_SHOP';
  const pointed = value.pickup.latitude !== undefined && value.pickup.longitude !== undefined;
  if ((value.pickup.latitude === undefined) !== (value.pickup.longitude === undefined)) context.addIssue({ code: 'custom', path: ['pickup'], message: 'Isi titik peta lengkap (latitude dan longitude).' });
  if (marketplaceFood) {
    if (!value.outlet) context.addIssue({ code: 'custom', path: ['outlet'], message: 'Nama outlet atau toko wajib.' });
    if (!value.items) context.addIssue({ code: 'custom', path: ['items'], message: 'Isi minimal satu pesanan.' });
    if (!value.pickup.address && !pointed) context.addIssue({ code: 'custom', path: ['pickup', 'address'], message: 'Isi alamat atau pilih lokasi di peta.' });
    if (value.recipient) context.addIssue({ code: 'custom', path: ['recipient'], message: 'Data penerima hanya untuk Ed Send.' });
    if (value.item_description) context.addIssue({ code: 'custom', path: ['item_description'], message: 'Gunakan daftar pesanan.' });
  } else {
    if (!value.pickup.address) context.addIssue({ code: 'custom', path: ['pickup', 'address'], message: 'Alamat jemput wajib.' });
    if (value.outlet || value.items) context.addIssue({ code: 'custom', path: ['items'], message: 'Daftar pesanan hanya untuk Ed Food dan Ed Shop.' });
  }
  if (value.requested_driver_id && (marketplaceFood || value.scheduled_pickup_at)) context.addIssue({ code: 'custom', path: ['requested_driver_id'], message: 'Pilih driver tidak tersedia untuk pesanan ini.' });
  if (value.service_code === 'ED_SEND' || marketplaceFood) {
    // Recipient and package detail are optional: WhatsApp drafts may only contain sender/customer and route.
  } else if (value.service_code === 'ED_RANDOM') {
    // Ed-Random (Cak Ed, 9 Des 2026): item_description carries "Butuh Bantuan Apa?", required; the help is at one place, so no recipient.
    if (!value.item_description) context.addIssue({ code: 'custom', path: ['item_description'], message: 'Butuh bantuan apa wajib diisi.' });
    if (value.recipient) context.addIssue({ code: 'custom', path: ['recipient'], message: 'Data penerima hanya untuk Ed Send.' });
  } else {
    if (value.recipient) context.addIssue({ code: 'custom', path: ['recipient'], message: 'Data penerima hanya untuk Ed Send.' });
    if (value.item_description) context.addIssue({ code: 'custom', path: ['item_description'], message: 'Detail barang hanya untuk Ed Send.' });
  }
  if (value.service_code === 'ED_CAR') {
    if (!value.passenger_count) context.addIssue({ code: 'custom', path: ['passenger_count'], message: 'Jumlah penumpang wajib untuk Ed Car.' });
  } else if (value.passenger_count) context.addIssue({ code: 'custom', path: ['passenger_count'], message: 'Jumlah penumpang hanya untuk Ed Car.' });
  if (value.scheduled_pickup_at) {
    if (value.service_code !== 'ED_CAR' && value.service_code !== 'ED_RANDOM') context.addIssue({ code: 'custom', path: ['scheduled_pickup_at'], message: 'Jadwal hanya untuk Ed Car dan Ed-Random.' });
    else {
      const at = new Date(value.scheduled_pickup_at).getTime();
      if (at <= Date.now()) context.addIssue({ code: 'custom', path: ['scheduled_pickup_at'], message: 'Jadwal jemput harus di masa depan.' });
      else if (at > Date.now() + SCHEDULE_MAX_AHEAD_MS) context.addIssue({ code: 'custom', path: ['scheduled_pickup_at'], message: 'Jadwal jemput maksimal 30 hari ke depan.' });
    }
  }
});
export type ServiceOrderRequest = z.infer<typeof serviceOrderSchema>;

// "Order manual" from the Admin (Owner request, 28 Sep 2026): a Customer/WhatsApp order typed in by an admin. It is
// priced from the destination region like every Customer-facing order and starts at WAITING_ADMIN (AGENTS.md 5.2).
export const ADMIN_SERVICE_CODES = ['ED_FOOD', 'ED_BIKE', 'ED_SEND', 'ED_SHOP', 'ED_CAR', 'ED_RANDOM', 'ED_CASH'] as const;
export const adminQuoteSchema = z.object({ pickup_region: text(120, 2).optional().catch(undefined), extra_pickups: z.array(z.object({ region_name: text(120, 2).optional().catch(undefined) }).strict()).max(9).optional(), service_code: z.enum(ADMIN_SERVICE_CODES), destination_region: text(120, 2), purchase_amount: purchaseAmount.optional(), rain: z.boolean().optional(),
  // Only finds the customer's voucher: a number still being typed gives the price without one.
  customer_whatsapp: phone.optional().catch(undefined) }).strict();
/** Charge hujan for Admin and Owner (Cak Ed, 29 Nov 2026): weather is read at the pickup point, else the pickup region, else the destination point or region. */
export const adminRainLookupSchema = z.object({
  pickup_region: text(120, 2).optional(), destination_region: text(120, 2).optional(),
  latitude: z.number().min(-90).max(90).optional(), longitude: z.number().min(-180).max(180).optional(),
}).strict().refine((value) => (value.latitude === undefined) === (value.longitude === undefined), { path: ['latitude'], message: 'Lintang dan bujur dikirim bersamaan.' })
  .refine((value) => value.latitude !== undefined || value.pickup_region !== undefined || value.destination_region !== undefined, { path: ['destination_region'], message: 'Isi region atau titik lokasi.' });
export type AdminRainLookupRequest = z.infer<typeof adminRainLookupSchema>;
export type AdminQuoteRequest = z.infer<typeof adminQuoteSchema>;
/** Cek Ongkir (Owner, 5 Okt 2026): a read-only price check for Ops Admin. Nothing is saved. */
export const shippingCheckSchema = z.object({
  service_code: z.enum(ADMIN_SERVICE_CODES),
  tariff_type: tariffType,
  // The route is asked only for NO LAMKOT (Owner, 6 Okt 2026); LAMKOT ignores it.
  route: z.enum(['SEARAH', 'SEJALAN', 'BEDA_ARAH']).default('BEDA_ARAH'),
  destination_region: text(120, 2),
  origin_region: text(120, 2).optional(),
  order_count: z.number().int().min(0).max(10_000).default(0),
  item_count: z.number().int().min(0).max(1_000).default(0),
  order_unit: text(40).optional(),
  rain: z.boolean().default(false),
  round_trip: z.boolean().default(false),
  item_check: itemCheckQuote.optional(),
  // Cek Ongkir banyak tempat (Cak Ed, 8 Des 2026): the places' charges come from route-places analysis; base_region = tujuan terakhir on a LAMKOT order.
  base_region: text(120, 2).optional(),
  extra_stops: z.number().int().min(0).max(200).default(0),
  extra_stop_amount: z.number().int().min(0).max(100_000_000).default(0),
}).strict();
export type ShippingCheckRequest = z.infer<typeof shippingCheckSchema>;
export const adminOrderSchema = z.object({
  service_code: z.enum(ADMIN_SERVICE_CODES), customer_name: text(120), customer_whatsapp: phone,
  pickup: z.object({ address: text(500, 5), region_name: text(120, 2).optional(), notes: text(300).optional() }).strict(),
  // Peta Region tahap B (Cak Ed, 29 Nov 2026): the destination point picked on the map, kept with the order for the region check at Tiba (tahap C).
  destination: z.object({ address: text(500, 5), region_name: text(120, 2), notes: text(300).optional(), latitude: z.number().min(-90).max(90).optional(), longitude: z.number().min(-180).max(180).optional(), accuracy_m: z.number().int().min(0).max(100_000).optional() }).strict()
    .refine((value) => (value.latitude === undefined) === (value.longitude === undefined), { path: ['latitude'], message: 'Lintang dan bujur dikirim bersamaan.' }),
  // Order banyak tempat (Cak Ed, 1 Jan 2027): tempat kedua dan seterusnya, hanya untuk Ed Food dan Ed Shop.
  extra_pickups: z.array(z.object({ outlet_name: text(160).optional(), address: text(500, 3), region_name: text(120, 2).optional() }).strict()).max(9).optional(),
  recipient: z.object({ name: text(120, 2), whatsapp: phone }).strict().optional(),
  item_description: text(1000, 3).optional(), passenger_count: z.number().int().min(1).max(6).optional(), scheduled_pickup_at: z.string().datetime({ offset: true }).optional(),
  purchase_amount: purchaseAmount.optional(),
  // Charge hujan (Cak Ed, 29 Nov 2026): the form fills it from the weather reading; switching it on against the reading needs a reason.
  rain: z.boolean().optional(), rain_reason: text(300).optional(),
  // Cak Ed, 30 Nov 2026: a driver picked in Order Manual is assigned right away (one step); empty keeps the usual waiting-for-admin flow.
  driver_id: z.string().uuid().optional(),
  // Panel Order (Cak Ed, 30 Des 2026): the admin picks per order — tunjuk driver sendiri, or lelang Gacor dulu.
  assignment_mode: z.enum(['MANUAL', 'AUCTION_GACOR']).optional(),
  entry_source: z.enum(['PANEL', 'WEB']).optional(),
  cash: cashInput.optional(),
  payment_method: z.enum(['CASH_COD', 'BANK_TRANSFER']), payment_proof: photo.optional(), notes: text(1000).optional(),
}).strict().superRefine((value, context) => {
  checkCash(value, context);
  if (value.service_code === 'ED_SEND' && !value.item_description) context.addIssue({ code: 'custom', path: ['item_description'], message: 'Detail barang wajib untuk Ed Send.' });
  if (value.service_code === 'ED_RANDOM' && !value.item_description) context.addIssue({ code: 'custom', path: ['item_description'], message: 'Butuh bantuan apa wajib diisi.' });
  const shopping = value.service_code === 'ED_FOOD' || value.service_code === 'ED_SHOP';
  if (value.extra_pickups?.length && !shopping) context.addIssue({ code: 'custom', path: ['extra_pickups'], message: 'Banyak tempat hanya untuk Ed Food dan Ed Shop.' });
  if (value.service_code !== 'ED_SEND' && value.service_code !== 'ED_RANDOM' && (value.recipient || (value.item_description && !shopping))) context.addIssue({ code: 'custom', path: ['recipient'], message: 'Penerima hanya untuk Ed Send; detail order hanya untuk Food, Shop, Send, dan Random.' });
  if (value.passenger_count && value.service_code !== 'ED_CAR' && value.service_code !== 'ED_BIKE') context.addIssue({ code: 'custom', path: ['passenger_count'], message: 'Jumlah penumpang hanya untuk Ed Bike dan Ed Car.' });
  if (value.service_code === 'ED_RANDOM' && value.recipient) context.addIssue({ code: 'custom', path: ['recipient'], message: 'Penerima hanya untuk Ed Send.' });
  if (value.service_code === 'ED_CAR' && !value.passenger_count) context.addIssue({ code: 'custom', path: ['passenger_count'], message: 'Jumlah penumpang wajib untuk Ed Car.' });
  if (value.service_code !== 'ED_CAR' && value.scheduled_pickup_at && value.service_code !== 'ED_RANDOM') context.addIssue({ code: 'custom', path: ['scheduled_pickup_at'], message: 'Jadwal hanya untuk Ed Car dan Ed-Random.' });
  if (value.purchase_amount && value.service_code !== 'ED_FOOD' && value.service_code !== 'ED_SHOP') context.addIssue({ code: 'custom', path: ['purchase_amount'], message: 'Total pembelian hanya untuk Ed Food dan Ed Shop.' });
  if (value.scheduled_pickup_at && new Date(value.scheduled_pickup_at).getTime() <= Date.now()) context.addIssue({ code: 'custom', path: ['scheduled_pickup_at'], message: 'Jadwal jemput harus di masa depan.' });
  if (value.assignment_mode === 'MANUAL' && !value.driver_id) context.addIssue({ code: 'custom', path: ['driver_id'], message: 'Pilih driver yang ditunjuk.' });
  if (value.assignment_mode === 'AUCTION_GACOR' && value.driver_id) context.addIssue({ code: 'custom', path: ['driver_id'], message: 'Lelang Gacor tidak memakai driver pilihan.' });
});
export type AdminOrderRequest = z.infer<typeof adminOrderSchema>;
export const orderListQuery =z.object({ scope: z.enum(['active', 'history']).default('active'), limit: z.coerce.number().int().min(1).max(100).default(20), cursor: z.string().max(400).optional(), ...orderFilterFields }).strict();
export const adminOrderListQuery = z
  .object({ status: z.enum(['ACTIVE', 'COMPLETED', 'CANCELLED', 'WAITING_ADMIN']).optional(), scope: z.enum(['PANEL_TODAY']).optional(), driver_id: z.string().uuid().optional(), customer_id: z.string().uuid().optional(), q: text(60).optional(), limit: z.coerce.number().int().min(1).max(100).default(25), cursor: z.string().max(400).optional(), region_check: z.enum(REGION_FILTERS).optional(), ...orderFilterFields })
  .strict();

export const correctionSchema = z.object({
  customer_name: text(120).optional(), pickup_address: text(500, 5).optional(), destination_address: text(500, 5).optional(),
  item_description: text(1000).nullable().optional(), notes: text(1000).nullable().optional(), reason: text(300, 3),
}).strict().refine((value) => Object.keys(value).some((key) => key !== 'reason'), { message: 'Tidak ada perubahan.', path: ['notes'] });
