import { describe, expect, it } from 'vitest';
import { branchName, cleanOutletName, hasBranchMark } from '../src/web/ui/outlet-name.js';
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
    expect(draft['notes']).toContain('08974500707');
  });
});
