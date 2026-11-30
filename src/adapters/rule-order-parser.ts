import { normalizeWhatsapp } from '../shared/security.js';
import { rawParseSchema, type OrderParser, type ParserContext, type RawParse } from './order-parser.js';
import { localOrderDraft } from '../web/ui/order-draft-parser.js';
import { findDraftWhatsapp } from '../web/ui/whatsapp.js';
import { cleanOutletName } from '../web/ui/outlet-name.js';
import { detectOrderService, filterServiceDraft } from '../web/ui/order-service-schema.js';

/** Chat filler that follows a place name: a standalone "ya", or a payment or WhatsApp clause after it. */
const CHAT_TAIL_RE = /(?:,?\s+ya+\b|,\s*(?:bayar|cod|tf|transfer)\b|,?\s*\b(?:wa|whatsapp)\b\s*:?\s*\+?\d).*$/is;
/** "ke <tempat>" / "menuju <tempat>" / "antar ke <tempat>", stopping at common sentence breaks. */
const DESTINATION_RE = /\b(?:ke|menuju|antar\s+ke)\s+([^.,!?\n]{2,80})/i;
/** "dari <tempat>" / "ambil di <tempat>" / "jemput di <tempat>" for the pickup side. */
const PICKUP_RE = /\b(?:dari|ambil\s+di|jemput\s+di)\s+([^.,!?\n]{2,80})/i;
const COD_WORDS = /\b(cod|tunai|cash|bayar\s+ditempat)\b/i;
const TRANSFER_WORDS = /\b(transfer|tf|qris)\b/i;

// The semi-structured "•Label (catatan) : value" template Cak Ed drivers/admins commonly paste from WhatsApp
// (e.g. "•Nama Pelanggan : Budi", "•Alamat Pengantaran (Lengkap) : Jl. ..."). Reading these labeled lines directly
// is far more reliable than the generic keyword regexes below, whenever the chat happens to use this template.
const LABELS = {
  customerName: /nama\s*pelanggan/i,
  destinationAddress: /alamat\s*(?:pengantaran|tujuan|antar)/i,
  pickupAddress: /alamat\s*(?:dan\s*nama\s*)?tempat\s*pembelian|alamat\s*(?:jemput|ambil|pembelian)/i,
  itemDescription: /detail\s*pesanan/i,
  notes: /ket(?:erangan)?\.?\s*khusus/i,
};

/** Pulls the value after a labeled template line, tolerating stray "•"/"*" bullets and bold markers around the
 * label and right after the separator (":" or, for a mis-typed line, "."). Returns null if the label isn't found
 * on any line, or its value is empty. */
function labeledValue(text: string, label: RegExp): string | null {
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim().replace(/^[•*\-\s]+/, '');
    const labelMatch = label.exec(line);
    if (!labelMatch) continue;
    const rest = line.slice(labelMatch.index + labelMatch[0].length);
    const valueMatch = /^[^:.\n]{0,40}[:.]\s*\*{0,3}\s*(.+)$/.exec(rest);
    const value = valueMatch?.[1]?.trim().replace(/[,*]+$/, '').trim();
    if (value) return value;
  }
  return null;
}

const normalizeText = (value: string) => value.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();

function findService(text: string, services: ParserContext['services']): string | null {
  const normalized = normalizeText(text);
  for (const service of services) {
    if (normalizeText(service.code).length >= 3 && normalized.includes(normalizeText(service.code))) return service.code;
    if (normalizeText(service.name).length >= 3 && normalized.includes(normalizeText(service.name))) return service.code;
  }
  return null;
}

function findRegion(text: string, regions: string[]): string | null {
  const normalized = normalizeText(text);
  // Longest name first, so "Lamongan Kota" wins over a shorter region that happens to be a substring of it.
  const sorted = [...regions].sort((a, b) => b.length - a.length);
  for (const region of sorted) {
    if (normalizeText(region).length >= 3 && normalized.includes(normalizeText(region))) return region;
  }
  return null;
}

/** For each catalog product mentioned in the text, look for a standalone number within a few words of it as the quantity. */
function findItems(text: string, products: ParserContext['products']): { product_id: string; quantity: number }[] {
  const items: { product_id: string; quantity: number }[] = [];
  const normalized = normalizeText(text);
  for (const product of products) {
    const name = normalizeText(product.name);
    if (name.length < 3) continue;
    const index = normalized.indexOf(name);
    if (index < 0) continue;
    const window = normalized.slice(Math.max(0, index - 12), index + name.length + 12);
    const match = /\b(\d{1,3})\b/.exec(window);
    const quantity = match ? Math.max(1, Math.min(999, Number(match[1]))) : 1;
    items.push({ product_id: product.id, quantity });
  }
  return items;
}

