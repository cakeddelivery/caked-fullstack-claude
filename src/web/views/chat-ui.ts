import { h, linkify } from '../ui/dom.js';
import { clock, dateTime } from '../ui/format.js';
import { icon } from '../ui/icons.js';

export type ChatMessage = { id: string; sender_type: 'DRIVER' | 'CUSTOMER'; body: string; read_at: string | null; created_at: string };

/** WhatsApp-style ticks, only on bubbles the current viewer sent themselves: grey double-check once delivered
 * (i.e. once it exists at all — there is no separate "delivered" signal), purple once the other side has opened
 * the thread and it was marked read. */
function ticks(message: ChatMessage): HTMLElement {
  const read = Boolean(message.read_at);
  return h('span', { class: 'ce-msg-ticks' + (read ? ' is-read' : '') },
    icon('check-double', { size: 14 }),
    read ? h('small', null, 'dibaca pada ' + clock(message.read_at) + ' WIB') : null);
}

/** One chat bubble; `mine` says whether the CURRENT viewer sent it (driver viewing their own DRIVER messages, or
 * the customer viewing their own CUSTOMER messages) — that is what decides whether ticks show at all. */
export function chatBubble(message: ChatMessage, mine: boolean): HTMLElement {
  return h('div', { class: 'ce-chat-bubble ' + (mine ? 'is-mine' : 'is-theirs') },
    h('p', null, linkify(message.body)),
    h('div', { class: 'ce-chat-bubble-foot' }, h('small', null, dateTime(message.created_at)), mine ? ticks(message) : null));
}
