import type { AppContext } from '../session.js';
import { ApiError, get, post } from '../ui/api.js';
import { badge, button, card, dataTable, emptyState, errorState, field, openDialog, pageHead, progressBar, skeleton, toast, withBusy, type Tone } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { dateTime } from '../ui/format.js';

type KeyRow = {
  id: string; name: string; status: 'ACTIVE' | 'EXPIRED' | 'REVOKED'; created_at: string; expires_at: string; days_left: number;
  daily_quota: number; used_today: number; remaining_today: number; last_used_at: string | null;
};
type Created = KeyRow & { key: string };

const STATUS: Record<KeyRow['status'], { label: string; tone: Tone }> = {
  ACTIVE: { label: 'Aktif', tone: 'success' }, EXPIRED: { label: 'Kedaluwarsa', tone: 'warning' }, REVOKED: { label: 'Dicabut', tone: 'neutral' },
};

/**
 * Akses API untuk Hermes (Owner, 6 Okt 2026): the Owner sees each key's remaining validity and today's quota use, creates keys
 * (shown once), and revokes them. Nothing here ever shows a key again after it is created.
 */
export function renderOwnerApiKeys(host: HTMLElement, _app: AppContext): void {
  const listHost = h('div', { class: 'ce-stack' }, skeleton(3));

  function showOnce(created: Created): void {
    const copy = button('Salin Key', { variant: 'primary', icon: 'check', full: true, onClick: () => {
      navigator.clipboard.writeText(created.key).then(() => toast('Key Disalin.', 'success'), () => toast('Salin Manual Dari Kotak Di Atas.', 'info'));
    } });
    openDialog({
      title: 'Key Baru: ' + created.name, variant: 'sheet',
      body: [
        h('p', { class: 'ce-muted ce-keep' }, 'Key Ini Hanya Ditampilkan Sekali. Simpan Di Konfigurasi Hermes Sekarang; Setelah Ditutup, Key Tidak Bisa Dilihat Lagi.'),
        h('code', { class: 'ce-block', style: 'word-break: break-all; padding: 12px; border-radius: 12px; background: var(--surface-section);' }, created.key),
        h('small', { class: 'ce-hint' }, 'Berlaku Sampai ' + dateTime(created.expires_at) + ' · Kuota ' + created.daily_quota + ' Permintaan Per Hari.'),
      ],
      footer: copy,
    });
  }

  function openCreate(): void {
    const name = field({ name: 'name', label: 'Nama Key', required: true, maxlength: 60, value: 'Hermes finance' });
    const days = field({ name: 'days', label: 'Masa Berlaku (Hari)', type: 'number', required: true, min: 1, max: 365, value: '90', hint: 'Default 90 Hari.' });
    const quota = field({ name: 'daily_quota', label: 'Kuota Per Hari (Permintaan)', type: 'number', required: true, min: 1, max: 1000, value: '30' });
    const save = button('Buat Key', { variant: 'primary', icon: 'check', full: true });
    const dialog = openDialog({
      title: 'Buat Key Hermes', variant: 'sheet',
      body: [h('p', { class: 'ce-muted ce-desc-hide' }, 'Key Hanya Membaca Laporan Harian. Masa Berlaku Dan Kuota Per Hari Bisa Diatur Di Sini.'), name.root, days.root, quota.root],
      footer: save,
    });
    save.addEventListener('click', () => {
      void withBusy(save, async () => {
        try {
          const { data } = await post<Created>('owner/api-keys', { name: name.value().trim(), days: Number(days.value()), daily_quota: Number(quota.value()) }, { idempotent: true });
          dialog.close();
          showOnce(data);
          await load();
        } catch (error) {
          toast(error instanceof ApiError || error instanceof Error ? error.message : 'Key Belum Dibuat.', 'error');
        }
      });
    });
  }

  function revoke(row: KeyRow): void {
    if (!window.confirm('Cabut Key "' + row.name + '"? Hermes Tidak Bisa Memakainya Lagi.')) return;
    void post('owner/api-keys/' + row.id + '/revoke', {}).then(() => { toast('Key Dicabut.', 'success'); void load(); }, (error: unknown) => toast(error instanceof Error ? error.message : 'Key Belum Dicabut.', 'error'));
  }

  async function load(): Promise<void> {
    try {
      const { data } = await get<KeyRow[]>('owner/api-keys');
      if (!data.length) { mount(listHost, emptyState('shield', 'Belum Ada Key', 'Buat Key Untuk Hermes, Lalu Simpan Di Konfigurasinya.')); return; }
      mount(listHost, dataTable(
        [{ label: 'Key', title: true }, { label: 'Status' }, { label: 'Berlaku Sampai' }, { label: 'Kuota Hari Ini' }, { label: 'Terakhir Dipakai' }, { label: 'Aksi', action: true }],
        data.map((row) => {
          const info = STATUS[row.status];
          const percent = row.daily_quota ? (row.used_today / row.daily_quota) * 100 : 0;
          return [
            h('strong', null, row.name),
            badge(info.label, info.tone),
            h('div', null, dateTime(row.expires_at), h('small', { class: 'ce-hint ce-block' }, row.status === 'ACTIVE' ? 'sisa ' + row.days_left + ' hari' : '')),
            h('div', { class: 'ce-stack' }, progressBar(percent, row.used_today + ' dari ' + row.daily_quota)),
            row.last_used_at ? dateTime(row.last_used_at) : '—',
            row.status === 'ACTIVE' ? button('Cabut', { size: 'sm', variant: 'danger', icon: 'cross', onClick: () => revoke(row) }) : null,
          ];
        }),
      ));
    } catch (error) {
      mount(listHost, errorState(error instanceof Error ? error.message : 'Daftar Key Belum Dapat Dimuat.', () => { void load(); }));
    }
  }

  mount(host, h('div', { class: 'ce-stack' },
    pageHead('Akses API Hermes', 'Kunci Untuk Agen Hermes: Laporan Harian Saja, Berlaku 90 Hari, Dibatasi Kuota Per Hari, Dan Bisa Dicabut.', button('Buat Key Baru', { variant: 'primary', icon: 'plus', onClick: openCreate })),
    card('Key Aktif Dan Riwayat', listHost)));
  void load();
}
