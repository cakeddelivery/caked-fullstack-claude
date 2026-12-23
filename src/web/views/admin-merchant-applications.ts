import { get, getObjectUrl, post } from '../ui/api.js';
import { badge, button, card, confirmDialog, countLabel, dataTable, emptyState, errorState, field, keyValues, openDialog, pageHead, skeleton, tabCount, toast, withBusy, type Tone } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { dateTime } from '../ui/format.js';
import { createListLoader, type LoadMode } from '../ui/list-loader.js';
import { liveRefresh } from '../ui/realtime.js';
import { attachRegionCombobox, findRegion, type RegionOption } from '../ui/region-combobox.js';

type Application = {
  id: string; status: string; owner_name: string; whatsapp_number: string; email: string; outlet_name: string; merchant_type: 'FOOD' | 'SHOP'; address_text: string;
  region_name: string; contact_reference: string | null; submitted_at: string; reviewed_at: string | null; review_note: string | null; merchant_id: string | null; registration_area_code?: string | null; vat_registered?: boolean; vat_proof_file_id?: string | null;
  claim_outlet?: { id: string; name: string; address: string; whatsapp_number: string | null; owner_whatsapp: string | null } | null;
};
type Area = { id: string; name: string; status: string };
const STATUS: Record<string, { label: string; tone: Tone }> = { PENDING: { label: 'Menunggu Verifikasi', tone: 'warning' }, APPROVED: { label: 'Disetujui', tone: 'success' }, REJECTED: { label: 'Ditolak', tone: 'danger' } };
const TYPE_LABEL = { FOOD: 'Makanan Dan Minuman', SHOP: 'Toko Dan Belanja' } as const;

function review(row: Application, onDecided: () => void): void {
  const body = h('div', { class: 'ce-stack' }, skeleton(3));
  const dialog = openDialog({ title: 'Tinjau Pendaftaran Merchant', body, variant: 'drawer' });
  const status = STATUS[row.status] ?? { label: row.status, tone: 'neutral' as Tone };
  const parts: (HTMLElement | null)[] = [
    h('div', null, badge(status.label, status.tone)),
    card('Pemilik', keyValues([['Nama', row.owner_name], ['WhatsApp', row.whatsapp_number], ['Email Google', row.email]])),
    card('Outlet', keyValues([['Nama Outlet', row.outlet_name], ['Jenis', TYPE_LABEL[row.merchant_type]], ['Alamat', row.address_text], ['Desa/Kelurahan', row.region_name], ['Kontak Outlet', row.contact_reference ?? '—'], ['Link Pendaftaran Area', row.registration_area_code ?? '—'], ['Masuk', dateTime(row.submitted_at)]])),
  ];
  const vat = h('div', { class: 'ce-stack' }, h('p', { class: 'ce-hint ce-desc-hide' }, 'Pendaftar Berjanji Tidak Menaikkan Harga Jual Kecuali Outlet Ber-PPN. Tolak Atau Batalkan Bila Diketahui Menaikkan Harga.'));
  if (row.vat_registered && row.vat_proof_file_id) {
    void getObjectUrl('files/' + encodeURIComponent(row.vat_proof_file_id)).then((url) => vat.append(h('img', { class: 'ce-photo-preview', src: url, alt: 'Bukti PPN ' + row.outlet_name })), () => vat.append(h('p', { class: 'ce-hint ce-keep' }, 'Bukti PPN Belum Dapat Dimuat.')));
  }
  parts.push(card('PPN Dan Harga', [keyValues([['PPN Outlet', row.vat_registered ? 'Ada PPN (Bukti Dilampirkan)' : 'Tidak Ada PPN']]), vat]));
  if (row.claim_outlet) {
    const outlet = row.claim_outlet;
    parts.push(card('Klaim Outlet Terdata', [
      keyValues([['Outlet Di Master', outlet.name], ['Alamat', outlet.address], ['WhatsApp Outlet', outlet.whatsapp_number ?? '—'], ['WhatsApp Pemilik (Data Collect)', outlet.owner_whatsapp ?? '—']]),
      h('p', { class: 'ce-hint ce-keep' }, 'Pendaftar Menyatakan Ini Outlet Miliknya. Saat Disetujui, Outlet Tersebut Ditautkan Ke Akun Merchant Baru.'),
    ]));
  }
  if (row.status !== 'PENDING') {
    parts.push(card('Hasil Verifikasi', keyValues([['Diputuskan', dateTime(row.reviewed_at)], ['Catatan', row.review_note ?? '—']])));
    mount(body, parts);
    return;
  }
  void (async () => {
    try {
      const areas = (await get<Area[]>('admin/areas')).data.filter((area) => area.status === 'ACTIVE');
      const area = field({ name: 'area_id', label: 'Area Operasional', required: true, options: areas.map((item) => ({ value: item.id, label: item.name })) });
      if (areas.length === 1) area.input.value = areas[0]!.id;
      let regions: RegionOption[] = [];
      void get<RegionOption[]>('marketplace/service-regions?detail=1', { anonymous: true }).then(({ data }) => { regions = data; }, () => undefined);
      const region = field({ name: 'region_name', label: 'Region Ongkir Cabang', required: true, maxlength: 120, value: row.region_name, capitalize: true, placeholder: 'Ketik Huruf Pertama, Lalu Pilih Dari Daftar', hint: 'Region Asal Ongkir Order Marketplace Dari Merchant Ini.' });
      attachRegionCombobox(region, () => regions);
      const tariff = field({ name: 'tariff_type', label: 'Jenis Tarif', required: true, options: [{ value: 'LAMKOT', label: 'LAMKOT (Dalam Kota)' }, { value: 'NO_LAMKOT', label: 'NO LAMKOT (Luar Kota)' }] });
      tariff.input.value = 'LAMKOT';
      const note = field({ name: 'note', label: 'Catatan Verifikasi', multiline: true, maxlength: 500, hint: 'Wajib Diisi Saat Menolak. Opsional Saat Menyetujui.', capitalize: true });
      const approve = button('Setujui Dan Buat Akun Merchant', { variant: 'primary', icon: 'check', onClick: (_event, target) => {
        area.setError(null);
        if (!area.value()) { area.setError('Pilih Area Operasional.'); area.input.focus(); return; }
        region.setError(null);
        const known = regions.length ? findRegion(regions, region.value()) : undefined;
        if (!region.value() || (regions.length && !known)) { region.setError('Pilih Region Ongkir Dari Daftar.'); region.input.focus(); return; }
        void (async () => {
          if (!(await confirmDialog('Setujui Pendaftaran', 'Akun Merchant Dibuat Untuk ' + row.owner_name + ' (' + row.outlet_name + ') Dan Masuk Dengan Google Memakai ' + row.email + '.', 'Setujui'))) return;
          await withBusy(target, async () => {
            await post('admin/merchant-applications/' + row.id + '/approve', { area_id: area.value(), region_name: known?.name ?? region.value(), tariff_type: tariff.value(), ...(note.value() ? { note: note.value() } : {}) }, { idempotent: true });
            toast('Merchant ' + row.outlet_name + ' Berhasil Dibuat.', 'success');
            dialog.close();
            onDecided();
          });
        })();
      } });
      const reject = button('Tolak Pendaftaran', { variant: 'danger', icon: 'cross', onClick: (_event, target) => {
        note.setError(null);
        if (note.value().length < 3) { note.setError('Tulis Alasan Penolakan (Minimal 3 Karakter).'); note.input.focus(); return; }
        void (async () => {
          if (!(await confirmDialog('Tolak Pendaftaran', 'Pendaftar Tidak Dapat Masuk Sebagai Merchant.', 'Tolak', true))) return;
          await withBusy(target, async () => {
            await post('admin/merchant-applications/' + row.id + '/reject', { note: note.value() }, { idempotent: true });
            toast('Pendaftaran Ditolak.', 'success');
            dialog.close();
            onDecided();
          });
        })();
      } });
      parts.push(card('Keputusan', h('div', { class: 'ce-form' }, area.root, region.root, tariff.root, note.root, approve, reject)));
      mount(body, parts);
    } catch (error) { mount(body, errorState(error instanceof Error ? error.message : 'Data Tidak Dapat Dimuat.')); }
  })();
  mount(body, parts);
}

