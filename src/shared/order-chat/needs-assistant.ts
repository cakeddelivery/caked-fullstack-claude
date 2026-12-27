import type { ChatReading } from './read.js';

/** Region yang kosong saja tidak memanggil AI: region menentukan ongkir, jadi tidak boleh hasil menebak. */
export function needsAssistant(chat: ChatReading): boolean {
  const code = chat.service.code;
  const ride = code === 'ED_BIKE' || code === 'ED_CAR';
  if (!code || !chat.destination.address || chat.unread.length > 0) return true;
  if (code !== 'ED_RANDOM' && !chat.pickup.outlet && !chat.pickup.address) return true;
  if (!ride && !chat.items.length) return true;
  return chat.checks.some((check) => /juga tertulis|dua pilihan|hanya tertulis|Tidak jelas/.test(check.reason) && check.field !== 'destination_region' && check.field !== 'pickup_region');
}
