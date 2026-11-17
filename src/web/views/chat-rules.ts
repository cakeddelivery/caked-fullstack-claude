/** Pure chat rules shared by the invoice chat and the driver chat (no DOM, so they are unit-tested directly). */

type RuleMessage = { sender_type: 'DRIVER' | 'CUSTOMER' | 'MERCHANT'; body: string };

/** Marker the server writes when the customer shares a position (modules/portal/service.ts shareLocation). */
const LOCATION_SHARED = /^Lokasi saya saat ini:/;
/** Words that ask for a location. Either side may write them: the customer typing "share loc", or the driver's own
 * "Minta Share Location" message — the share button must come back in both cases. */
const LOCATION_REQUEST = /share\s*-?\s*loc|bagikan\s+lokasi|kirim\s+lokasi/i;

/** Whether the customer's "Kirim Share Loc" button should show (Owner, 20 Okt 2026): visible until the customer has
 * shared a position, hidden after that, and visible again once someone asks for the location in a later message. */
export function locationRequested(messages: RuleMessage[]): boolean {
  let shared = -1;
  let requested = -1;
  messages.forEach((message, index) => {
    if (message.sender_type === 'CUSTOMER' && LOCATION_SHARED.test(message.body)) shared = index;
    else if (LOCATION_REQUEST.test(message.body)) requested = index;
  });
  return shared < 0 || requested > shared;
}

/** One-tap replies above the driver's composer (Owner, 20 Okt 2026). */
export const DRIVER_QUICK_REPLIES: readonly string[] = ['Terima kasih ya Kak', 'Mohon ditunggu', 'Sesuai pesanan ya Kak'];

/** One-tap messages for the merchant of a Food/Shop order (Cak Ed, 16 Nov 2026, poin 11). */
export const DRIVER_MERCHANT_QUICK_REPLIES: readonly string[] = ['Saya sudah di lokasi', 'Pesanan sudah siap?', 'Berapa lama lagi?'];
export const MERCHANT_QUICK_REPLIES: readonly string[] = ['Pesanan sedang diproses', 'Pesanan sudah siap', 'Mohon ditunggu sebentar'];
