import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { readChat, type ChatReading } from '../src/shared/order-chat/read.js';
import { regionIndex } from '../src/shared/order-chat/regions.js';
import { scoreChat, summarize, type FieldScore, type FormView } from './fixtures/chat-score.js';
import { CHAT_NOW, DEV_CHATS, type ChatCase } from './fixtures/order-chats.js';
import { HOLDOUT_CHATS } from './fixtures/order-chats-holdout.js';

const rows = readFileSync(new URL('./fixtures/regions.txt', import.meta.url), 'utf8').trim().split('\n').map((line) => line.split('|'));
const nameOf = ([desa, kecamatan, kabupaten]: string[]): string => `${desa}, ${kecamatan}, ${kabupaten}`;
const names = rows.map(nameOf);
const regions = regionIndex(names, rows.filter((row) => row[3] === 'L').map(nameOf));
const chats: ChatCase[] = [...DEV_CHATS, ...HOLDOUT_CHATS];
const read = (text: string): ChatReading => readChat(text, { now: CHAT_NOW, regions });
const viewOf = (chat: ChatReading): FormView => ({
  service: chat.service.code, name: chat.customer.name, phone: chat.customer.phone, recipient: chat.recipient.name, recipientPhone: chat.recipient.phone,
  place: [chat.pickup.outlet, chat.pickup.address].filter(Boolean).join(', ') || null, destination: chat.destination.address, region: chat.destination.region.name, origin: chat.pickup.region.name,
  items: chat.items.join('\n') || null, payment: chat.payment, payer: chat.payer, passengers: chat.passengers, schedule: chat.schedule?.at ?? null, purchase: chat.purchase, notes: chat.notes.join('\n') || null,
});
const describeMiss = (chat: ChatCase, scores: FieldScore[]): string => scores.filter((item) => item.verdict !== 'ok').map((item) => `${chat.id} ${item.field}: harap ${JSON.stringify(item.expected)}, terbaca ${JSON.stringify(item.actual)}`).join('\n');

describe('Kumpulan chat pesanan yang tidak beraturan', () => {
  it('hampir semua kolom terisi benar, dan tidak lebih dari satu dua kolom yang meleset', () => {
    const scores = chats.map((chat) => scoreChat(chat.expect, viewOf(read(chat.text))));
    const total = summarize(scores);
    const misses = chats.map((chat, i) => describeMiss(chat, scores[i]!)).filter(Boolean).join('\n');
    expect(total.fields).toBeGreaterThan(1500);
    expect(total.ok / total.fields, misses).toBeGreaterThanOrEqual(0.99);
    expect(total.wrong, misses).toBeLessThanOrEqual(3);
  });

  it('isi kolom selalu tulisan pelanggan sendiri, tidak ada kata yang dikarang', () => {
    const plain = (value: string): string[] => value.toLowerCase().replace(/([a-z])\1+/g, '$1').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    for (const chat of chats) {
      const source = new Set(plain(chat.text));
      const reading = read(chat.text);
      const values = [reading.customer.name, reading.recipient.name, reading.pickup.outlet, reading.pickup.address, reading.destination.address, ...reading.items, ...reading.unread];
      const invented = values.flatMap((value) => (value ? plain(value) : [])).filter((word) => !source.has(word));
      expect(invented, chat.id).toEqual([]);
    }
  });

  it('huruf besar semua atau huruf kecil semua tetap terbaca', () => {
    for (const change of [(text: string) => text.toUpperCase(), (text: string) => text.toLowerCase()]) {
      const total = summarize(chats.map((chat) => {
        return scoreChat(chat.expect, viewOf(read(change(chat.text))));
      }));
      expect(total.ok / total.fields).toBeGreaterThanOrEqual(0.93);
    }
  });

  it('cepat: ratusan chat dibaca dalam sekejap', () => {
    const started = performance.now();
    for (const chat of chats) read(chat.text);
    expect((performance.now() - started) / chats.length).toBeLessThan(25);
  });
});
