import type { AppContext } from '../session.js';
import { del, get, patch, post, put } from '../ui/api.js';
import { backHead, badge, button, card, confirmDialog, dataTable, emptyState, errorState, field, openDialog, pageHead, skeleton, stat, toast, withBusy } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { authImage, previewTrigger } from '../ui/files.js';
import { dateTime, rupiah } from '../ui/format.js';
import { claimJpgs, claimPageImages, claimPdf, dayText, type ClaimDoc } from '../ui/partner-claim.js';
import { customerOrigin } from '../ui/store-catalog.js';
import { rangePicker, type DateRange } from '../ui/range-picker.js';
import { orderProgressCard, partnerSteps } from './order-progress.js';

type Service = { id: string; name: string; patient_fee: number; driver_fee: number; out_of_hours_charge: number; margin: number; stops: string[] | null; stop_labels: string[]; stop_mode: 'ARRIVAL' | 'ADA_KOSONG'; tariff_type: 'LAMKOT' | 'NO_LAMKOT' | null; commission_percent: number; commission_free_monthly: number; once_per_day: boolean; status: string };
type Member = { driver_id: string; name: string; username: string | null; is_coordinator: boolean };
type PartnerRow = { id: string; code: string; name: string; kind: 'PER_TUJUAN' | 'KUNJUNGAN'; invoice_prefix: string; allow_parking: boolean; allow_waiting: boolean; status: string; commission_percent: number | null; reward_percent: number | null; reward_min_orders: number; penalty_free: boolean; services: Service[]; drivers: Member[] };
type Master = { partners: PartnerRow[]; driver_roster: { id: string; name: string; username: string | null }[] };
type StopRow = { seq: number; label: string; result: 'ADA' | 'KOSONG' | null; reported_at: string | null; latitude: number | null; longitude: number | null; photo_file_id: string | null };
type SendDetails = { address: string; region: string; item_description: string };
type OrderRow = {
  id: string; invoice_code: string; service_name: string; status: string; business_date: string; started_at: string; completed_at: string | null; driver_name: string | null; patient_fee: number; patient_total: number; driver_fee: number;
  out_of_hours_charge: number; waiting_charge: number; parking_amount: number; send: SendDetails | null; driver_total: number; commission_amount: number; driver_net: number; review_flags: { code: string; label: string }[]; stops: StopRow[];
};
type Orders = { partner: { id: string; code: string; name: string; kind: string }; from: string; to: string; totals: { order_count: number; patient_total: number; driver_total: number; commission_total: number }; orders: OrderRow[] };

const STATUS: Record<string, { label: string; tone: 'success' | 'warning' | 'danger' }> = { COMPLETED: { label: 'Selesai', tone: 'success' }, ON_PROGRESS: { label: 'Berjalan', tone: 'warning' }, CANCELLED: { label: 'Dibatalkan', tone: 'danger' } };
type Tab = 'list' | 'drivers' | 'settings';
const TIPE: Record<string, string> = { LAMKOT: 'Lamkot', NO_LAMKOT: 'No Lamkot' };
const KIND: Record<string, string> = { PER_TUJUAN: 'Ongkir Per Tujuan', KUNJUNGAN: 'Kunjungan Harian' };
/** The sidebar lists the partners once when the admin shell opens; adding or removing one needs it rebuilt. */
const refreshMenu = (): void => { window.setTimeout(() => window.location.reload(), 600); };

const checkbox = (label: string, checked: boolean): { root: HTMLElement; checked: () => boolean } => {
  const input = h('input', { type: 'checkbox', checked }) as HTMLInputElement;
  return { root: h('label', { class: 'ce-check' }, input, h('span', null, label)), checked: () => input.checked };
};
const wholeRupiah = (value: string): number => Math.max(0, Math.round(Number(value.replace(/\D/g, '')) || 0));

const rewardSummary = (partner: PartnerRow): string => partner.reward_percent === null && !partner.penalty_free ? 'Ikut Reguler'
  : [partner.reward_percent === null ? '' : partner.reward_percent + '%', partner.penalty_free ? 'Bebas Denda' : ''].filter(Boolean).join(', ');

