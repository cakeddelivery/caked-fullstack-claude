import type { AppContext } from '../session.js';
import { get, post, type ApiError } from '../ui/api.js';
import { badge, button, card, confirmDialog, dataTable, emptyState, errorState, field, formDialog, friendlyError, openDialog, pageHead, skeleton, toast, withBusy, type Field, type Tone } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { dateTime, rupiah } from '../ui/format.js';
import { createListLoader, type LoadMode } from '../ui/list-loader.js';
import { liveRefresh } from '../ui/realtime.js';
import { renderVoucherImage } from '../ui/voucher-image.js';
import { zipStore } from '../ui/zip-store.js';

// Owner/Finance > Voucher Potongan Ongkir (Cak Ed, 20 Des 2026). A batch is either Kode Pribadi (one 6-character code per card or per recipient)
// or Kode Promo Umum (one short code, a quota, once per account). Finance may create up to Rp500.000 per day; above that, or once the day's total passes it, the Owner approves.
type Batch = {
  id: string; name: string; kind: 'PERSONAL' | 'PUBLIC'; amount: number; validity_days: number | null; valid_until: string | null; claim_until: string | null;
  service_codes: string[] | null; quota: number; public_code: string | null; audience: 'ALL' | 'NEW_CUSTOMER'; status: string; total_cap_amount: number; decision_note: string | null; created_at: string;
  codes_issued: number | null; saved: number; used: number; expired: number; used_amount: number;
};
type Listing = { can_approve: boolean; finance_limit: number; finance_used_today: number; items: Batch[] };
type Code = { id: string; code: string | null; recipient_name: string | null; recipient_whatsapp: string | null; status: string; claimed_at: string | null; customer_name: string | null; state: 'READY' | 'USED' | 'EXPIRED' | null; expires_at: string | null };

