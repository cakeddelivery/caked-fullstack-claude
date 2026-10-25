import { get, post } from '../ui/api.js';
import { badge, button, card, confirmDialog, dataTable, emptyState, errorState, field, keyValues, pageHead, skeleton, toast, withBusy, openDialog, type Tone } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { dateTime } from '../ui/format.js';
import { attachRegionCombobox, findRegion, type RegionOption } from '../ui/region-combobox.js';

type Application = {
  id: string; status: string; owner_name: string; whatsapp_number: string; email: string; outlet_name: string; merchant_type: 'FOOD' | 'SHOP'; address_text: string;
  region_name: string; contact_reference: string | null; submitted_at: string; reviewed_at: string | null; review_note: string | null; merchant_id: string | null;
  claim_outlet?: { id: string; name: string; address: string; whatsapp_number: string | null; owner_whatsapp: string | null } | null;
};
type Area = { id: string; name: string; status: string };
const STATUS: Record<string, { label: string; tone: Tone }> = { PENDING: { label: 'Menunggu verifikasi', tone: 'warning' }, APPROVED: { label: 'Disetujui', tone: 'success' }, REJECTED: { label: 'Ditolak', tone: 'danger' } };
const TYPE_LABEL = { FOOD: 'Makanan dan minuman', SHOP: 'Toko dan belanja' } as const;

function review(row: Application, onDecided: () => void): void {
  const body = h('div', { class: 'ce-stack' }, skeleton(3));
  const dialog = openDialog({ title: 'Tinjau pendaftaran merchant', body, variant: 'drawer' });
  const status = STATUS[row.status] ?? { label: row.status, tone: 'neutral' as Tone };
  const parts: (HTMLElement | null)[] = [
    h('div', null, badge(status.label, status.tone)),
    card('Pemilik', keyValues([['Nama', row.owner_name], ['WhatsApp', row.whatsapp_number], ['Email Google', row.email]])),
    card('Outlet', keyValues([['Nama outlet', row.outlet_name], ['Jenis', TYPE_LABEL[row.merchant_type]], ['Alamat', row.address_text], ['Desa/Kelurahan', row.region_name], ['Kontak outlet', row.contact_reference ?? '—'], ['Masuk', dateTime(row.submitted_at)]])),
  ];
  if (row.claim_outlet) {
    const outlet = row.claim_outlet;
    parts.push(card('Klaim outlet terdata', [
      keyValues([['Outlet di master', outlet.name], ['Alamat', outlet.address], ['WhatsApp outlet', outlet.whatsapp_number ?? '—'], ['WhatsApp pemilik (data collect)', outlet.owner_whatsapp ?? '—']]),
      h('p', { class: 'ce-hint' }, 'Pendaftar menyatakan ini outlet miliknya. Saat disetujui, outlet tersebut ditautkan ke akun merchant baru.'),
    ]));
  }
  if (row.status !== 'PENDING') {
    parts.push(card('Hasil verifikasi', keyValues([['Diputuskan', dateTime(row.reviewed_at)], ['Catatan', row.review_note ?? '—']])));
    mount(body, parts);
    return;
  }
  void (async () => {
    try {
      const areas = (await get<Area[]>('admin/areas')).data.filter((area) => area.status === 'ACTIVE');
      const area = field({ name: 'area_id', label: 'Area operasional', required: true, options: areas.map((item) => ({ value: item.id, label: item.name })) });
      if (areas.length === 1) area.input.value = areas[0]!.id;
      let regions: RegionOption[] = [];
      void get<RegionOption[]>('marketplace/service-regions?detail=1', { anonymous: true }).then(({ data }) => { regions = data; }, () => undefined);
      const region = field({ name: 'region_name', label: 'Region ongkir cabang', required: true, maxlength: 120, value: row.region_name, capitalize: true, placeholder: 'Ketik huruf pertama, lalu pilih dari daftar', hint: 'Region asal ongkir order Marketplace dari merchant ini.' });
      attachRegionCombobox(region, () => regions);
      const tariff = field({ name: 'tariff_type', label: 'Jenis tarif', required: true, options: [{ value: 'LAMKOT', label: 'LAMKOT (dalam kota)' }, { value: 'NO_LAMKOT', label: 'NO LAMKOT (luar kota)' }] });
      tariff.input.value = 'LAMKOT';
      const note = field({ name: 'note', label: 'Catatan verifikasi', multiline: true, maxlength: 500, hint: 'Wajib diisi saat menolak. Opsional saat menyetujui.', capitalize: true });
      const approve = button('Setujui dan buat akun merchant', { variant: 'primary', icon: 'check', onClick: (_event, target) => {
        area.setError(null);
        if (!area.value()) { area.setError('Pilih area operasional.'); area.input.focus(); return; }
        region.setError(null);
        const known = regions.length ? findRegion(regions, region.value()) : undefined;
        if (!region.value() || (regions.length && !known)) { region.setError('Pilih region ongkir dari daftar.'); region.input.focus(); return; }
        void (async () => {
          if (!(await confirmDialog('Setujui pendaftaran', 'Akun merchant dibuat untuk ' + row.owner_name + ' (' + row.outlet_name + ') dan masuk dengan Google memakai ' + row.email + '.', 'Setujui'))) return;
          await withBusy(target, async () => {
            await post('admin/merchant-applications/' + row.id + '/approve', { area_id: area.value(), region_name: known?.name ?? region.value(), tariff_type: tariff.value(), ...(note.value() ? { note: note.value() } : {}) }, { idempotent: true });
            toast('Merchant ' + row.outlet_name + ' berhasil dibuat.', 'success');
            dialog.close();
            onDecided();
          });
        })();
      } });
      const reject = button('Tolak pendaftaran', { variant: 'danger', icon: 'cross', onClick: (_event, target) => {
        note.setError(null);
        if (note.value().length < 3) { note.setError('Tulis alasan penolakan (minimal 3 karakter).'); note.input.focus(); return; }
        void (async () => {
          if (!(await confirmDialog('Tolak pendaftaran', 'Pendaftar tidak dapat masuk sebagai merchant.', 'Tolak', true))) return;
          await withBusy(target, async () => {
            await post('admin/merchant-applications/' + row.id + '/reject', { note: note.value() }, { idempotent: true });
            toast('Pendaftaran ditolak.', 'success');
            dialog.close();
            onDecided();
          });
        })();
      } });
      parts.push(card('Keputusan', h('div', { class: 'ce-form' }, area.root, region.root, tariff.root, note.root, approve, reject)));
      mount(body, parts);
    } catch (error) { mount(body, errorState(error instanceof Error ? error.message : 'Data tidak dapat dimuat.')); }
  })();
  mount(body, parts);
}