/** Mitra > Rumah Sakit > Master: tujuan with ongkir pasien (ditagih ke mitra) and ongkir driver (dibayar ke driver), and the drivers chosen for each mitra. */
export function renderAdminPartnerMaster(host: HTMLElement, app: AppContext): void {
  /** Mitra, tujuan and ongkir: not for Admin OPS (Cak Ed, 27 Des 2026), who still chooses the drivers. */
  const canManage = app.identity.permissions.includes('partners.tariff.manage');
  const canSetDrivers = app.identity.permissions.includes('catalog.manage');
  const canSetCommission = app.identity.permissions.includes('finance.rules.manage');
  let data: Master | null = null;

  async function change(run: () => Promise<unknown>, success: string, menu = false): Promise<boolean> {
    try { await run(); toast(success, 'success'); if (menu) { refreshMenu(); return true; } await load(); return true; } catch (error) { toast(error instanceof Error ? error.message : 'Gagal Menyimpan.', 'error'); return false; }
  }

  function partnerDialog(existing: PartnerRow | null): void {
    const name = field({ name: 'name', label: 'Nama Mitra', value: existing?.name ?? '', required: true, maxlength: 120 });
    const code = field({ name: 'code', label: 'Kode Mitra', value: existing?.code ?? '', required: true, maxlength: 20, hint: 'Huruf Besar Tanpa Spasi, Contoh RSINU.' });
    const prefix = field({ name: 'prefix', label: 'Awalan Nomor Invoice', value: existing?.invoice_prefix ?? '', required: true, maxlength: 12, hint: 'Contoh RSINU Menjadi RSINU0109250001-Nama-Tujuan.' });
    const kind = field({ name: 'kind', label: 'Jenis Tarif', options: [{ value: 'PER_TUJUAN', label: 'Ongkir Per Tujuan' }, { value: 'KUNJUNGAN', label: 'Kunjungan Harian' }], buttons: true, value: existing?.kind ?? 'PER_TUJUAN' });
    const parking = checkbox('Memakai Parkir', existing?.allow_parking ?? true);
    const waiting = checkbox('Memakai Charge Tunggu', existing?.allow_waiting ?? true);
    const active = checkbox('Aktif', (existing?.status ?? 'ACTIVE') === 'ACTIVE');
    const save = button('Simpan', { variant: 'primary' });
    const dialog = openDialog({ title: existing ? 'Ubah Mitra' : 'Tambah Mitra', body: h('div', { class: 'ce-stack' }, name.root, code.root, prefix.root, kind.root, parking.root, waiting.root, active.root), footer: [button('Batal', { onClick: () => dialog.close() }), save] });
    save.addEventListener('click', () => void withBusy(save, async () => {
      const body = { code: code.value(), name: name.value(), kind: kind.value(), invoice_prefix: prefix.value(), allow_parking: parking.checked(), allow_waiting: waiting.checked(), status: active.checked() ? 'ACTIVE' : 'INACTIVE' };
      if (await change(() => (existing ? patch('admin/partners/' + existing.id, body) : post('admin/partners', body)), existing ? 'Mitra Diperbarui.' : 'Mitra Ditambahkan.', true)) dialog.close();
    }));
  }

  function serviceDialog(partner: PartnerRow, existing: Service | null): void {
    const visit = partner.kind === 'KUNJUNGAN';
    const name = field({ name: 'name', label: 'Tujuan', value: existing?.name ?? '', required: true, maxlength: 160, hint: 'Contoh PMI LAMONGAN, Atau Rute RSIM - LAMKOT 1 - LAMKOT 2 - RSIM.' });
    const patientFee = field({ name: 'patient', label: 'Ongkir Pasien (Ditagih Ke Mitra)', type: 'number', inputmode: 'numeric', value: String(existing?.patient_fee ?? 0), min: 0, hint: 'Kelipatan Rp1.000.' });
    const driverFee = field({ name: 'driver', label: 'Ongkir Driver (Dibayar Ke Driver)', type: 'number', inputmode: 'numeric', value: String(existing?.driver_fee ?? 0), min: 0, hint: 'Kelipatan Rp1.000.' });
    const outFee = field({ name: 'out', label: 'Charge Luar Operasional', type: 'number', inputmode: 'numeric', value: String(existing?.out_of_hours_charge ?? 0), min: 0, hint: 'Berlaku Di Luar Jam 07.00-22.00. Nominal Sama Untuk Ditagih Dan Dibayar.' });
    // RSINU and RSIM always run the same four steps; the tujuan is only a label (Cak Ed, 16 Nov 2026), so the steps are not edited there.
    const fixedSteps = partner.kind === 'PER_TUJUAN' && (existing?.stop_mode ?? 'ARRIVAL') === 'ARRIVAL';
    const tipe = field({ name: 'tipe', label: 'Tipe', options: [{ value: '', label: 'Belum Diisi' }, { value: 'LAMKOT', label: 'Lamkot' }, { value: 'NO_LAMKOT', label: 'No Lamkot' }], buttons: true, value: existing?.tariff_type ?? '', hint: 'Lamkot: Charge Tunggu Maksimal Rp20.000. No Lamkot: Mengikuti Lama Tunggu Tanpa Batas. Kosong Dianggap Lamkot.' });
    const stops = field({ name: 'stops', label: 'Tempat Yang Dilaporkan (Satu Per Baris)', multiline: true, value: (existing?.stops ?? []).join('\n'), hint: 'Kosongkan Agar Mengikuti Nama Tujuan: "A - B - C" Menjadi Tiga Tempat, Selain Itu Ambil Dan Tiba.' });
    const mode = field({ name: 'mode', label: 'Cara Lapor', options: [{ value: 'ARRIVAL', label: 'Tiba + Foto' }, { value: 'ADA_KOSONG', label: 'Ada / Kosong' }], buttons: true, value: existing?.stop_mode ?? (visit ? 'ADA_KOSONG' : 'ARRIVAL') });
    const percent = field({ name: 'percent', label: 'Komisi Cak Ed (%)', type: 'number', inputmode: 'decimal', value: String(existing?.commission_percent ?? 10), min: 0, max: 100, hint: 'Dari Ongkir Driver + Luar Operasional + Tunggu, Tanpa Parkir.' });
    const free = field({ name: 'free', label: 'Order Bebas Komisi Per Bulan', type: 'number', inputmode: 'numeric', value: String(existing?.commission_free_monthly ?? 0), min: 0, hint: 'Contoh Prodia Surabaya: 2 Order Pertama Tiap Bulan Bebas Komisi.' });
    const once = checkbox('Satu Kali Sehari (Kunjungan Harian)', existing?.once_per_day ?? false);
    const active = checkbox('Aktif', (existing?.status ?? 'ACTIVE') === 'ACTIVE');
    const save = button('Simpan', { variant: 'primary' });
    const dialog = openDialog({ title: existing ? 'Ubah Tujuan' : 'Tambah Tujuan', body: h('div', { class: 'ce-stack' }, name.root, patientFee.root, driverFee.root, outFee.root, partner.allow_waiting ? tipe.root : null, fixedSteps ? h('p', { class: 'ce-hint ce-desc-hide' }, 'Progress Tetap: Ambil Sampel Di Mitra, Tiba Di Tujuan (Tunggu Mulai), OTW Mitra (Tunggu Berakhir), Selesaikan Pesanan. Nama Tujuan Hanya Label.') : stops.root, fixedSteps ? null : mode.root, partner.commission_percent === null ? percent.root : h('p', { class: 'ce-hint ce-keep' }, 'Setoran Mitra Ini ' + partner.commission_percent + '% Untuk Semua Tujuan. Diatur Owner Atau Admin Keuangan Di Tab Pengaturan.'), free.root, once.root, active.root), footer: [button('Batal', { onClick: () => dialog.close() }), save] });
    save.addEventListener('click', () => void withBusy(save, async () => {
      const list = stops.input.value.split('\n').map((line) => line.trim()).filter(Boolean);
      const body = { name: name.value(), patient_fee: wholeRupiah(patientFee.value()), driver_fee: wholeRupiah(driverFee.value()), out_of_hours_charge: wholeRupiah(outFee.value()), stops: fixedSteps ? null : list.length ? list : null, stop_mode: fixedSteps ? 'ARRIVAL' : mode.value(), tariff_type: partner.allow_waiting && tipe.value() ? tipe.value() : null, commission_percent: Number(percent.value()) || 0, commission_free_monthly: wholeRupiah(free.value()), once_per_day: once.checked(), status: active.checked() ? 'ACTIVE' : 'INACTIVE' };
      const path = 'admin/partners/' + partner.id + '/services' + (existing ? '/' + existing.id : '');
      if (await change(() => (existing ? patch(path, body) : post(path, body)), existing ? 'Tujuan Diperbarui.' : 'Tujuan Ditambahkan.')) dialog.close();
    }));
  }

  function driversDialog(partner: PartnerRow): void {
    if (!data) return;
    const chosen = new Map(partner.drivers.map((member) => [member.driver_id, member.is_coordinator]));
    const search = field({ name: 'q', label: 'Cari Driver', type: 'search', placeholder: 'Ketik Nama…' });
    const list = h('div', { class: 'ce-check-list' });
    const draw = (): void => {
      const needle = search.value().toLowerCase();
      const rows = data!.driver_roster.filter((driver) => !needle || driver.name.toLowerCase().includes(needle) || (driver.username ?? '').toLowerCase().includes(needle)).slice(0, 60);
      mount(list, rows.map((driver) => {
        const pick = h('input', { type: 'checkbox', checked: chosen.has(driver.id) }) as HTMLInputElement;
        const coordinator = h('input', { type: 'checkbox', checked: chosen.get(driver.id) === true, disabled: !chosen.has(driver.id) }) as HTMLInputElement;
        pick.addEventListener('change', () => { if (pick.checked) chosen.set(driver.id, false); else chosen.delete(driver.id); coordinator.disabled = !pick.checked; if (!pick.checked) coordinator.checked = false; });
        coordinator.addEventListener('change', () => chosen.set(driver.id, coordinator.checked));
        return h('div', { class: 'ce-check-row' }, h('label', { class: 'ce-check' }, pick, h('span', null, driver.name)), h('label', { class: 'ce-check ce-check-end' }, coordinator, h('small', null, 'Koordinator')));
      }));
      if (!rows.length) mount(list, h('p', { class: 'ce-muted ce-keep' }, 'Tidak Ada Driver Yang Cocok.'));
    };
    search.input.addEventListener('input', draw);
    draw();
    const save = button('Simpan', { variant: 'primary' });
    const dialog = openDialog({ title: 'Driver ' + partner.name, body: h('div', { class: 'ce-stack' }, h('p', { class: 'ce-hint ce-desc-hide' }, 'Hanya Driver Yang Dicentang Bisa Input Order Mitra Ini.'), search.root, list), footer: [button('Batal', { onClick: () => dialog.close() }), save] });
    save.addEventListener('click', () => void withBusy(save, async () => {
      if (await change(() => put('admin/partners/' + partner.id + '/drivers', { drivers: [...chosen].map(([driver_id, is_coordinator]) => ({ driver_id, is_coordinator })) }), 'Driver Mitra Disimpan.')) dialog.close();
    }));
  }

  function commissionDialog(partner: PartnerRow): void {
    const percent = field({ name: 'percent', label: 'Persentase Setoran Driver (%)', type: 'number', inputmode: 'decimal', value: partner.commission_percent === null ? '' : String(partner.commission_percent), min: 0, max: 100, hint: 'Berlaku Untuk Order Baru Mitra Ini, Terpisah Dari Setoran Order Reguler. Kosongkan Agar Mengikuti Tiap Tujuan.' });
    const save = button('Simpan', { variant: 'primary' });
    const dialog = openDialog({ title: 'Setoran ' + partner.name, body: h('div', { class: 'ce-stack' }, percent.root), footer: [button('Batal', { onClick: () => dialog.close() }), save] });
    save.addEventListener('click', () => void withBusy(save, async () => {
      const raw = percent.value().trim().replace(',', '.');
      if (await change(() => put('admin/partners/' + partner.id + '/commission', { commission_percent: raw === '' ? null : Number(raw) }), 'Persentase Setoran Disimpan.')) dialog.close();
    }));
  }

  const tabs = h('div', { class: 'ce-tabs', role: 'group', 'aria-label': 'Bagian Master Mitra' });
  const body = h('div', { class: 'ce-stack' });
  let tab = 'list' as Tab;
  let openId: string | null = null;
  const TABS: { value: Tab; label: string }[] = [{ value: 'list', label: 'Daftar Mitra' }, { value: 'drivers', label: 'Driver' }, { value: 'settings', label: 'Pengaturan' }];

  const statusBadge = (partner: PartnerRow): HTMLElement => badge(partner.status === 'ACTIVE' ? 'Aktif' : 'Nonaktif', partner.status === 'ACTIVE' ? 'success' : 'warning');

  /** One mitra in full: its tujuan and ongkir. Drivers and settings live in their own tabs. */
  function partnerDetail(partner: PartnerRow): HTMLElement {
    const rows = partner.services.map((service) => [
      h('div', null, h('strong', null, service.name), partner.kind !== 'PER_TUJUAN' && (service.stop_labels.length > 2 || service.stop_mode === 'ADA_KOSONG') ? h('small', { class: 'ce-hint ce-block' }, service.stop_labels.join(' → ') + (service.stop_mode === 'ADA_KOSONG' ? ' (Ada/Kosong)' : '')) : null),
      rupiah(service.patient_fee), rupiah(service.driver_fee), rupiah(service.margin), rupiah(service.out_of_hours_charge), service.tariff_type ? TIPE[service.tariff_type] : '—',
      ...(canManage ? [h('div', { class: 'ce-row' }, button('Ubah', { size: 'sm', onClick: () => serviceDialog(partner, service) }), button('Hapus', { size: 'sm', onClick: () => { void (async () => {
        if (await confirmDialog('Hapus Tujuan?', service.name + ' Tidak Lagi Muncul Di Form Driver. Transaksi Lama Tetap Tersimpan.', 'Hapus Tujuan', true)) await change(() => del('admin/partners/' + partner.id + '/services/' + service.id), 'Tujuan Dihapus.');
      })(); } }))] : []),
    ]);
    return h('div', { class: 'ce-stack' },
      canManage ? h('div', { class: 'ce-row' }, button('Tambah Tujuan', { icon: 'plus', variant: 'primary', onClick: () => serviceDialog(partner, null) })) : null,
      card(h('span', null, badge(KIND[partner.kind] ?? partner.kind, 'info'), ' ', statusBadge(partner)),
        h('div', { class: 'ce-stack' },
          h('p', { class: 'ce-hint ce-keep' }, 'Kode ' + partner.code + ' · Invoice ' + partner.invoice_prefix + ' · ' + (partner.allow_parking ? 'Parkir' : 'Tanpa Parkir') + ' · ' + (partner.allow_waiting ? 'Charge Tunggu' : 'Tanpa Charge Tunggu')),
          partner.services.length ? dataTable([{ label: 'Tujuan', title: true }, { label: 'Ongkir Pasien', num: true }, { label: 'Ongkir Driver', num: true }, { label: 'Margin', num: true }, { label: 'Luar Operasional', num: true }, { label: 'Tipe' }, ...(canManage ? [{ label: 'Aksi', action: true }] : [])], rows) : emptyState('package', 'Belum Ada Tujuan', canManage ? 'Tambahkan Tujuan Dan Ongkirnya.' : 'Admin Dapat Menambahkan Tujuan.'))));
  }

  function listTab(partners: PartnerRow[]): HTMLElement | HTMLElement[] {
    const open = openId ? partners.find((partner) => partner.id === openId) : undefined;
    if (open) return partnerDetail(open);
    return partners.map((partner) => h('article', { class: 'ce-list-item ce-tappable-row', role: 'button', tabindex: '0', onClick: () => { openId = partner.id; draw(); }, onKeydown: (event: KeyboardEvent) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); openId = partner.id; draw(); } } },
      h('div', null, h('strong', null, partner.name), h('small', { class: 'ce-hint ce-block' }, partner.services.length + ' Tujuan · ' + partner.drivers.length + ' Driver · ' + (KIND[partner.kind] ?? partner.kind))),
      statusBadge(partner)));
  }

  function driversTab(partners: PartnerRow[]): HTMLElement[] {
    return partners.map((partner) => card(partner.name,
      h('div', { class: 'ce-stack' },
        partner.drivers.length ? h('div', { class: 'ce-badges' }, partner.drivers.map((member) => badge(member.name + (member.is_coordinator ? ' · Koordinator' : ''), 'info'))) : h('p', { class: 'ce-muted ce-keep' }, 'Belum Ada Driver Yang Dipilih. Tanpa Driver Terpilih Tidak Ada Yang Bisa Input Order.'),
        canSetDrivers ? button('Atur Driver', { icon: 'users', size: 'sm', onClick: () => driversDialog(partner) }) : null)));
  }

  function rewardDialog(partner: PartnerRow): void {
    const percent = field({ name: 'percent', label: 'Reward Minimal (%)', type: 'number', inputmode: 'decimal', value: partner.reward_percent === null ? '' : String(partner.reward_percent), min: 0, max: 100, hint: 'Dari Omset Order Reguler Hari Itu. Level Reward Yang Lebih Tinggi Tetap Berlaku. Kosongkan Bila Tidak Ada.' });
    const minOrders = field({ name: 'min_orders', label: 'Minimal Order Reguler', type: 'number', inputmode: 'numeric', value: String(partner.reward_min_orders), min: 1, max: 100, required: true });
    const penaltyFree = checkbox('Bebas Denda Target Harian', partner.penalty_free);
    const save = button('Simpan', { variant: 'primary' });
    const dialog = openDialog({ title: 'Reward Driver ' + partner.name, body: h('div', { class: 'ce-stack' }, h('p', { class: 'ce-hint ce-keep' }, 'Berlaku Pada Hari Driver Menyelesaikan Order Mitra Ini Dan Memenuhi Minimal Order Reguler.'), percent.root, minOrders.root, penaltyFree.root), footer: [button('Batal', { onClick: () => dialog.close() }), save] });
    save.addEventListener('click', () => { void withBusy(save, async () => {
      const raw = percent.value().trim();
      if (await change(() => put('admin/partners/' + partner.id + '/reward', { reward_percent: raw === '' || Number(raw) === 0 ? null : Number(raw), reward_min_orders: Number(minOrders.value()) || 1, penalty_free: penaltyFree.checked() }), 'Reward Driver Disimpan.')) dialog.close();
    }); });
  }

  function settingsTab(partners: PartnerRow[]): HTMLElement[] {
    return partners.map((partner) => h('article', { class: 'ce-list-item' },
      h('div', null, h('strong', null, partner.name + ' '), statusBadge(partner), h('small', { class: 'ce-hint ce-block' }, 'Kode ' + partner.code + ' · Invoice ' + partner.invoice_prefix + ' · ' + (partner.allow_parking ? 'Parkir' : 'Tanpa Parkir') + ' · ' + (partner.allow_waiting ? 'Charge Tunggu' : 'Tanpa Charge Tunggu')), h('small', { class: 'ce-hint ce-block' }, 'Setoran Driver: ' + (partner.commission_percent === null ? 'Ikut Tiap Tujuan' : partner.commission_percent + '%')), h('small', { class: 'ce-hint ce-block' }, 'Reward: ' + rewardSummary(partner))),
      canSetCommission ? h('div', { class: 'ce-row ce-row-fit' }, button('Atur Setoran', { size: 'sm', onClick: () => commissionDialog(partner) }), button('Atur Reward', { size: 'sm', onClick: () => rewardDialog(partner) })) : null,
      canManage ? h('div', { class: 'ce-row ce-row-fit' }, button('Ubah', { size: 'sm', onClick: () => partnerDialog(partner) }), button('Hapus', { size: 'sm', onClick: () => { void (async () => {
        if (await confirmDialog('Hapus ' + partner.name + '?', 'Mitra Dan Semua Tujuannya Disembunyikan. Transaksi Lama Tetap Tersimpan Untuk Laporan.', 'Hapus Mitra', true)) await change(() => del('admin/partners/' + partner.id), 'Mitra Dihapus.', true);
      })(); } })) : null));
  }

  const mainHead = pageHead('Master Mitra', 'Tujuan Dan Ongkir, Driver Terpilih, Dan Pengaturan Tiap Mitra.', canManage ? button('Tambah Mitra', { icon: 'plus', variant: 'primary', onClick: () => partnerDialog(null) }) : undefined);
  const head = h('div');

  function draw(): void {
    // One mitra is a page inside this menu: its own title with the back arrow, without the tabs of the list.
    const open = tab === 'list' && openId ? data?.partners.find((partner) => partner.id === openId) : undefined;
    mount(head, open ? backHead(open.name, () => { openId = null; draw(); }) : mainHead);
    tabs.hidden = Boolean(open);
    mount(tabs, TABS.map((item) => h('button', { type: 'button', class: 'ce-tab', 'aria-pressed': String(tab === item.value), onClick: () => { tab = item.value; openId = null; draw(); } }, item.label)));
    if (!data) return;
    if (!data.partners.length) { mount(body, emptyState('shop', 'Belum Ada Mitra', 'Tambahkan Mitra Rumah Sakit Atau Laboratorium.')); return; }
    mount(body, tab === 'list' ? listTab(data.partners) : tab === 'drivers' ? driversTab(data.partners) : settingsTab(data.partners));
  }

  async function load(): Promise<void> {
    if (!data) mount(body, skeleton(4));
    try { data = (await get<Master>('admin/partners')).data; draw(); }
    catch (error) { mount(body, errorState(error instanceof Error ? error.message : 'Master Mitra Tidak Dapat Dimuat.', () => { void load(); })); }
  }

  mount(host, h('div', { class: 'ce-stack' }, head, tabs, body));
  draw();
  void load();
}