/**
 * Reads pasted WhatsApp text with plain keyword/regex rules — no AI, no network call, always available. Far less
 * flexible than the Claude parser for unusual phrasing, but free and works the moment a driver pastes a chat,
 * before (or without ever needing) an Anthropic key. Every field it cannot confidently read is left null, exactly
 * like the AI parser, so the same re-validation and "isi manual" fallback in orders/parser.ts applies unchanged.
 */
export function createRuleParser(): OrderParser {
  return {
    enabled: true, model: 'rule-based',
    async parse(text, context): Promise<RawParse> {
      const classified = detectOrderService(text, context.services.map(service => service.code));
      const service_code = classified.conflict ? null : classified.code ?? findService(text, context.services);
      const region = findRegion(text, context.regions);
      const destinationMatch = DESTINATION_RE.exec(text);
      const pickupMatch = PICKUP_RE.exec(text);
      const phoneMatch = findDraftWhatsapp(text);
      const items = findItems(text, context.products);
      const payment_method = COD_WORDS.test(text) ? 'CASH_COD' as const : TRANSFER_WORDS.test(text) ? 'BANK_TRANSFER' as const : null;
      const customer_whatsapp = phoneMatch ? normalizeWhatsapp(phoneMatch.phone) : null;
      const customer_name = labeledValue(text, LABELS.customerName);
      const labeledDestination = labeledValue(text, LABELS.destinationAddress);
      const labeledPickup = labeledValue(text, LABELS.pickupAddress);
      const explicit = service_code ? localOrderDraft(text, service_code) : localOrderDraft(text);
      // The draft parser reads an unlabeled "ke <tempat>" to the end of the line, so chat filler after the place
      // ("ya, bayar cod. WA 0812...") rides along. Cut it, and drop what is left when it is only the region:
      // a region is not a street address (the same rule DESTINATION_RE follows below).
      const draftDestination = explicit.destination_address?.replace(CHAT_TAIL_RE, '').trim() || null;
      const destinationAddress = draftDestination && !(region && draftDestination.toLowerCase() === region.toLowerCase()) ? draftDestination : null;
      const item_description = labeledValue(text, LABELS.itemDescription);
      const notes = labeledValue(text, LABELS.notes);

      // Only counts matches confirmed against real master data (region, service, catalog items, a plausible phone) —
      // free-text fields (name, addresses, item description) are a best-effort read, not a verified match, so they
      // never inflate confidence even when the labeled template above found them cleanly.
      const filled = [service_code, region, items.length ? 'ok' : null, customer_whatsapp].filter(Boolean).length;

      const raw = {
        service_code: explicit.service_code ?? service_code,
        customer_name: explicit.customer_name ?? customer_name,
        customer_whatsapp: explicit.customer_whatsapp ? normalizeWhatsapp(explicit.customer_whatsapp) : /\bpenerima\b/i.test(text) ? null : customer_whatsapp,
        recipient_name: explicit.recipient_name ?? null,
        recipient_whatsapp: explicit.recipient_whatsapp ? normalizeWhatsapp(explicit.recipient_whatsapp) : null,
        destination_region: region,
        destination_address: destinationAddress ?? labeledDestination ?? (!region && destinationMatch ? destinationMatch[1]!.trim() : null),
        pickup_outlet_name: explicit.pickup_outlet_name ? cleanOutletName(explicit.pickup_outlet_name).name || null : null,
        pickup_address: explicit.pickup_address ?? (explicit.pickup_outlet_name ? null : labeledPickup) ?? (pickupMatch ? pickupMatch[1]!.trim() : null),
        item_description: explicit.item_description ?? item_description,
        notes: explicit.notes ?? notes,
        items: items.length ? items : undefined,
        payment_method,
        confidence: Math.round((filled / 4) * 100) / 100,
      };
      // Re-validated the same way the Claude parser's output is: rule-based extraction is not exempt from the contract.
      return rawParseSchema.parse(service_code ? filterServiceDraft(raw, service_code) : raw);
    },
  };
}
