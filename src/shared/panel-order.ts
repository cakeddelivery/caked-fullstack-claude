/**
 * Panel Order helpers (Cak Ed, 30 Des 2026). The panel never touches WhatsApp: the admin selects text in the
 * official WhatsApp Web and drags/copies it here by hand, and sends every reply by hand. These helpers only
 * tidy what the admin already handed over.
 */

/** Indonesian mobile number from dragged text, or null when the text is not exactly one valid number. */
export function panelPhoneOnly(text: string): string | null {
  const trimmed = text.trim();
  if (!/^\+?[\d\s()-]{9,20}$/.test(trimmed)) return null;
  const digits = trimmed.replace(/\D/g, '');
  const national = digits.startsWith('62') ? digits.slice(2) : digits.startsWith('0') ? digits.slice(1) : digits;
  return /^8\d{8,12}$/.test(national) ? '0' + national : null;
}

/** Comparison key so 0812…, +62812… and 812… count as the same customer. */
export const panelPhoneKey = (value: string): string => {
  const digits = value.replace(/\D/g, '');
  return digits.startsWith('62') ? digits : digits.startsWith('0') ? '62' + digits.slice(1) : '62' + digits;
};

/** True when this exact chat is already in the order being filled (dragged or pasted twice). */
export function panelChatAlreadyIn(currentChat: string, incoming: string): boolean {
  const squash = (value: string): string => value.replace(/\s+/g, ' ').trim().toLowerCase();
  const needle = squash(incoming);
  return needle.length > 0 && squash(currentChat).includes(needle);
}

const TERMINAL = new Set(['COMPLETED', 'CANCELLED', 'FAILED']);

/**
 * Panel Status rule (Cak Ed, 30 Des 2026), mirrored by the server filter `scope=PANEL_TODAY`: today's orders,
 * plus bookings still ahead and anything unfinished from an earlier shift/day. Yesterday's finished orders hide.
 * Dates are Asia/Jakarta business dates (YYYY-MM-DD); instants compare against Jakarta midnight.
 */
export function panelTodayVisible(
  order: { status: string; created_at: string; scheduled_pickup_at?: string | null },
  businessDate: string,
): boolean {
  const start = new Date(businessDate + 'T00:00:00+07:00').getTime();
  const end = start + 86_400_000;
  const created = new Date(order.created_at).getTime();
  if (created >= start && created < end) return true;
  if (TERMINAL.has(order.status)) return false;
  const scheduled = order.scheduled_pickup_at ? new Date(order.scheduled_pickup_at).getTime() : null;
  return created < start || (scheduled !== null && scheduled >= start);
}
