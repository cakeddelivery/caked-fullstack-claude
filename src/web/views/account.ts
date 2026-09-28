import type { AppContext } from '../session.js';
import { get, post, put, request, type PageInfo } from '../ui/api.js';
import { badge, button, card, confirmDialog, emptyState, errorState, field, keyValues, skeleton, toast, withBusy } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { dateTime } from '../ui/format.js';
import { icon, type IconName } from '../ui/icons.js';
import { enablePush, pushPermission } from '../ui/push.js';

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

type AuthCapabilities = { google_login: boolean; email_login: boolean; staff_otp_login: boolean };

/** Google-only mode: the extra verification is a fresh Google login instead of an emailed code. */
function googleStepUpButton(): HTMLElement {
  return button('Konfirmasi dengan Google', {
    variant: 'primary', icon: 'key', full: true,
    onClick: (_event, target) => {
      void withBusy(target, async () => {
        const returnTo = window.location.hash || '#/profil';
        const { data } = await get<{ url: string }>('auth/google/step-up/start?return_to=' + encodeURIComponent(returnTo));
        window.location.href = data.url;
      });
    },
  });
}

/** Shows the OTP controls, or the Google button when the server only allows Google sign-in for staff. `onMode` lets a caller react (e.g. hide itself). */
function stepUpControls(otpUi: HTMLElement, onMode?: (googleOnly: boolean) => void): HTMLElement {
  const slot = h('div', { class: 'ce-stack' }, skeleton(1));
  void get<AuthCapabilities>('auth/capabilities').then(({ data }) => {
    const googleOnly = data.google_login && !data.staff_otp_login;
    onMode?.(googleOnly);
    mount(slot, googleOnly ? googleStepUpButton() : otpUi);
  }).catch(() => mount(slot, otpUi));
  return slot;
}

