import { ApiError, del, get, patch, post } from '../ui/api.js';
import { badge, button, confirmDialog, emptyState, field, openDialog, skeleton, toast } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';

/**
 * Rapikan Outlet (Cak Ed, 30 Nov 2026): Owner and Admin OPS find outlets that read alike, fold one into the other (old orders follow), fix a name
 * that still holds a phone number, or delete an outlet nobody claimed.
 */
export type TidyOutlet = { id: string; name: string; address: string; region_name: string | null; claimed?: boolean };
type DupItem = TidyOutlet & { claimed: boolean; has_point: boolean; order_count: number; suggested_name: string };
type Duplicates = { groups: DupItem[][]; pasted: DupItem[] };

const message = (error: unknown) => (error instanceof ApiError || error instanceof Error ? error.message : 'Gagal Diproses.');
const where = (row: TidyOutlet) => [row.address && row.address !== '-' ? row.address : '', row.region_name ?? ''].filter(Boolean).join(' · ') || 'Alamat Belum Ada';

export async function deleteOutlet(outlet: TidyOutlet, onDone: () => void): Promise<void> {
  if (!await confirmDialog('Hapus Outlet?', outlet.name + ' Dihapus Dari Daftar. Order Lama Tetap Menyimpan Nama Outlet Ini. Outlet Yang Sudah Diklaim Merchant Tidak Bisa Dihapus.', 'Hapus', true)) return;
  try { await del('admin/outlets/' + outlet.id); toast('Outlet Dihapus.', 'success'); onDone(); } catch (error) { toast(message(error), 'error'); }
}

/** Gabungkan: pick the outlet to keep; this one is folded into it and its orders follow. */
export function mergeOutlet(source: TidyOutlet, onDone: () => void, preset?: TidyOutlet[]): void {
  const search = field({ name: 'q', label: 'Cari Outlet Yang Dipertahankan', type: 'search', placeholder: 'Ketik Nama Outlet…' });
  const list = h('div', { class: 'ce-stack' });
  let timer = 0;
  const draw = (rows: TidyOutlet[]) => mount(list, rows.filter((row) => row.id !== source.id).length
    ? rows.filter((row) => row.id !== source.id).map((row) => h('button', { type: 'button', class: 'ce-similar-choice', onClick: () => { void pick(row); } },
      h('span', { class: 'ce-similar-main' }, h('strong', null, row.name), h('small', { class: 'ce-hint' }, where(row)))))
    : emptyState('shop', 'Tidak Ada Outlet', 'Ketik Nama Outlet Tujuan.'));
  const load = async () => {
    const q = search.value().trim();
    if (!q) { draw(preset ?? []); return; }
    mount(list, skeleton(2));
    try { const { data } = await get<TidyOutlet[]>('admin/outlets?status=ACTIVE&limit=8&q=' + encodeURIComponent(q)); draw(data); } catch (error) { toast(message(error), 'error'); }
  };
  search.input.addEventListener('input', () => { window.clearTimeout(timer); timer = window.setTimeout(() => { void load(); }, 300); });
  const dialog = openDialog({ title: 'Gabungkan ' + source.name, variant: 'sheet', body: [h('p', { class: 'ce-muted ce-keep' }, 'Pilih Outlet Yang Dipertahankan. "' + source.name + '" Dihapus, Order Lamanya Pindah Ke Outlet Pilihan.'), search.root, list] });
  draw(preset ?? []);
  async function pick(target: TidyOutlet): Promise<void> {
    if (!await confirmDialog('Gabungkan Outlet?', source.name + ' Digabung Ke ' + target.name + '. Tindakan Ini Tidak Bisa Dibatalkan.', 'Gabungkan', true)) return;
    try {
      const { data } = await post<{ orders_moved: number }>('admin/outlets/' + source.id + '/merge', { target_id: target.id });
      toast('Digabung. ' + data.orders_moved + ' Order Dipindah Ke ' + target.name + '.', 'success');
      dialog.close(); onDone();
    } catch (error) { toast(message(error), 'error'); }
  }
}

/** Nama Outlet Dobel: groups of outlets with the same brand words, and names that still hold a phone number or an instruction. */
export function openOutletTidy(onDone: () => void): void {
  const body = h('div', { class: 'ce-stack' }, skeleton(3));
  const dialog = openDialog({ title: 'Rapikan Outlet Dobel', variant: 'sheet', body });
  async function render(): Promise<void> {
    try {
      const { data } = await get<Duplicates>('admin/outlet-duplicates');
      const again = () => { onDone(); void render(); };
      const row = (item: DupItem, group?: DupItem[]) => h('div', { class: 'ce-similar-choice', style: 'cursor:default' },
        h('span', { class: 'ce-similar-main' }, h('strong', null, item.name), h('small', { class: 'ce-hint' }, where(item) + ' · ' + item.order_count + ' Order' + (item.has_point ? ' · Titik Ada' : ' · Tanpa Titik')),
          h('div', { class: 'ce-badges' }, item.claimed ? badge('Sudah Diklaim', 'success') : badge('Belum Diklaim', 'neutral')),
          h('div', { class: 'ce-outlet-actions' },
            item.claimed ? null : button('Gabung Ke…', { size: 'sm', onClick: () => mergeOutlet(item, again, group) }),
            item.claimed ? null : button('Hapus', { size: 'sm', variant: 'ghost', onClick: () => { void deleteOutlet(item, again); } }),
            !group && item.suggested_name && item.suggested_name !== item.name ? button('Pakai "' + item.suggested_name + '"', { size: 'sm', variant: 'secondary', onClick: () => { void (async () => { try { await patch('admin/outlets/' + item.id, { name: item.suggested_name }); toast('Nama Diperbaiki.', 'success'); again(); } catch (error) { toast(message(error), 'error'); } })(); } }) : null)));
      mount(body,
        h('p', { class: 'ce-muted ce-desc-hide' }, 'Nama Yang Sama Brand Bisa Jadi Cabang. Bila Cabang, Ubah Nama Jadi "Brand - Desa/Cabang". Bila Dobel, Gabungkan.'),
        h('h3', { class: 'ce-section-title' }, 'Nama Mirip (' + data.groups.length + ' Kelompok)'),
        data.groups.length ? data.groups.map((group) => h('div', { class: 'ce-stack ce-card' }, group.map((item) => row(item, group)))) : emptyState('shop', 'Tidak Ada Yang Mirip', 'Semua Nama Outlet Sudah Berbeda.'),
        h('h3', { class: 'ce-section-title' }, 'Nama Berisi Nomor HP / Perintah (' + data.pasted.length + ')'),
        data.pasted.length ? data.pasted.map((item) => row(item)) : emptyState('shop', 'Bersih', 'Tidak Ada Nama Outlet Hasil Tempel Chat.'));
    } catch (error) { mount(body, h('p', { class: 'ce-muted ce-keep' }, message(error))); }
  }
  void render();
  void dialog;
}
