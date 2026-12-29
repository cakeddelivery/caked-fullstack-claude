import { describe, expect, it } from 'vitest';
import { branchName, cleanOutletName, hasBranchMark, outletKey, outletNameProblem, readOutletColumn } from '../src/web/ui/outlet-name.js';
import { localOrderDraft } from '../src/web/ui/order-draft-parser.js';

describe('Rapikan nama outlet dari chat', () => {
  it('memotong nomor HP dan perintah pelanggan dari nama outlet', () => {
    expect(cleanOutletName('Geprekin Mana Aja Kirim Ke SMP Sabilillah Sukodadi Edy 08974500707')).toMatchObject({ name: 'Geprekin', anyBranch: true });
    expect(cleanOutletName('Geprekin Outlet Mana Saja').name).toBe('Geprekin');
    expect(cleanOutletName('Ayam Geprekin Aja Basra').name).toBe('Ayam Geprekin Aja Basra');
    expect(cleanOutletName('Warung Bu Tini 0812-3456-7890').name).toBe('Warung Bu Tini');
    expect(cleanOutletName('Geprekin - Sukomulyo').name).toBe('Geprekin - Sukomulyo');
  });
  it('menandai cabang dengan Brand - Desa', () => {
    expect(branchName('Geprekin', 'Sukomulyo, Lamongan, Lamongan')).toBe('Geprekin - Sukomulyo');
    expect(branchName('Geprekin - Made', 'Sukomulyo, Lamongan')).toBe('Geprekin - Sukomulyo');
    expect(hasBranchMark('Geprekin - Made')).toBe(true);
    expect(hasBranchMark('Geprekin')).toBe(false);
  });
  it('parser draf membersihkan nama outlet dan memindahkan sisanya ke catatan', () => {
    const draft = localOrderDraft('Nama Outlet: Geprekin Mana Aja Kirim Ke SMP Sabilillah Edy 08974500707\nNama: Budi', 'ED_FOOD');
    expect(draft['pickup_outlet_name']).toBe('Geprekin');
    // Nomor di baris itu mengisi WhatsApp, tujuannya mengisi alamat, dan "mana aja" tinggal di catatan.
    expect(draft).toMatchObject({ customer_name: 'Budi', customer_whatsapp: '08974500707', destination_address: 'SMP Sabilillah Edy', notes: 'Mana Aja' });
  });
});

describe('Temuan audit 764 outlet (29 Des 2026)', () => {
  it('membuang nomor urut, simbol tempelan, jumlah pesanan, tautan, dan pesan untuk driver', () => {
    const cases: [string, string][] = [
      ['1. Chatime', 'Chatime'], ['1.prasmanan Ahas', 'prasmanan Ahas'], ['```Ayam Geprek Faiz.', 'Ayam Geprek Faiz'], ['✅Dapur Roti', 'Dapur Roti'],
      ['2 Box Lumpia Sayur', 'Lumpia Sayur'], ['Bakso Cak Malik 6 Porsi', 'Bakso Cak Malik'], ['Dadar Kembang Tolong Fotoin Menu Yg Redy', 'Dadar Kembang'],
      ['Penyetan Pegadaian https://maps.app.goo.gl/r4XCNFHSF2eChH1Q9', 'Penyetan Pegadaian'], ['Nasi Babat Cak Pur Atas Nama Mama Aiza', 'Nasi Babat Cak Pur'],
      ['Depot 2R', 'Depot 2R'], ['Nasi Serba 7000', 'Nasi Serba 7000'], ['Gado2 2R', 'Gado2 2R'],
    ];
    for (const [typed, name] of cases) expect(cleanOutletName(typed).name, typed).toBe(name);
  });
  it('menolak teks yang bukan nama outlet', () => {
    for (const typed of ['Bebas', 'Bebasss', 'Trserah', 'Tersera Driver', 'Terserah Kakaknya Mau Beli Dimana', 'https://maps.app.goo.gl/PBpyqR4ndmWLpYPv5', 'DR. Wahidin No.31, Tumenggungan, Kec. Lamongan']) expect(outletNameProblem(typed), typed).not.toBeNull();
    expect(outletNameProblem('Nasi Goreng Depan SD Babat')).toBeNull();
  });
  it('alamat di kolom outlet dibaca sebagai alamat jemput', () => {
    expect(readOutletColumn('Jl. Sunan Drajat No 5')).toMatchObject({ name: '', address: 'Jl. Sunan Drajat No 5' });
  });
  it('menyamakan ejaan yang sering dicampur', () => {
    expect(outletKey('Roket Chiken Lamongan')).toBe(outletKey('Rocket Chicken'));
  });
});
