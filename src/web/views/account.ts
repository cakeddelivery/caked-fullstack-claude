import type { AppContext } from '../session.js';
import { get, post, type PageInfo } from '../ui/api.js';
import { badge, button, card, confirmDialog, emptyState, errorState, field, keyValues, skeleton, toast, withBusy } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { dateTime } from '../ui/format.js';

type Entry = { id: string; name?: string; platform?: string; current: boolean; issued_at: string; expires_at?: string; revoked_at: string | null; last_seen_at: string | null };

function entryStatus(entry: Entry): HTMLElement {
  if (entry.revoked_at) return badge('Dicabut', 'danger', 'cross');
  if (entry.expires_at && new Date(entry.expires_at).getTime() <= Date.now()) return badge('Kedaluwarsa', 'neutral', 'history');
  return badge(entry.current ? 'Aktif · perangkat ini' : 'Aktif', 'success', 'check');
}

function entryList(kind: 'sessions' | 'devices', app: AppContext, host: HTMLElement): void {
  let cursor: string | null = null;
  const list = h('div', { class: 'ce-list' });
  const more = button('Muat berikutnya', { onClick: (_event, target) => { void withBusy(target, () => load(true)); } });
  more.hidden = true;

  async function load(append: boolean): Promise<void> {
    if (!append) mount(list, skeleton(2));
    try {
      const suffix = append && cursor ? '&cursor=' + encodeURIComponent(cursor) : '';
      const { data, page } = await get<Entry[]>('auth/' + kind + '?limit=10' + suffix);
      if (!append) mount(list);
      if (!data.length && !append) list.append(emptyState('shield', 'Belum ada data', 'Tidak ada entri untuk ditampilkan.'));
      for (const entry of data) {
        const revoke = button(kind === 'devices' ? 'Cabut perangkat' : 'Cabut sesi', {
          variant: 'danger',
          onClick: (_event, target) => {
            void (async () => {
              const ok = await confirmDialog('Cabut akses', (kind === 'devices' ? 'Cabut perangkat ini dan akhiri seluruh sesinya?' : 'Cabut sesi ini?') + (entry.current ? ' Anda akan keluar dari halaman ini.' : ''), 'Cabut', true);
              if (!ok) return;
              await withBusy(target, async () => {
                await post('auth/' + kind + '/' + encodeURIComponent(entry.id) + '/revoke', {});
                if (entry.current) { await app.logout(); return; }
                toast('Akses berhasil dicabut.', 'success');
                await load(false);
              });
            })();
          },
        });
        const expired = Boolean(entry.expires_at && new Date(entry.expires_at).getTime() <= Date.now());
        list.append(
          h('article', { class: 'ce-list-item' },
            h('div', null,
              h('strong', null, kind === 'devices' ? entry.name ?? 'Perangkat' : entry.current ? 'Sesi halaman ini' : 'Sesi akun'),
              entryStatus(entry),
              h('small', null, (entry.platform ? 'Platform ' + entry.platform + ' · ' : '') + 'Dibuat ' + dateTime(entry.issued_at) + ' · Terakhir aktif ' + dateTime(entry.last_seen_at))),
            !entry.revoked_at && !expired ? revoke : null),
        );
      }
      const info: PageInfo | null = page;
      cursor = info?.next_cursor ?? null;
      more.hidden = !info?.has_more || !cursor;
    } catch (error) {
      mount(list, errorState(error instanceof Error ? error.message : 'Data tidak dapat dimuat.', () => { void load(false); }));
    }
  }
  host.append(list, more);
  void load(false);
}

/** Owner-only extra verification (OTP) before sensitive approvals. */
function stepUpPanel(app: AppContext): HTMLElement | null {
  if (!app.identity.roles.some((grant) => grant.role === 'OWNER' && grant.scope.toUpperCase() === 'GLOBAL')) return null;
  const elevated = app.identity.verification_level === 'ELEVATED' && Date.parse(app.identity.elevated_until ?? '') > Date.now();
  let challengeId = '';
  const code = field({ name: 'code', label: 'Kode OTP verifikasi tambahan', required: true, inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 6, minlength: 6 });
  const form = h('form', { class: 'ce-form', hidden: true, novalidate: true }, code.root);
  const verify = button('Aktifkan akses sensitif', { variant: 'primary', type: 'submit' });
  form.append(verify);
  const request = button('Kirim OTP verifikasi tambahan', {
    icon: 'phone',
    onClick: (_event, target) => {
      void withBusy(target, async () => {
        const { data } = await post<{ challenge_id: string }>('auth/step-up/request', {});
        challengeId = data.challenge_id;
        form.hidden = false;
        code.input.focus();
        toast('OTP verifikasi tambahan dikirim.', 'success');
      });
    },
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    code.setError(null);
    if (!/^\d{6}$/.test(code.value())) { code.setError('Kode OTP terdiri dari 6 digit angka.'); return; }
    void withBusy(verify, async () => {
      await post('auth/step-up/verify', { challenge_id: challengeId, code: code.value() });
      code.input.value = '';
      toast('Verifikasi tambahan berhasil.', 'success');
      await app.reloadIdentity();
    }, (error) => code.setError(error.message));
  });
  return card('Verifikasi tambahan Owner', [
    h('p', { class: 'ce-muted' }, elevated ? 'Akses sensitif aktif sampai ' + dateTime(app.identity.elevated_until) + '.' : 'Untuk mengajukan atau menyetujui perubahan akses, verifikasi ulang dengan OTP WhatsApp. Berlaku maksimal lima menit.'),
    request, form,
  ]);
}

export function renderAccount(host: HTMLElement, app: AppContext): void {
  const { identity } = app;
  const sessions = h('div');
  const devices = h('div');
  mount(
    host,
    h('div', { class: 'ce-stack' },
      card('Profil', keyValues([
        ['Nama', identity.display_name ?? '—'],
        ['Jenis akses', identity.user_type ?? '—'],
        ['Peran', identity.roles.map((grant) => grant.role + ' (' + grant.scope + ')').join(', ') || '—'],
        ['Status akun', identity.status ?? '—'],
      ]), { action: button('Keluar', { icon: 'logout', onClick: (_event, target) => { void withBusy(target, () => app.logout()); } }) }),
      stepUpPanel(app),
      card('Sesi aktif dan riwayat', sessions),
      card('Perangkat', devices, { footer: h('small', null, 'Mencabut perangkat mengakhiri semua sesi pada perangkat tersebut.') }),
    ),
  );
  entryList('sessions', app, sessions);
  entryList('devices', app, devices);
}