export function merchantApplicationsTab(panel: HTMLElement, canReview: boolean): void {
  let status: 'PENDING' | 'APPROVED' | 'REJECTED' = 'PENDING';
  const list = h('div', { class: 'ce-stack' });
  const tabs = h('div', { class: 'ce-tabs ce-seg', role: 'group', 'aria-label': 'Filter status pendaftaran' });
  function drawTabs(): void {
    mount(tabs, (['PENDING', 'APPROVED', 'REJECTED'] as const).map((value) => h('button', { type: 'button', class: 'ce-tab', 'aria-pressed': String(status === value), onClick: () => { status = value; drawTabs(); void load(); } }, STATUS[value]!.label)));
  }
  async function load(): Promise<void> {
    mount(list, skeleton(3));
    try {
      const { data } = await get<Application[]>('admin/merchant-applications?status=' + status + '&limit=50');
      if (!data.length) { mount(list, emptyState('shop', 'Tidak ada pendaftaran', status === 'PENDING' ? 'Belum ada merchant yang menunggu verifikasi.' : 'Belum ada data pada status ini.')); return; }
      mount(list, dataTable(
        [{ label: 'Outlet', title: true }, { label: 'Pemilik' }, { label: 'WhatsApp' }, { label: 'Jenis' }, { label: 'Region' }, { label: 'Masuk' }, { label: 'Aksi', action: true }],
        data.map((row) => [
          h('strong', null, row.outlet_name),
          row.owner_name,
          row.whatsapp_number,
          TYPE_LABEL[row.merchant_type],
          row.region_name,
          dateTime(row.submitted_at),
          button(canReview ? 'Tinjau' : 'Lihat', { size: 'sm', icon: 'eye', variant: canReview && status === 'PENDING' ? 'primary' : 'secondary', onClick: () => review(row, () => { void load(); }) }),
        ]),
      ));
    } catch (error) { mount(list, errorState(error instanceof Error ? error.message : 'Data tidak dapat dimuat.', () => { void load(); })); }
  }
  mount(panel, pageHead('Pendaftaran Merchant', 'Pendaftar menunggu persetujuan Admin sebelum akun merchant dibuat.'), h('div', { class: 'ce-toolbar' }, tabs), list);
  drawTabs();
  void load();
}