const SERVICES: { code: string; label: string }[] = [{ code: 'ED_FOOD', label: 'Ed Food' }, { code: 'ED_SHOP', label: 'Ed Shop' }, { code: 'ED_SEND', label: 'Ed Send' }, { code: 'ED_BIKE', label: 'Ed Bike' }, { code: 'ED_CAR', label: 'Ed Car' }, { code: 'ED_RANDOM', label: 'Ed Random' }, { code: 'ED_CASH', label: 'Tarik/Setor Tunai' }];
const STATUS: Record<string, { label: string; tone: Tone }> = { ACTIVE: { label: 'Aktif', tone: 'success' }, PENDING_APPROVAL: { label: 'Menunggu Owner', tone: 'warning' }, DISABLED: { label: 'Dimatikan', tone: 'neutral' }, REJECTED: { label: 'Ditolak', tone: 'danger' } };
const CODE_STATE: Record<string, { label: string; tone: Tone }> = { READY: { label: 'Tersimpan', tone: 'info' }, USED: { label: 'Terpakai', tone: 'success' }, EXPIRED: { label: 'Kedaluwarsa', tone: 'warning' } };
const num = (value: number): string => value.toLocaleString('id-ID');
const servicesText = (codes: string[] | null): string => (codes && codes.length ? codes.map((code) => SERVICES.find((item) => item.code === code)?.label ?? code).join(', ') : 'Semua Layanan');
const dateOnly = (value: string | null): string => (value ? new Date(value).toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Jakarta' }) : '');
const endOfDayWib = (value: string): string => value + 'T23:59:59+07:00';

/** The customer site next to this admin host (admin. -> app., staging-admin. -> staging-app.), where /v/<kode> opens. */
export function customerOrigin(): string {
  const labels = window.location.hostname.toLowerCase().split('.');
  const port = window.location.port ? ':' + window.location.port : '';
  if (/^(staging-)?(admin|driver|merchant)$/.test(labels[0] ?? '')) { labels[0] = labels[0]!.startsWith('staging-') ? 'staging-app' : 'app'; return window.location.protocol + '//' + labels.join('.') + port; }
  return window.location.origin;
}

function validityText(batch: Batch): string {
  if (batch.validity_days && batch.valid_until) return 'Berlaku ' + batch.validity_days + ' hari sejak disimpan, paling lambat ' + dateOnly(batch.valid_until);
  if (batch.validity_days) return 'Berlaku ' + batch.validity_days + ' hari sejak disimpan';
  return 'Berlaku sampai ' + dateOnly(batch.valid_until);
}

function download(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const link = h('a', { href: url, download: name });
  document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function imageOf(batch: Batch, code: Code | null): Promise<Blob> {
  const personal = batch.kind === 'PERSONAL';
  const services = batch.service_codes && batch.service_codes.length ? servicesText(batch.service_codes) : 'Semua Layanan';
  return renderVoucherImage({
    amount: batch.amount, code: personal ? code!.code! : batch.public_code!, origin: customerOrigin(),
    kicker: personal ? 'Voucher Potongan Ongkir' : 'Kode Promo Ongkir', line1: validityText(batch),
    line2: personal ? (code?.recipient_name ? 'Untuk: ' + code.recipient_name + ' · Sekali pakai' : services + ' · Sekali pakai') : (batch.audience === 'NEW_CUSTOMER' ? 'Pelanggan baru · ' : '') + '1 kali per akun · Kuota ' + num(batch.quota),
    footer: personal ? 'Pindai, lalu masuk atau daftar' : 'Pindai atau ketik kode saat daftar',
  });
}

/** Owner and Finance Admin: voucher batches, their codes (JPG per code, ZIP of all), approval for big batches. */
export function renderAdminVoucher(host: HTMLElement, _app: AppContext): void {
  const content = h('div', { class: 'ce-stack' });
  let listing: Listing | null = null;

  const draw: (mode?: LoadMode) => Promise<void> = createListLoader({
    read: async () => (await get<Listing>('admin/vouchers/batches')).data,
    wait: () => { mount(content, skeleton(4)); },
    draw: (data) => { listing = data; paint(data); },
    fail: (error) => { mount(content, errorState(error instanceof Error ? error.message : 'Data Tidak Dapat Dimuat.', () => { void draw(); })); },
  });

  function paint(data: Listing): void {
    const pending = data.items.filter((item) => item.status === 'PENDING_APPROVAL');
    mount(content,
      pending.length && data.can_approve ? h('div', { class: 'ce-inline-notice', role: 'status' }, pending.length + ' batch menunggu persetujuan Anda.') : null,
      data.items.length
        ? dataTable([{ label: 'Batch', title: true }, { label: 'Nominal', num: true }, { label: 'Kuota', num: true }, { label: 'Tersimpan / Terpakai', num: true }, { label: 'Status' }, { label: 'Aksi', action: true }],
          data.items.map((batch) => [
            h('div', null, h('strong', null, batch.name), h('small', { class: 'ce-hint ce-block' }, (batch.kind === 'PERSONAL' ? 'Kode Pribadi' : 'Kode Promo ' + batch.public_code) + ' · ' + servicesText(batch.service_codes)), h('small', { class: 'ce-hint ce-block' }, validityText(batch))),
            rupiah(batch.amount), num(batch.quota), num(batch.saved) + ' / ' + num(batch.used),
            h('div', null, badge(STATUS[batch.status]?.label ?? batch.status, STATUS[batch.status]?.tone ?? 'neutral'), h('small', { class: 'ce-hint ce-block' }, 'Total ' + rupiah(batch.total_cap_amount)), batch.decision_note ? h('small', { class: 'ce-hint ce-block' }, batch.decision_note) : null),
            h('div', { class: 'ce-row' },
              batch.status !== 'PENDING_APPROVAL' && batch.status !== 'REJECTED' ? button('Lihat Kode', { size: 'sm', onClick: () => { void openCodes(batch); } }) : null,
              batch.status === 'PENDING_APPROVAL' && data.can_approve ? button('Setujui', { size: 'sm', variant: 'primary', onClick: () => decide(batch, 'APPROVE') }) : null,
              batch.status === 'PENDING_APPROVAL' && data.can_approve ? button('Tolak', { size: 'sm', variant: 'danger', onClick: () => decide(batch, 'REJECT') }) : null,
              batch.status === 'ACTIVE' ? button('Matikan', { size: 'sm', onClick: () => { void toggle(batch, false); } }) : null,
              batch.status === 'DISABLED' ? button('Nyalakan', { size: 'sm', onClick: () => { void toggle(batch, true); } }) : null),
          ]), { actionsBelow: true })
        : emptyState('l-ticket-percent', 'Belum Ada Voucher', 'Buat batch pertama: kartu ber-QR untuk dibagikan, atau kode promo untuk banyak orang.', button('Buat Batch Voucher', { variant: 'primary', onClick: () => createDialog() })),
      h('p', { class: 'ce-hint ce-desc-hide' }, 'Voucher memotong ongkir pesanan berikutnya secara otomatis, sekali pakai. Sisa nilai yang tidak terpakai hangus. Admin Keuangan bisa membuat voucher sampai total ' + rupiah(data.finance_limit) + ' per hari; selebihnya diajukan ke Owner.'));
  }

  function decide(batch: Batch, decision: 'APPROVE' | 'REJECT'): void {
    const note = field({ name: 'note', label: decision === 'APPROVE' ? 'Catatan (Opsional)' : 'Alasan Penolakan', multiline: true, maxlength: 300, required: decision === 'REJECT' });
    formDialog({
      title: (decision === 'APPROVE' ? 'Setujui ' : 'Tolak ') + batch.name, intro: num(batch.quota) + ' voucher × ' + rupiah(batch.amount) + ' = total ' + rupiah(batch.total_cap_amount) + '.',
      fields: [note], submitLabel: decision === 'APPROVE' ? 'Setujui' : 'Tolak', successMessage: decision === 'APPROVE' ? 'Batch Disetujui.' : 'Batch Ditolak.',
      onSubmit: async () => { await post('admin/vouchers/batches/' + batch.id + '/decision', { decision, ...(note.value().trim() ? { note: note.value().trim() } : {}) }); await draw('page'); },
    });
  }

  async function toggle(batch: Batch, enabled: boolean): Promise<void> {
    if (!enabled || await confirmDialog('Nyalakan ' + batch.name + '?', 'Kode di batch ini bisa disimpan pelanggan lagi.', 'Nyalakan')) {
      if (!enabled && !(await confirmDialog('Matikan ' + batch.name + '?', 'Kode yang belum disimpan tidak bisa disimpan lagi. Voucher yang sudah tersimpan di akun pelanggan tetap berlaku.', 'Matikan', true))) return;
      try { await post('admin/vouchers/batches/' + batch.id + '/enabled', { enabled }); toast(enabled ? 'Batch Dinyalakan.' : 'Batch Dimatikan.', 'success'); await draw('page'); } catch (error) { toast(error instanceof Error ? error.message : 'Gagal Menyimpan.', 'error'); }
    }
  }

  async function openCodes(batch: Batch): Promise<void> {
    const body = h('div', null, skeleton(5));
    openDialog({ title: batch.name, body, variant: 'drawer' });
    let codes: Code[];
    try { codes = (await get<{ items: Code[] }>('admin/vouchers/batches/' + batch.id + '/codes')).data.items; } catch (error) { mount(body, errorState(error instanceof Error ? error.message : 'Data Tidak Dapat Dimuat.')); return; }
    const origin = customerOrigin();
    const one = (code: Code | null) => (_event: MouseEvent, target: HTMLButtonElement) => { void withBusy(target, async () => { download(await imageOf(batch, code), 'voucher-' + (code?.code ?? batch.public_code) + '.jpg'); }); };
    if (batch.kind === 'PUBLIC') {
      const link = origin + '/v/' + batch.public_code;
      mount(body, h('div', { class: 'ce-stack' },
        card('Kode Promo ' + batch.public_code, h('div', { class: 'ce-stack' }, h('p', null, link), h('p', { class: 'ce-hint ce-desc-hide' }, 'Bagikan link ini di media sosial atau tempel di banner. Kuota ' + num(batch.quota) + ', tiap akun sekali.'),
          h('div', { class: 'ce-row' }, button('Unduh JPG', { variant: 'primary', icon: 'download', onClick: one(null) }), button('Salin Link', { icon: 'file', onClick: () => { void navigator.clipboard?.writeText(link).then(() => toast('Link Disalin.', 'success')); } })))),
        codes.length ? dataTable([{ label: 'Pelanggan', title: true }, { label: 'Disimpan' }, { label: 'Status' }], codes.map((row) => [row.customer_name ?? '—', dateTime(row.claimed_at), row.state ? badge(CODE_STATE[row.state]!.label, CODE_STATE[row.state]!.tone) : '—']))
          : emptyState('users', 'Belum Ada Yang Menyimpan', 'Pelanggan yang menyimpan kode promo ini muncul di sini.')));
      return;
    }
    const available = codes.filter((row) => row.status === 'AVAILABLE');
    const zipButton = button('Unduh Semua JPG (ZIP)', { variant: 'primary', icon: 'download', onClick: (_event, target) => { void withBusy(target, async () => {
      const entries = [];
      for (const row of codes) entries.push({ name: 'voucher-' + row.code + (row.recipient_name ? '-' + row.recipient_name.replace(/[^A-Za-z0-9]+/g, '-').slice(0, 30) : '') + '.jpg', data: new Uint8Array(await (await imageOf(batch, row)).arrayBuffer()) });
      download(zipStore(entries), 'voucher-' + batch.name.replace(/[^A-Za-z0-9]+/g, '-').slice(0, 40) + '.zip');
    }); } });
    const copyLinks = button('Salin Semua Link', { icon: 'file', onClick: () => {
      const text = codes.map((row) => (row.recipient_name ? row.recipient_name + ': ' : '') + origin + '/v/' + row.code).join('\n');
      void navigator.clipboard?.writeText(text).then(() => toast('Link Disalin.', 'success'));
    } });
    mount(body, h('div', { class: 'ce-stack' },
      h('p', { class: 'ce-hint ce-keep' }, num(codes.length) + ' kode, ' + num(available.length) + ' belum disimpan. ' + validityText(batch) + '. Layanan: ' + servicesText(batch.service_codes) + '.'),
      h('div', { class: 'ce-row' }, zipButton, copyLinks),
      h('div', { class: 'ce-stack' }, codes.map((row) => h('div', { class: 'ce-list-item' },
        h('div', null, h('strong', null, row.code ?? ''), h('small', { class: 'ce-hint' }, row.recipient_name ?? 'Tanpa nama'), row.recipient_whatsapp ? h('small', { class: 'ce-hint' }, row.recipient_whatsapp) : null),
        h('span', null, row.status === 'AVAILABLE' ? badge('Belum Disimpan', 'neutral') : row.state ? badge(CODE_STATE[row.state]!.label, CODE_STATE[row.state]!.tone) : badge('Tersimpan', 'info'), row.customer_name ? h('small', { class: 'ce-hint ce-block' }, row.customer_name) : null),
        button('Unduh JPG', { size: 'sm', icon: 'download', label: 'Unduh JPG ' + (row.code ?? ''), onClick: one(row) }))))));
  }

  function createDialog(): void {
    const data = listing;
    const kind = field({ name: 'kind', label: 'Jenis Kode', buttons: true, value: 'PERSONAL', options: [{ value: 'PERSONAL', label: 'Kode Pribadi' }, { value: 'PUBLIC', label: 'Kode Promo Umum' }] });
    const name = field({ name: 'name', label: 'Nama Batch', required: true, maxlength: 80, placeholder: 'Contoh: Kartu Voucher Desember', capitalize: true });
    const amount = field({ name: 'amount', label: 'Nominal Potongan (Rp)', type: 'number', inputmode: 'numeric', min: 1000, max: 1000000, value: '10000', required: true });
    const shareMode = field({ name: 'share_mode', label: 'Cara Bagi', buttons: true, value: 'COUNT', options: [{ value: 'COUNT', label: 'Jumlah Kartu' }, { value: 'LIST', label: 'Daftar Penerima' }] });
    const count = field({ name: 'quota', label: 'Jumlah Kartu', type: 'number', inputmode: 'numeric', min: 1, max: 500, value: '10', hint: 'Tiap kartu dapat kode unik 6 karakter, bisa dicetak atau dikirim sebagai JPG.' });
    const recipients = field({ name: 'recipients', label: 'Daftar Penerima', multiline: true, placeholder: 'Rafi, 081234567890\nSiti, 085712345678\nPak Budi', hint: 'Satu orang per baris: Nama, WhatsApp. WhatsApp boleh kosong; bila diisi, hanya nomor itu yang bisa menyimpan voucher. Bisa ditempel dari CSV.' });
    const publicCode = field({ name: 'public_code', label: 'Kode Promo', maxlength: 12, placeholder: 'Contoh: BARU5K', hint: '4 sampai 12 huruf atau angka.' });
    const quota = field({ name: 'quota_public', label: 'Kuota Total', type: 'number', inputmode: 'numeric', min: 1, max: 5000, value: '100' });
    const audience = field({ name: 'audience', label: 'Untuk Siapa', buttons: true, value: 'ALL', options: [{ value: 'ALL', label: 'Semua Pelanggan' }, { value: 'NEW_CUSTOMER', label: 'Pelanggan Baru' }] });
    const validity = field({ name: 'validity', label: 'Masa Berlaku', value: '30', options: [{ value: '7', label: '7 Hari Sejak Disimpan' }, { value: '14', label: '14 Hari Sejak Disimpan' }, { value: '30', label: '30 Hari Sejak Disimpan' }, { value: '60', label: '60 Hari Sejak Disimpan' }, { value: '90', label: '90 Hari Sejak Disimpan' }, { value: 'DATE', label: 'Sampai Tanggal Tetap' }, { value: 'CUSTOM', label: 'Isi Sendiri (Hari)' }] });
    const untilDate = field({ name: 'valid_until', label: 'Berlaku Sampai Tanggal', type: 'date' });
    const customDays = field({ name: 'validity_days', label: 'Jumlah Hari', type: 'number', inputmode: 'numeric', min: 1, max: 365, value: '45' });
    const claimUntil = field({ name: 'claim_until', label: 'Batas Simpan Kode (Opsional)', type: 'date', hint: 'Setelah tanggal ini kode tidak bisa disimpan lagi.' });
    const allServices = h('input', { type: 'checkbox', checked: true });
    const serviceBoxes = SERVICES.map((service) => ({ code: service.code, box: h('input', { type: 'checkbox', checked: true }), label: service.label }));
    const servicesRoot = h('fieldset', { class: 'ce-stack' }, h('legend', { class: 'ce-label' }, 'Layanan'),
      h('label', { class: 'ce-check' }, allServices, 'Semua Layanan'),
      h('div', { class: 'ce-row' }, serviceBoxes.map((item) => h('label', { class: 'ce-check' }, item.box, item.label))));
    allServices.addEventListener('change', () => { for (const item of serviceBoxes) item.box.checked = allServices.checked; refresh(); });
    for (const item of serviceBoxes) item.box.addEventListener('change', () => { allServices.checked = serviceBoxes.every((other) => other.box.checked); refresh(); });
    const summary = h('div', { class: 'ce-inline-notice', role: 'status' });
    const problem = h('div', { class: 'ce-inline-notice', role: 'alert', hidden: true });
    const submit = button('Buat Batch', { variant: 'primary', type: 'submit', icon: 'check' });
    const personalOnly = [shareMode.root, count.root, recipients.root];
    const publicOnly = [publicCode.root, quota.root, audience.root];

    const parseRecipients = (): { name: string; whatsapp?: string }[] => recipients.value().split(/\r?\n/).map((line) => line.trim()).filter(Boolean).map((line) => {
      const [first, ...rest] = line.split(/[,;\t]/).map((part) => part.trim());
      const phone = rest.find((part) => /\d{8,}/.test(part.replace(/\D/g, '')));
      return phone ? { name: first ?? '', whatsapp: phone } : { name: first ?? '' };
    });
    const total = (): { quantity: number; cap: number } => {
      const quantity = kind.value() === 'PUBLIC' ? Number(quota.value()) || 0 : shareMode.value() === 'LIST' ? parseRecipients().length : Number(count.value()) || 0;
      return { quantity, cap: quantity * (Number(amount.value()) || 0) };
    };
    function refresh(): void {
      const isPublic = kind.value() === 'PUBLIC';
      for (const root of personalOnly) root.hidden = isPublic;
      for (const root of publicOnly) root.hidden = !isPublic;
      if (!isPublic) { count.root.hidden = shareMode.value() !== 'COUNT'; recipients.root.hidden = shareMode.value() !== 'LIST'; }
      untilDate.root.hidden = validity.value() !== 'DATE';
      customDays.root.hidden = validity.value() !== 'CUSTOM';
      const { quantity, cap } = total();
      const left = data ? Math.max(0, data.finance_limit - data.finance_used_today) : 0;
      const needsOwner = Boolean(data && !data.can_approve && cap > left);
      summary.textContent = num(quantity) + ' voucher × ' + rupiah(Number(amount.value()) || 0) + ' = total paling banyak ' + rupiah(cap) + '.' + (needsOwner ? ' Sisa batas Admin Keuangan hari ini ' + rupiah(left) + ', jadi batch ini diajukan ke Owner dulu sebelum aktif.' : '');
      submit.lastChild!.textContent = needsOwner ? 'Ajukan Ke Owner' : 'Buat Batch';
    }
    for (const item of [kind, shareMode, amount, count, recipients, quota, validity]) { item.input.addEventListener('input', refresh); item.input.addEventListener('change', refresh); }

    const fields: Field[] = [kind, name, amount, shareMode, count, recipients, publicCode, quota, audience, validity, untilDate, customDays, claimUntil];
    const form = h('form', { class: 'ce-form', novalidate: true }, problem, ...fields.map((item) => item.root), servicesRoot, summary, h('div', { class: 'ce-dialog-foot' }, submit));
    const dialog = openDialog({ title: 'Buat Batch Voucher', body: form, variant: 'drawer' });
    refresh();
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      problem.hidden = true;
      const fail = (message: string): void => { problem.hidden = false; problem.textContent = message; };
      const isPublic = kind.value() === 'PUBLIC';
      const picked = serviceBoxes.filter((item) => item.box.checked).map((item) => item.code);
      if (!picked.length) { fail('Pilih minimal satu layanan.'); return; }
      if (name.value().trim().length < 3) { fail('Isi nama batch.'); return; }
      const validityValue = validity.value();
      if (validityValue === 'DATE' && !untilDate.value()) { fail('Isi tanggal akhir masa berlaku.'); return; }
      const payload: Record<string, unknown> = {
        kind: isPublic ? 'PUBLIC' : 'PERSONAL', name: name.value().trim(), amount: Math.round(Number(amount.value()) || 0),
        validity_days: validityValue === 'DATE' ? null : validityValue === 'CUSTOM' ? Math.round(Number(customDays.value()) || 0) : Number(validityValue),
        valid_until: validityValue === 'DATE' ? endOfDayWib(untilDate.value()) : null,
        claim_until: claimUntil.value() ? endOfDayWib(claimUntil.value()) : null,
        service_codes: picked.length === SERVICES.length ? null : picked,
      };
      if (isPublic) Object.assign(payload, { public_code: publicCode.value().trim(), quota: Math.round(Number(quota.value()) || 0), audience: audience.value() });
      else if (shareMode.value() === 'LIST') { const list = parseRecipients(); if (!list.length) { fail('Isi daftar penerima, satu orang per baris.'); return; } payload.recipients = list; }
      else payload.quota = Math.round(Number(count.value()) || 0);
      void withBusy(submit, async () => {
        const { data: created } = await post<{ needs_owner_approval: boolean }>('admin/vouchers/batches', payload);
        toast(created.needs_owner_approval ? 'Batch Diajukan Ke Owner.' : 'Batch Voucher Dibuat.', 'success');
        dialog.close();
        await draw('page');
      }, (error: ApiError) => fail(friendlyError(error)));
    });
  }

  mount(host, h('div', { class: 'ce-stack' }, pageHead('Voucher Ongkir', 'Kartu voucher ber-QR dan kode promo: buat batch, unduh JPG, pantau pemakaian.', button('Buat Batch', { variant: 'primary', icon: 'plus', onClick: () => createDialog() })), content));
  void draw();
  liveRefresh(content, ['review'], () => draw('quiet'), 60_000);
}