/** Extra verification before sensitive approvals: Owner by OTP, or any staff account by a fresh Google login. */
function stepUpPanel(app: AppContext): HTMLElement | null {
  const isOwner = app.identity.roles.some((grant) => grant.role === 'OWNER' && grant.scope.toUpperCase() === 'GLOBAL');
  const isStaff = app.identity.roles.some((grant) => ['OWNER', 'OPS_ADMIN', 'FINANCE_ADMIN'].includes(grant.role));
  if (!isStaff) return null;
  const elevated = app.identity.verification_level === 'ELEVATED' && Date.parse(app.identity.elevated_until ?? '') > Date.now();
  let challengeId = '';
  const code = field({ name: 'code', label: 'Kode OTP verifikasi tambahan', required: true, inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 6, minlength: 6 });
  const form = h('form', { class: 'ce-form', hidden: true, novalidate: true }, code.root);
  const verify = button('Aktifkan akses sensitif', { variant: 'primary', type: 'submit' });
  form.append(verify);
  const request = button('Kirim OTP verifikasi tambahan', {
    icon: 'key',
    onClick: (_event, target) => {
      void withBusy(target, async () => {
        const { data } = await post<{ challenge_id: string }>('auth/step-up/request', {});
        challengeId = data.challenge_id;
        form.hidden = false;
        code.input.focus();
        toast('OTP verifikasi tambahan dikirim ke email Anda.', 'success');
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
  const panel = card(isOwner ? 'Verifikasi tambahan Owner' : 'Verifikasi tambahan', [
    h('p', { class: 'ce-muted' }, elevated ? 'Akses sensitif aktif sampai ' + dateTime(app.identity.elevated_until) + '.' : 'Untuk aksi sensitif, verifikasi ulang dengan login ulang Google, atau OTP email bila diaktifkan. Berlaku untuk sesi ini.'),
    stepUpControls(h('div', { class: 'ce-stack' }, request, form), (googleOnly) => { panel.hidden = !googleOnly && !isOwner; }),
  ]);
  return panel;
}

function isElevated(app: AppContext): boolean {
  return app.identity.verification_level === 'ELEVATED' && Date.parse(app.identity.elevated_until ?? '') > Date.now();
}

/** Self step-up (any non-guest account, not just Owner) — shared by the Google-account and email-login panels, both of which change something sensitive about how the account signs in. */
function selfStepUpForm(app: AppContext, hint: string, onVerified: () => void): HTMLElement {
  let challengeId = '';
  const code = field({ name: 'code', label: 'Kode OTP verifikasi tambahan', required: true, inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 6, minlength: 6 });
  const form = h('form', { class: 'ce-form', hidden: true, novalidate: true }, code.root);
  const verify = button('Aktifkan akses sensitif', { variant: 'primary', type: 'submit' });
  form.append(verify);
  const request = button('Kirim OTP verifikasi tambahan', {
    icon: 'key',
    onClick: (_event, target) => {
      void withBusy(target, async () => {
        const { data } = await post<{ challenge_id: string }>('auth/self-step-up/request', {});
        challengeId = data.challenge_id;
        form.hidden = false;
        code.input.focus();
        toast('OTP verifikasi tambahan dikirim ke email Anda.', 'success');
      });
    },
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    code.setError(null);
    if (!/^\d{6}$/.test(code.value())) { code.setError('Kode OTP terdiri dari 6 digit angka.'); return; }
    void withBusy(verify, async () => {
      await post('auth/self-step-up/verify', { challenge_id: challengeId, code: code.value() });
      code.input.value = '';
      toast('Verifikasi tambahan berhasil.', 'success');
      await app.reloadIdentity();
      onVerified();
    }, (error) => code.setError(error.message));
  });
  return h('div', { class: 'ce-stack' }, h('p', { class: 'ce-muted' }, hint), stepUpControls(h('div', { class: 'ce-stack' }, request, form)));
}

/** Email login (mandatory for Admin/Driver): add or change the account's login email, requires self-step-up first. */
function emailLoginPanel(app: AppContext): HTMLElement {
  const body = h('div', { class: 'ce-stack' }, skeleton(1));
  const panel = card('Email login', body);

  function render(): void {
    mount(body);
    const current = app.identity.email;
    body.append(h('p', { class: 'ce-muted' }, current ? 'Email login saat ini: ' + current + '.' : 'Belum ada email login. Wajib diisi supaya bisa masuk lewat kode email.'));
    if (!isElevated(app)) { body.append(selfStepUpForm(app, 'Diperlukan sekali lagi untuk mengubah email login. Berlaku maksimal lima menit.', render)); return; }
    const emailField = field({ name: 'email', label: 'Email login', type: 'email', required: true, autocomplete: 'email', maxlength: 200, value: current ?? '' });
    const form = h('form', { class: 'ce-form', novalidate: true }, emailField.root, button(current ? 'Simpan perubahan' : 'Simpan email', { variant: 'primary', type: 'submit' }));
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      emailField.setError(null);
      const value = emailField.value().trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) { emailField.setError('Isi alamat email yang valid.'); return; }
      void withBusy(form.querySelector('button')!, async () => {
        await put('auth/email', { email: value });
        toast('Email login tersimpan.', 'success');
        await app.reloadIdentity();
        render();
      }, (error) => emailField.setError(error.message));
    });
    body.append(form);
  }

  render();
  return panel;
}

type GoogleStatus = { linked: boolean; email: string | null };

/**
 * Google as a backup sign-in path (Owner/Ops/Finance/Driver — customers never see this view). Phone number stays
 * primary: this only links/unlinks Google to the already-authenticated account, mirroring `stepUpPanel` but with
 * self-step-up (any account, not just Owner) since linking is a capability of owning the account.
 */
function googleAccountPanel(app: AppContext): HTMLElement {
  const body = h('div', { class: 'ce-stack' }, skeleton(1));
  const panel = card('Akun Google', body);

  async function render(): Promise<void> {
    mount(body, skeleton(1));
    let status: GoogleStatus; let googleEnabled: boolean;
    try {
      const [caps, current] = await Promise.all([get<{ google_login: boolean }>('auth/capabilities'), get<GoogleStatus>('auth/google/status')]);
      googleEnabled = caps.data.google_login;
      status = current.data;
    } catch (error) {
      mount(body, errorState(error instanceof Error ? error.message : 'Data tidak dapat dimuat.', () => { void render(); }));
      return;
    }
    const parts: (HTMLElement | null)[] = [h('p', { class: 'ce-muted' }, status.linked ? 'Terhubung sebagai ' + status.email + '.' : 'Belum terhubung.')];
    if (!isElevated(app)) {
      parts.push(selfStepUpForm(app, 'Diperlukan sekali lagi untuk menghubungkan atau memutuskan tautan akun Google. Berlaku maksimal lima menit.', () => { void render(); }));
    } else if (status.linked) {
      parts.push(button('Putuskan tautan akun Google', {
        variant: 'danger', icon: 'cross',
        onClick: (_event, target) => {
          void (async () => {
            const ok = await confirmDialog('Putuskan tautan Google', 'Tautan akan dibuat lagi otomatis saat Anda masuk dengan Google memakai email terdaftar. Putuskan hanya bila ingin mengganti akun Google.', 'Putuskan', true);
            if (!ok) return;
            await withBusy(target, async () => { await request('DELETE', 'auth/google'); toast('Tautan Google diputuskan.', 'success'); await render(); });
          })();
        },
      }));
    } else if (googleEnabled) {
      parts.push(button('Hubungkan akun Google', {
        variant: 'primary', full: true,
        onClick: (_event, target) => {
          void withBusy(target, async () => {
            const { data } = await get<{ url: string }>('auth/google/link/start');
            window.location.href = data.url;
          });
        },
      }));
    } else {
      parts.push(h('p', { class: 'ce-muted' }, 'Login Google belum diaktifkan di server ini.'));
    }
    mount(body, ...parts);
  }

  void render();
  return panel;
}

/** Push notification is the default channel now (Owner decision); WhatsApp only applies when no active subscription exists. */
function pushNotificationCard(): HTMLElement {
  const status = h('p', { class: 'ce-muted' });
  const enableBtn = button('Aktifkan notifikasi di perangkat ini', { variant: 'primary', icon: 'bell', full: true, onClick: (_event, target) => {
    void withBusy(target, async () => {
      const ok = await enablePush('/sw.js', 'push/subscribe');
      draw();
      toast(ok ? 'Notifikasi push diaktifkan di perangkat ini.' : 'Notifikasi tidak dapat diaktifkan. Periksa izin notifikasi peramban Anda.', ok ? 'success' : 'error');
    });
  } });
  function draw(): void {
    const permission = pushPermission();
    if (permission === 'unsupported') status.textContent = 'Peramban ini tidak mendukung notifikasi push.';
    else if (permission === 'granted') status.textContent = 'Notifikasi push aktif di perangkat ini.';
    else if (permission === 'denied') status.textContent = 'Notifikasi diblokir di pengaturan peramban. Aktifkan lewat pengaturan situs untuk menerima notifikasi.';
    else status.textContent = 'Belum aktif. Tanpa ini, notifikasi (order, top-up, klaim, dll.) tetap dikirim lewat WhatsApp.';
    enableBtn.hidden = permission === 'granted' || permission === 'unsupported' || permission === 'denied';
  }
  draw();
  return card('Notifikasi Push', [status, enableBtn]);
}

type SettingsKey = 'push' | 'email' | 'sessions' | 'google' | 'devices';
const SETTINGS_MENU: { key: SettingsKey; label: string; icon: IconName }[] = [
  { key: 'push', label: 'Notifikasi Push', icon: 'bell' },
  { key: 'email', label: 'Email Login', icon: 'key' },
  { key: 'sessions', label: 'Sesi Aktif dan Riwayat', icon: 'history' },
  { key: 'google', label: 'Akun Google', icon: 'shield' },
  { key: 'devices', label: 'Perangkat', icon: 'phone' },
];

export function renderAccount(host: HTMLElement, app: AppContext): void {
  const { identity } = app;
  const sessions = h('div');
  const devices = h('div');
  let entriesLoaded = false;

  /** Grouped behind one "Pengaturan" menu instead of five always-expanded cards: picking an item is what loads
   * and shows its own full content, so the account page starts short and each section only costs what it needs. */
  function settingsDetail(key: SettingsKey): HTMLElement {
    if (key === 'push') return pushNotificationCard();
    if (key === 'email') return emailLoginPanel(app);
    if (key === 'google') return googleAccountPanel(app);
    if (!entriesLoaded) { entriesLoaded = true; entryList('sessions', app, sessions); entryList('devices', app, devices); }
    if (key === 'sessions') return card('Sesi aktif dan riwayat', sessions);
    return card('Perangkat', devices, { footer: h('small', null, 'Mencabut perangkat mengakhiri semua sesi pada perangkat tersebut.') });
  }

  function drawSettingsDetail(key: SettingsKey): void {
    const item = SETTINGS_MENU.find((entry) => entry.key === key)!;
    mount(host, h('div', { class: 'ce-stack' },
      h('div', { class: 'ce-row-between' }, button('Kembali', { variant: 'ghost', icon: 'chevron', onClick: () => drawSettingsMenu() }), h('strong', null, item.label)),
      settingsDetail(key)));
  }

  function drawSettingsMenu(): void {
    mount(host, h('div', { class: 'ce-stack' },
      h('div', { class: 'ce-row-between' }, button('Kembali', { variant: 'ghost', icon: 'chevron', onClick: () => drawMain() }), h('strong', null, 'Pengaturan')),
      h('div', { class: 'ce-list' }, SETTINGS_MENU.map((item) =>
        h('button', { type: 'button', class: 'ce-list-item ce-tappable-row', onClick: () => drawSettingsDetail(item.key) },
          h('div', { class: 'ce-row' }, icon(item.icon, { size: 18 }), h('strong', null, item.label)),
          icon('chevron', { size: 18 }))))));
  }

  function drawMain(): void {
    mount(
      host,
      h('div', { class: 'ce-stack' },
        card('Profil', keyValues([
          ['Nama', identity.display_name ?? '—'],
          ['Jenis akses', identity.user_type ?? '—'],
          ['Peran', identity.roles.map((grant) => grant.role + ' (' + grant.scope + ')').join(', ') || '—'],
          ['Status akun', identity.status ?? '—'],
        ])),
        stepUpPanel(app),
        h('button', { type: 'button', class: 'ce-list-item ce-tappable-row', onClick: () => drawSettingsMenu() },
          h('div', null, h('strong', null, 'Pengaturan'), h('small', null, 'Notifikasi, login, sesi, dan perangkat')),
          icon('chevron', { size: 18 })),
        button('Keluar', { icon: 'logout', full: true, onClick: (_event, target) => {
          void (async () => {
            const ok = await confirmDialog('Keluar', 'Anda akan keluar dari akun ini di perangkat ini.', 'Keluar', true);
            if (!ok) return;
            await withBusy(target, () => app.logout());
          })();
        } }),
      ),
    );
  }

  drawMain();
}