/** Mitra > Rumah Sakit > one mitra: its transactions in a date range, with ongkir pasien (claim) beside ongkir driver (pay) and the commission. */
export function renderAdminPartnerOrders(host: HTMLElement, app: AppContext, partnerId: string, name = 'Transaksi Mitra'): void {
  const canCorrect = app.identity.permissions.includes('orders.correct');
  const today = new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);
  const monthStart = today.slice(0, 8) + '01';
  let range: DateRange = { from: monthStart, to: today };
  const content = h('div', { class: 'ce-stack' });
  let title = 'Mitra';

  function detail(order: OrderRow, reload: () => void): void {
    // Photo and place of every stop sit in the full list behind the arrow (Cak Ed, 22 Des 2026).
    const stops = orderProgressCard(partnerSteps(order.stops.map((stop) => ({ ...stop, extra: [
      stop.latitude !== null && stop.longitude !== null ? h('a', { class: 'ce-hint', href: 'https://www.google.com/maps?q=' + stop.latitude + ',' + stop.longitude, target: '_blank', rel: 'noopener noreferrer' }, 'Lihat Lokasi ' + stop.latitude.toFixed(5) + ', ' + stop.longitude.toFixed(5)) : null,
      stop.photo_file_id ? authImage(stop.photo_file_id, 'Foto ' + stop.label) : null] })), order.status === 'CANCELLED'), { key: 'mitra:' + order.id });
    const lines = h('div', { class: 'ce-stack' },
      h('p', { class: 'ce-hint ce-keep' }, order.invoice_code + ' · ' + dateTime(order.started_at)),
      order.review_flags.length ? h('div', { class: 'ce-inline-notice', role: 'status' }, h('strong', null, 'Perlu Dicek Admin'), h('ul', null, order.review_flags.map((flag) => h('li', null, flag.label)))) : null,
      order.send ? h('div', { class: 'ce-stack' }, badge('Send Tambahan', 'info'),
        h('p', { class: 'ce-keep' }, 'Alamat: ' + order.send.address + ' (' + order.send.region + ')'),
        h('p', { class: 'ce-keep' }, 'Barang: ' + order.send.item_description)) : null,
      h('div', { class: 'ce-row ce-row-between' }, h('span', null, 'Ongkir Pasien'), h('strong', null, rupiah(order.patient_fee))),
      h('div', { class: 'ce-row ce-row-between' }, h('span', null, 'Ongkir Driver'), h('strong', null, rupiah(order.driver_fee))),
      h('div', { class: 'ce-row ce-row-between' }, h('span', null, 'Luar Operasional · Tunggu · Parkir'), h('strong', null, rupiah(order.out_of_hours_charge) + ' · ' + rupiah(order.waiting_charge) + ' · ' + rupiah(order.parking_amount))),
      h('div', { class: 'ce-row ce-row-between' }, h('span', null, 'Total Klaim Ke Mitra'), h('strong', null, rupiah(order.patient_total))),
      h('div', { class: 'ce-row ce-row-between' }, h('span', null, 'Dibayar Ke Driver (Setelah Komisi)'), h('strong', null, rupiah(order.driver_net) + ' (Komisi ' + rupiah(order.commission_amount) + ')')), stops);
    const footer: HTMLElement[] = [];
    if (canCorrect && order.status !== 'CANCELLED') {
      footer.push(button('Koreksi', { onClick: () => { dialog.close(); correct(order, reload); } }), button('Batalkan Order', { variant: 'danger', onClick: () => { void (async () => {
        if (!(await confirmDialog('Batalkan Order?', order.invoice_code + ' Tidak Dihitung Di Klaim Dan Pembayaran Driver.', 'Batalkan Order', true))) return;
        try { await patch('admin/partner-orders/' + order.id, { action: 'CANCEL' }); toast('Order Dibatalkan.', 'success'); dialog.close(); reload(); } catch (error) { toast(error instanceof Error ? error.message : 'Gagal.', 'error'); }
      })(); } }));
    }
    footer.push(button('Tutup', { onClick: () => dialog.close() }));
    const dialog = openDialog({ title: order.service_name, body: lines, footer });
  }

  function correct(order: OrderRow, reload: () => void): void {
    const started = field({ name: 'started', label: 'Tanggal Dan Jam Mulai', type: 'datetime-local', value: new Date(new Date(order.started_at).getTime() + 7 * 3_600_000).toISOString().slice(0, 16), hint: 'Waktu WIB. Jam Di Luar 07.00-22.00 Memberi Charge Luar Operasional.' });
    const parking = field({ name: 'parking', label: 'Parkir (Rp)', type: 'number', inputmode: 'numeric', value: String(order.parking_amount), min: 0, max: 50000 });
    const minutes = field({ name: 'minutes', label: 'Lama Tunggu (Menit)', type: 'number', inputmode: 'numeric', min: 0, hint: 'Kosongkan Jika Tidak Diubah. Charge: Rp5.000 Tiap 30 Menit, Maksimal Rp20.000.' });
    const save = button('Simpan Koreksi', { variant: 'primary' });
    const dialog = openDialog({ title: 'Koreksi ' + order.invoice_code, body: h('div', { class: 'ce-stack' }, started.root, order.send ? null : parking.root, order.send ? null : minutes.root), footer: [button('Batal', { onClick: () => dialog.close() }), save] });
    save.addEventListener('click', () => void withBusy(save, async () => {
      try {
        const body: Record<string, unknown> = { action: 'CORRECT', parking_amount: wholeRupiah(parking.value()), started_at: new Date(started.value() + ':00+07:00').toISOString() };
        if (minutes.value() !== '') body.waiting_minutes = wholeRupiah(minutes.value());
        await patch('admin/partner-orders/' + order.id, body); toast('Koreksi Disimpan.', 'success'); dialog.close(); reload();
      } catch (error) { toast(error instanceof Error ? error.message : 'Gagal Menyimpan.', 'error'); }
    }));
  }

  async function load(): Promise<void> {
    mount(content, skeleton(4));
    try {
      const { data } = await get<Orders>('admin/partners/' + partnerId + '/orders?from=' + range.from + '&to=' + range.to);
      title = data.partner.name;
      const rows = data.orders.map((order) => {
        const status = STATUS[order.status] ?? { label: order.status, tone: 'info' as never };
        return [h('div', null, h('strong', null, order.invoice_code), h('small', { class: 'ce-hint ce-block' }, dateTime(order.started_at) + (order.driver_name ? ' · ' + order.driver_name : ''))), order.service_name,
          rupiah(order.patient_total), rupiah(order.driver_total), rupiah(order.commission_amount), h('div', { class: 'ce-stack' }, badge(status.label, status.tone), order.review_flags.length ? badge('Perlu Dicek', 'warning') : null)];
      });
      const table = rows.length ? dataTable([{ label: 'Invoice', title: true }, { label: 'Tujuan' }, { label: 'Klaim Ke Mitra', num: true }, { label: 'Uang Driver', num: true }, { label: 'Komisi', num: true }, { label: 'Status' }], rows) : emptyState('file', 'Belum Ada Transaksi', 'Tidak Ada Order Mitra Pada Rentang Tanggal Ini.');
      // A tap anywhere on a row opens its detail (Cak Ed, 27 Des 2026).
      table.querySelectorAll<HTMLElement>('tbody tr').forEach((row, index) => {
        const open = (): void => detail(data.orders[index]!, () => { void load(); });
        row.tabIndex = 0;
        row.addEventListener('click', open);
        row.addEventListener('keydown', (event) => { if (event.key === 'Enter') open(); });
      });
      table.classList.add('ce-claim-rows');
      mount(content,
        h('div', { class: 'ce-stat-grid' }, stat('Order Selesai', String(data.totals.order_count)), stat('Total Klaim Ke Mitra', rupiah(data.totals.patient_total), 'Ongkir Pasien + Charge + Parkir'), stat('Total Uang Driver', rupiah(data.totals.driver_total), 'Sebelum Komisi'), stat('Komisi Cak Ed', rupiah(data.totals.commission_total), 'Dari Ongkir Driver + Charge')),
        table);
    } catch (error) { mount(content, errorState(error instanceof Error ? error.message : 'Transaksi Tidak Dapat Dimuat.', () => { void load(); })); }
  }

  // Laporan klaim ke mitra, following the periode above: a preview first, then Unduh or Cetak (Cak Ed, 27 Des 2026).
  async function preview(kind: 'jpg' | 'pdf'): Promise<void> {
    const period = { ...range };
    const issue = async (invoice: string): Promise<ClaimDoc> => (await post<ClaimDoc>('admin/partners/' + partnerId + '/claim/issue', { ...period, invoice_number: invoice })).data;
    let data = await issue('');
    if (!data.lines.length) { toast('Belum Ada Order Selesai Pada Periode Ini.', 'info'); return; }
    const origin = await customerOrigin();
    const invoiceNumber = field({ name: 'invoice_number', label: 'No. Invoice (Opsional)', maxlength: 60, placeholder: 'Contoh 01/CE/INV/XII/2026' });
    const sheets = h('div', { class: 'ce-claim-preview' });
    let images: HTMLImageElement[] = [];
    const current = (): ClaimDoc => ({ ...data, verify_origin: origin });
    const number = (): string => invoiceNumber.value().trim();
    const redraw = async (): Promise<void> => {
      images = (await claimPageImages(current(), number())).map((page, index) => h('img', { src: page.url, alt: 'Halaman ' + (index + 1) }) as HTMLImageElement);
      // A tap on a page opens it large, to be read on a phone before it is printed.
      mount(sheets, images.map((image) => previewTrigger(image.alt, image.src, image.alt, image)));
    };
    await redraw();
    // The invoice number is part of the signed content, so a change issues the report (and its QR) again.
    invoiceNumber.input.addEventListener('change', () => { void (async () => {
      try { data = await issue(number()); await redraw(); } catch (error) { toast(error instanceof Error ? error.message : 'Gagal Memuat Pratinjau.', 'error'); }
    })(); });
    const save = (blob: Blob, suffix: string): void => {
      const url = URL.createObjectURL(blob);
      const link = h('a', { href: url, download: 'klaim-' + data.partner.code + '-' + dayText(data.from).replace(/\//g, '') + '-' + dayText(data.to).replace(/\//g, '') + suffix }) as HTMLAnchorElement;
      document.body.appendChild(link); link.click(); link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 5000);
    };
    const download = button(kind === 'pdf' ? 'Unduh PDF' : 'Unduh JPG', { variant: 'primary', icon: 'download', onClick: (_event, target) => {
      void withBusy(target, async () => {
        if (kind === 'pdf') { save(await claimPdf(current(), number()), '.pdf'); return; }
        const pages = await claimJpgs(current(), number());
        pages.forEach((blob, index) => save(blob, (pages.length > 1 ? '-hal' + (index + 1) : '') + '.jpg'));
      }, (error) => toast(error.message, 'error'));
    } });
    const print = button('Cetak', { onClick: () => {
      const sheet = h('div', { class: 'ce-print-sheet' }, images.map((image) => image.cloneNode(true) as HTMLImageElement));
      const done = (): void => { sheet.remove(); document.body.classList.remove('ce-printing-claim'); };
      document.body.appendChild(sheet);
      document.body.classList.add('ce-printing-claim');
      window.addEventListener('afterprint', done, { once: true });
      window.print();
    } });
    openDialog({ title: 'Pratinjau Klaim ' + data.partner.name, variant: 'modal', guard: false, body: h('div', { class: 'ce-stack' }, invoiceNumber.root, sheets), footer: [print, download] }).root.classList.add('ce-dialog-wide');
  }
  const report = (kind: 'jpg' | 'pdf', label: string): HTMLElement => button(label, { icon: 'download', onClick: (_event, target) => {
    void withBusy(target, () => preview(kind), (error) => toast(error.message, 'error'));
  } });

  const picker = rangePicker({ label: 'Periode', value: { ...range }, onChange: (picked) => { if (picked) { range = picked; void load(); } } });
  const apply = button('Tampilkan', { variant: 'primary', onClick: () => { void load(); } });
  mount(host, h('div', { class: 'ce-stack' }, pageHead(name, 'Daftar Order Mitra Beserta Ongkir Pasien, Uang Driver, Dan Komisi.'),
    h('div', { class: 'ce-claim-bar' }, picker.root, apply), h('div', { class: 'ce-claim-bar' }, report('pdf', 'Unduh PDF'), report('jpg', 'Unduh JPG')), content));
  void get<Orders>('admin/partners/' + partnerId + '/orders?from=' + today + '&to=' + today).then(({ data }) => { title = data.partner.name; const head = host.querySelector('h1'); if (head) head.textContent = title; }, () => undefined);
  void load();
}