export function merchantApplicationsTab(panel: HTMLElement, canReview: boolean): void {
  let status: 'PENDING' | 'APPROVED' | 'REJECTED' = 'PENDING';
  const list = h('div', { class: 'ce-stack' });
  const tabs = h('div', { class: 'ce-tabs ce-seg', role: 'group', 'aria-label': 'Filter Status Pendaftaran' });
  let counts: Record<string, number> = {};
  function drawTabs(): void {
    mount(tabs, (['PENDING', 'APPROVED', 'REJECTED'] as const).map((value) => h('button', { type: 'button', class: 'ce-tab', 'aria-pressed': String(status === value), onClick: () => { status = value; drawTabs(); void load(); } }, countLabel(STATUS[value]!.label, tabCount(counts, value)))));
  }
  const load: (mode?: LoadMode) => Promise<void> = createListLoader({
    read: async () => { const { data, page } = await get<Application[]>('admin/merchant-applications?status=' + status + '&limit=50'); return { data, page }; },
    wait: () => { mount(list, skeleton(3)); },
    draw: ({ data, page }) => {
      if (page?.counts) { counts = page.counts; drawTabs(); }
      if (!data.length) { mount(list, emptyState('shop', 'Tidak Ada Pendaftaran', status === 'PENDING' ? 'Belum Ada Merchant Yang Menunggu Verifikasi.' : 'Belum Ada Data Pada Status Ini.')); return; }
      mount(list, dataTable(
        [{ label: 'Outlet', title: true }, { label: 'Pemilik' }, { label: 'WhatsApp' }, { label: 'Jenis' }, { label: 'Region' }, { label: 'Masuk' }, { label: 'Aksi', action: true }],
        data.map((row) => [
          h('strong', null, row.outlet_name),
          row.owner_name,
          row.whatsapp_number,
          TYPE_LABEL[row.merchant_type],
          row.region_name,
          dateTime(row.submitted_at),
          button(canReview ? 'Tinjau' : 'Lihat', { size: 'sm', icon: 'eye', variant: canReview && status === 'PENDING' ? 'primary' : 'secondary', onClick: () => review(row, () => { void load('page'); }) }),
        ]),
      ));
    },
    fail: (error) => { mount(list, errorState(error instanceof Error ? error.message : 'Data Tidak Dapat Dimuat.', () => { void load(); })); },
  });
  mount(panel, pageHead('Pendaftaran Merchant', 'Pendaftar Menunggu Persetujuan Admin Sebelum Akun Merchant Dibuat.'), h('div', { class: 'ce-toolbar' }, tabs), list);
  drawTabs();
  void load();
  liveRefresh(list, ['review'], () => load('quiet'), 60_000);
}
