import type { ChatField } from '../../shared/order-chat/read.js';
import { badge, button, type Field } from './components.js';
import { h } from './dom.js';
import type { ChatCheckItem, ReadBy } from './order-manual-draft.js';

type Choice = { value: string; label: string; source?: string };
export type ChatReportOptions = {
  title: string; readBy: ReadBy; checks: readonly ChatCheckItem[]; missing: readonly string[]; unread: readonly string[]; assumptions?: readonly string[];
  services?: { ask: string; options: readonly Choice[]; onPick: (value: string) => void } | null;
  regions?: { ask: string; options: readonly Choice[]; onPick: (value: string) => void } | null;
};

const READER: Record<ReadBy, readonly [string, 'info' | 'warning']> = {
  LOCAL: ['Dibaca Agent Cak Ed', 'info'], LOCAL_AI: ['Dibaca Agent Cak Ed + AI', 'info'], LOCAL_AI_FAILED: ['AI Tidak Menjawab, Dibaca Agent Cak Ed', 'warning'], AI: ['Dibaca AI', 'info'],
};

function choices(kind: string, ask: string, options: readonly Choice[], onPick: (value: string) => void): HTMLElement {
  return h('div', { class: 'ce-chatread-part', 'data-chat-choice': kind }, h('strong', null, ask), h('div', { class: 'ce-choice-row' }, options.map((item) =>
    button(item.source ? h('span', { class: 'ce-chatread-choice' }, item.label, h('small', null, item.source)) : item.label, { size: 'sm', onClick: () => onPick(item.value) }))));
}

/**
 * Laporan hasil baca chat, sama untuk Order Manual dan Order Baru: siapa yang membaca, apa yang harus dipilih, apa yang perlu dicocokkan, apa yang tidak
 * ada di chat, dan bagian chat yang tidak terbaca. Tidak ada yang disembunyikan supaya orang yang membuat order tahu persis mana yang belum pasti.
 */
export function chatReport(options: ChatReportOptions): HTMLElement {
  const [reader, tone] = READER[options.readBy];
  const part = (title: string, rows: readonly (string | HTMLElement)[], kind: string): HTMLElement | null => (rows.length ? h('div', { class: 'ce-chatread-part', 'data-chat-part': kind }, h('strong', null, title), h('ul', null, rows.map((row) => h('li', null, row)))) : null);
  const clean = !options.checks.length && !options.unread.length && !options.missing.length && !options.services && !options.regions;
  // Ringkas di HP (Cak Ed, 1 Jan 2027): satu baris hitungan, rinciannya dibuka bila perlu. Pilihan layanan dan region tetap tampil karena harus ditekan.
  const counts = [tone === 'warning' ? 'AI Tidak Menjawab' : null, options.checks.length ? options.checks.length + ' Perlu Dicek' : null,
    options.missing.length ? options.missing.length + ' Tidak Ada Di Chat' : null, options.unread.length ? options.unread.length + ' Belum Terbaca' : null].filter(Boolean).join(' · ');
  return h('div', { class: 'ce-chatread' },
    options.services ? choices('service', options.services.ask, options.services.options, options.services.onPick) : null,
    options.regions ? choices('region', options.regions.ask, options.regions.options, options.regions.onPick) : null,
    h('details', { class: 'ce-chatread-more' },
      h('summary', { class: 'ce-place-head' },
        h('span', { class: 'ce-place-name' }, h('strong', null, options.title), h('small', { class: 'ce-place-meta' + (counts ? ' is-warning' : '') }, counts || 'Semua Isian Terbaca')),
        h('span', { class: 'ce-place-toggle', 'aria-hidden': 'true' })),
      h('div', { class: 'ce-chatread' },
        h('div', { class: 'ce-chatread-head' }, badge(reader, tone, tone === 'warning' ? 'alert' : 'star')),
        part('Perlu Dicek (' + options.checks.length + ')', options.checks.map((check) => h('span', null, h('b', null, check.label + ': '), check.reason)), 'checks'),
        options.missing.length ? h('div', { class: 'ce-chatread-part', 'data-chat-part': 'missing' }, h('strong', null, 'Tidak Ada Di Chat'), h('span', null, options.missing.join(', ') + '.')) : null,
        part('Belum Terbaca', options.unread.map((text) => '"' + text + '"'), 'unread'),
        options.assumptions?.length ? h('span', { class: 'ce-hint' }, options.assumptions.join(' ')) : null,
        clean ? h('span', null, 'Semua Isian Terbaca. Tetap Cocokkan Dengan Chat.') : null)));
}

/** Nama kolom seperti yang terbaca di form. */
export const fieldLabel = (part: Field): string => part.root.querySelector('label')?.firstChild?.textContent?.trim() || 'Isian';

/** Tanda "Cek:" di bawah kolom yang diragukan; hilang begitu isiannya diubah orang. */
export function markFieldChecks(fields: Partial<Record<ChatField, Field | undefined>>, checks: readonly ChatCheckItem[]): void {
  for (const part of new Set(Object.values(fields))) part?.root.querySelector(':scope > .ce-chat-mark')?.remove();
  for (const [name, part] of Object.entries(fields) as [ChatField, Field | undefined][]) {
    const reasons = checks.filter((check) => check.field === name).map((check) => check.reason);
    if (!part || !reasons.length) continue;
    const earlier = part.root.querySelector(':scope > .ce-chat-mark');
    if (earlier) { earlier.textContent += ' ' + reasons.join(' '); continue; }
    const mark = h('small', { class: 'ce-chat-mark' }, 'Cek: ' + reasons.join(' '));
    part.root.append(mark);
    const gone = (event: Event): void => { if (!event.isTrusted) return; mark.remove(); part.input.removeEventListener('input', gone); };
    part.input.addEventListener('input', gone);
  }
}
