import { describe, it, expect } from 'vitest';
import { localOrderDraft, DraftGuard } from '../src/web/ui/order-draft-parser.js';

describe('two-stage drafts', () => {
  it('maps explicit WhatsApp labels without inventing addresses or numbers', () => {
    expect(localOrderDraft('*Nama:* Budi\n*No WA:* 081234567890\n*Alamat tujuan:* Jl Melati 12\n*Nama Resto:* Bu Siti')).toMatchObject({ customer_name: 'Budi', customer_whatsapp: '081234567890', destination_address: 'Jl Melati 12', pickup_outlet_name: 'Bu Siti' });
    // "rumah" is not an address yet, so the destination stays empty.
    expect(localOrderDraft('tolong beli nasi dan antar ke rumah')).toEqual({ service_code: 'ED_FOOD', item_description: 'nasi' });
  });
  it('rejects uncertain phone and service', () => {
    expect(localOrderDraft('Nama: Sari\nWA: 1234\nLayanan: kapal')).toEqual({ customer_name: 'Sari' });
  });
  it('never overwrites edited fields including clears and edits before paste', () => {
    const g = new DraftGuard(); g.edit('name'); const first = g.begin();
    expect(g.accept(first, 'name')).toBe(false); expect(g.accept(first, 'address')).toBe(true);
    g.edit('address'); expect(g.accept(first, 'address')).toBe(false);
    const next = g.begin(); expect(g.accept(next, 'address')).toBe(false);
  });
  it('discards old responses and stops all changes on execution', () => {
    const g = new DraftGuard(); const a = g.begin(); const b = g.begin();
    expect(g.accept(a, 'name')).toBe(false); expect(g.accept(b, 'name')).toBe(true);
    g.stop(); expect(g.accept(b, 'name')).toBe(false); expect(g.accept(g.begin(), 'name')).toBe(false);
  });
  it('extracts a thousand realistic labelled chats under one second in a local harness', () => {
    const cases = ['Nama: Ani\nWA: +6281234567890\nAlamat tujuan: Jl Mawar 5\nLayanan: Ed Food', 'Nama Pelanggan: Dedi\nAlamat Jemput: Terminal Lamongan\nAlamat Tujuan: Pasar Baru\nLayanan: Ed Bike', 'Nama: Rina\nAlamat Toko: Jl Veteran 7\nCatatan: jangan pedas', 'antar ke rumah ya'];
    const start = performance.now(); for (let i = 0; i < 250; i++) for (const text of cases) localOrderDraft(text);
    const elapsed = performance.now() - start; console.log(JSON.stringify({ localHarnessCases: cases.length * 250, elapsedMs: elapsed, physicalPhoneBenchmark: false })); expect(elapsed).toBeLessThan(1000);
  });
});
