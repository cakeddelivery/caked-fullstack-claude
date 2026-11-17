import { h, linkify } from '../ui/dom.js';
import { clock, dateOnly, dayKey } from '../ui/format.js';
import { icon } from '../ui/icons.js';

export type ChatMessage = { id: string; sender_type: 'DRIVER' | 'CUSTOMER' | 'MERCHANT'; body: string; read_at: string | null; created_at: string };

/** WhatsApp-style ticks, only on bubbles the current viewer sent themselves. Same double-check either way; the
 * colour alone says whether the other side has read it (Owner, 20 Okt 2026), with a text label for screen readers. */
function ticks(message: ChatMessage): HTMLElement {
  const read = Boolean(message.read_at);
  return h('span', { class: 'ce-msg-ticks' + (read ? ' is-read' : ''), role: 'img', 'aria-label': read ? 'Sudah Dibaca' : 'Terkirim' }, icon('check-double', { size: 14 }));
}

/** One chat bubble; `mine` says whether the CURRENT viewer sent it (driver viewing their own DRIVER messages, or
 * the customer viewing their own CUSTOMER messages) — that is what decides whether ticks show at all. The bubble
 * only carries the time of day; the date lives on the day chip above the group (see `chatDayGroups`). */
export function chatBubble(message: ChatMessage, mine: boolean): HTMLElement {
  return h('div', { class: 'ce-chat-bubble ' + (mine ? 'is-mine' : 'is-theirs') },
    h('p', null, linkify(message.body)),
    h('div', { class: 'ce-chat-bubble-foot' }, h('small', null, clock(message.created_at)), mine ? ticks(message) : null));
}

function dayLabel(key: string, createdAt: string): string {
  const today = new Date();
  if (key === dayKey(today)) return 'Hari Ini';
  if (key === dayKey(new Date(today.getTime() - 86_400_000))) return 'Kemarin';
  return dateOnly(createdAt);
}

/** Messages grouped per day, each group headed by a date chip that stays pinned under the page header while that
 * day's messages scroll past, like WhatsApp. */
export function chatDayGroups(messages: ChatMessage[], isMine: (message: ChatMessage) => boolean): HTMLElement[] {
  const groups: HTMLElement[] = [];
  let currentKey = '';
  let current: HTMLElement | null = null;
  for (const message of messages) {
    const key = dayKey(new Date(message.created_at));
    if (!current || key !== currentKey) {
      currentKey = key;
      current = h('div', { class: 'ce-chat-day-group' }, h('div', { class: 'ce-chat-day' }, h('span', null, dayLabel(key, message.created_at))));
      groups.push(current);
    }
    current.append(chatBubble(message, isMine(message)));
  }
  return groups;
}
