import { describe, expect, it } from 'vitest';
import { notaNamesOutlet } from '../src/shared/nota-owner.js';
import { purchaseForPlace } from '../src/shared/purchase-rows.js';

const depot = { outlet_name: 'Depot Asih Jaya', address: 'Jl. Panglima Sudirman' };
const gacoan = { outlet_name: 'Mie Gacoan', address: 'Banjarmendalan, Lamongan' };
const places = [depot, gacoan];
const row = (name: string, amount: number) => ({ name, amount });
const amounts = (rows: ReturnType<typeof row>[], at = places) => at.map((_place, index) => purchaseForPlace(rows, at, 'Outlet', index)?.amount);

describe('pembelian milik tiap outlet (Cak Ed, 29 Des 2026)', () => {
  it('nominal outlet pertama tidak muncul di outlet kedua, apa pun urutan barisnya', () => {
    const first = row('Outlet 1 — Depot Asih Jaya - Jl. Panglima Sudirman', 50000);
    expect(amounts([first])).toEqual([50000, undefined]);
    // Outlet 1 yang baru disimpan pindah ke belakang daftar.
    expect(amounts([row('Mie Gacoan', 79000), first])).toEqual([50000, 79000]);
    expect(amounts([row('Outlet 1 — Alamat Lama', 1000), first])).toEqual([50000, undefined]);
  });

  it('nominal outlet kedua yang diketik saat order dibuat tidak muncul di outlet pertama', () => {
    expect(amounts([row('Mie Gacoan', 79000)])).toEqual([undefined, 79000]);
  });

  it('tetap mengenali baris setelah nomor outlet bergeser, dan baris Order Manual', () => {
    expect(amounts([row('Outlet 3 — Mie Gacoan - Banjarmendalan, Lamongan', 79000)])).toEqual([undefined, 79000]);
    expect(amounts([row('Total pembelian', 45000)])).toEqual([45000, undefined]);
  });

  it('dua cabang bernama sama hanya diisi bila keduanya punya baris', () => {
    const twins = [gacoan, { ...gacoan, address: 'Babat' }];
    expect(amounts([row('Mie Gacoan', 1000)], twins)).toEqual([undefined, undefined]);
    expect(amounts([row('Mie Gacoan', 1000), row('Mie Gacoan', 2000)], twins)).toEqual([1000, 2000]);
  });
});

describe('nama outlet di nota', () => {
  it('nota outlet lain tidak dianggap milik outlet ini', () => {
    const nota = 'Whatsapp : 08560000000\nInstagram : @burgerbangor\nWebsite : www.burgerbangorindonesia.com\nTOTAL 79.000';
    expect(notaNamesOutlet(nota, 'Mie Gacoan')).toBe(false);
    expect(notaNamesOutlet(nota, 'Burger Bangor Lamongan')).toBe(true);
  });
  it('menerima salah baca satu huruf, tetapi tidak cocok hanya karena kata umum', () => {
    expect(notaNamesOutlet('MIE GACQAN LAMONGAN', 'Mie Gacoan')).toBe(true);
    expect(notaNamesOutlet('WARUNG MAKAN LAMONGAN', 'Warung Makan Asih')).toBe(false);
    expect(notaNamesOutlet('', 'Mie Gacoan')).toBe(false);
  });
});
