import { ADMIN_ROLES, hasRole, type AppContext } from '../session.js';
import { get, post, put, request, type PageInfo } from '../ui/api.js';
import { badge, button, card, confirmDialog, openDialog, emptyState, errorState, field, keyValues, skeleton, toast, withBusy } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { dateTime } from '../ui/format.js';
import { icon, type IconName } from '../ui/icons.js';
import { siblingPortalUrl, portalKind } from '../ui/portal.js';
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

type AuthCapabilities = { google_login: boolean; email_login: boolean; staff_otp_login: boolean; password_login: boolean };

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

type PasswordStatus = { has_password: boolean; username: string | null; nama_stay?: string | null; whatsapp_number?: string | null };

/** Re-entering the account password also elevates the session, so sensitive actions stay reachable while Google is down. */
function passwordStepUpForm(app: AppContext, onVerified?: () => void): HTMLElement {
  const password = field({ name: 'step_up_password', label: 'Kata sandi', type: 'password', required: true, autocomplete: 'current-password', maxlength: 128 });
  const submit = button('Konfirmasi dengan kata sandi', { variant: 'primary', type: 'submit', full: true });
  const form = h('form', { class: 'ce-form', novalidate: true }, password.root, submit);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    password.setError(null);
    if (!password.value()) { password.setError('Isi kata sandi.'); return; }
    void withBusy(submit, async () => {
      await post('auth/password/step-up', { password: password.value() });
      password.input.value = '';
      toast('Verifikasi tambahan berhasil.', 'success');
      await app.reloadIdentity();
      onVerified?.();
    }, (error) => { password.input.value = ''; password.setError(error.message); });
  });
  return form;
}

/** Shows the OTP controls, or the Google button when the server only allows Google sign-in for staff; a password re-check is offered too once one is set. `onMode` lets a caller react (e.g. hide itself). */
function stepUpControls(app: AppContext, otpUi: HTMLElement, options: { onMode?: (googleOnly: boolean) => void; onVerified?: () => void } = {}): HTMLElement {
  const slot = h('div', { class: 'ce-stack' }, skeleton(1));
  void get<AuthCapabilities>('auth/capabilities').then(async ({ data }) => {
    const googleOnly = data.google_login && !data.staff_otp_login;
    options.onMode?.(googleOnly);
    const parts: HTMLElement[] = [googleOnly ? googleStepUpButton() : otpUi];
    if (data.password_login) {
      try {
        const { data: status } = await get<PasswordStatus>('auth/password');
        if (status.has_password) parts.push(h('p', { class: 'ce-muted' }, 'Atau, bila Google bermasalah:'), passwordStepUpForm(app, options.onVerified));
      } catch { /* the password option simply stays hidden */ }
    }
    mount(slot, parts);
  }).catch(() => mount(slot, otpUi));
  return slot;
}

/** Extra verification before sensitive approvals, by 6-digit PIN. Gone from Profil Saya once the session is verified (Owner, 2 Nov 2026). */
function stepUpPanel(app: AppContext): HTMLElement | null {
  const isOwner = app.identity.roles.some((grant) => grant.role === 'OWNER' && grant.scope.toUpperCase() === 'GLOBAL');
  const isStaff = app.identity.roles.some((grant) => ['OWNER', 'OPS_ADMIN', 'FINANCE_ADMIN'].includes(grant.role));
  if (!isStaff || isElevated(app)) return null;
  return card(isOwner ? 'Verifikasi tambahan Owner' : 'Verifikasi tambahan', [
    selfStepUpForm(app, 'Untuk aksi sensitif, masukkan PIN 6 digit. Berlaku untuk sesi ini.', () => { void app.reloadIdentity(); }),
  ]);
}

export function isElevated(app: AppContext): boolean {
  return app.identity.verification_level === 'ELEVATED' && Date.parse(app.identity.elevated_until ?? '') > Date.now();
}

/** Owner, 22 Okt 2026 (poin 6): the same verification, embeddable in a drawer so an approval screen need not send the Admin to Profil Saya and back. */
export function inlineStepUp(app: AppContext, onVerified: () => void): HTMLElement {
  return selfStepUpForm(app, 'Verifikasi ulang sekali, lalu Anda kembali ke layar sebelumnya. Berlaku maksimal lima menit.', onVerified);
}

/** Verification popup for every sensitive action: opened by the shell when the API refuses with ELEVATION_REQUIRED, or by a banner button. */
export function openStepUpPopup(app: AppContext, onVerified?: () => void): void {
  if (document.querySelector('dialog.ce-step-up-popup[open]')) return;
  const popup = openDialog({
    title: 'Verifikasi tambahan diperlukan', variant: 'modal',
    body: h('div', { class: 'ce-stack ce-step-up-popup-body' },
      h('p', null, 'Aksi ini butuh Verifikasi tambahan. Verifikasi sekali di sini, lalu ulangi aksi tadi.'),
      inlineStepUp(app, () => { popup.close(); onVerified?.(); })),
  });
  popup.root.classList.add('ce-step-up-popup');
}

type PinStatus = { has_pin: boolean };

/** A 6-digit numeric field with an eye button so the PIN can be checked while typing (Owner, 2 Nov 2026). */
function pinField(name: string, label: string, autocomplete: string): { root: HTMLElement; input: HTMLInputElement; value: () => string; setError: (message: string | null) => void } {
  const f = field({ name, label, type: 'password', required: true, inputmode: 'numeric', autocomplete, maxlength: 6, minlength: 6, pattern: '[0-9]{6}' });
  const input = f.input as HTMLInputElement;
  const eye = h('button', { type: 'button', class: 'ce-btn ce-btn-ghost', 'aria-label': 'Tampilkan PIN', 'aria-pressed': 'false', onClick: () => {
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    eye.setAttribute('aria-pressed', String(show));
    eye.setAttribute('aria-label', show ? 'Sembunyikan PIN' : 'Tampilkan PIN');
  } }, icon('eye', { size: 18 }));
  input.addEventListener('input', () => { input.value = input.value.replace(/\D/g, '').slice(0, 6); });
  const row = h('div', { class: 'ce-pin-row' });
  input.replaceWith(row);
  row.append(input, eye);
  return { root: f.root, input, value: () => input.value, setError: f.setError };
}

/** Create the 6-digit PIN (needs the session to be elevated already) — also used to change a PIN when `withCurrent` is set. */
function pinCreateForm(app: AppContext, options: { withCurrent: boolean; onDone: () => void }): HTMLElement {
  const current = options.withCurrent ? pinField('current_pin', 'PIN saat ini', 'current-password') : null;
  const next = pinField('new_pin', options.withCurrent ? 'PIN baru' : 'Buat PIN 6 digit', 'new-password');
  const confirm = pinField('confirm_pin', 'Ulangi PIN', 'new-password');
  const submit = button(options.withCurrent ? 'Ganti PIN' : 'Simpan PIN', { variant: 'primary', type: 'submit', full: true });
  const form = h('form', { class: 'ce-form', novalidate: true }, current?.root ?? null, next.root, confirm.root, submit);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    for (const item of [current, next, confirm]) item?.setError(null);
    if (current && !/^\d{6}$/.test(current.value())) { current.setError('PIN terdiri dari 6 digit angka.'); return; }
    if (!/^\d{6}$/.test(next.value())) { next.setError('PIN terdiri dari 6 digit angka.'); return; }
    if (next.value() !== confirm.value()) { confirm.setError('PIN tidak sama.'); return; }
    void withBusy(submit, async () => {
      await put('auth/step-up-pin', { new_pin: next.value(), ...(current ? { current_pin: current.value() } : {}) });
      toast('PIN tersimpan.', 'success');
      await app.reloadIdentity();
      options.onDone();
    }, (error) => next.setError(error.message));
  });
  return form;
}

/** Verifikasi tambahan with the 6-digit PIN; first time (no PIN yet) the person verifies once the old way and then makes a PIN. */
function selfStepUpForm(app: AppContext, hint: string, onVerified: () => void): HTMLElement {
  const slot = h('div', { class: 'ce-stack' }, skeleton(1));
  function showPin(): void {
    const pin = pinField('step_up_pin', 'PIN verifikasi', 'current-password');
    const submit = button('Verifikasi', { variant: 'primary', type: 'submit', full: true });
    const form = h('form', { class: 'ce-form', novalidate: true }, pin.root, submit);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      pin.setError(null);
      if (!/^\d{6}$/.test(pin.value())) { pin.setError('PIN terdiri dari 6 digit angka.'); return; }
      void withBusy(submit, async () => {
        await post('auth/step-up-pin/verify', { pin: pin.value() });
        pin.input.value = '';
        toast('Verifikasi tambahan berhasil.', 'success');
        await app.reloadIdentity();
        onVerified();
      }, (error) => { pin.input.value = ''; pin.setError(error.message); });
    });
    const forgot = h('div', { class: 'ce-stack' });
    const forgotBtn = button('Lupa PIN?', { variant: 'ghost', onClick: () => {
      forgotBtn.hidden = true;
      mount(forgot, h('p', { class: 'ce-muted' }, 'Verifikasi dulu dengan cara lama, lalu buat PIN baru.'), legacyStepUpForm(app, '', () => {
        void (async () => { await request('DELETE', 'auth/step-up-pin'); showCreate(); })().catch((error: Error) => toast(error.message, 'error'));
      }));
    } });
    mount(slot, h('p', { class: 'ce-muted' }, hint), form, forgotBtn, forgot);
    pin.input.focus();
  }
  function showCreate(): void {
    mount(slot, h('p', { class: 'ce-muted' }, 'Buat PIN 6 digit untuk Verifikasi tambahan. PIN ini yang dipakai berikutnya, tidak perlu Google lagi.'), pinCreateForm(app, { withCurrent: false, onDone: onVerified }));
  }
  void get<PinStatus>('auth/step-up-pin').then(({ data }) => {
    if (data.has_pin) { showPin(); return; }
    if (isElevated(app)) { showCreate(); return; }
    mount(slot, h('p', { class: 'ce-muted' }, 'Belum ada PIN. Verifikasi sekali dengan cara lama, lalu buat PIN 6 digit.'), legacyStepUpForm(app, '', showCreate));
  }).catch((error: Error) => mount(slot, errorState(error.message, () => onVerified())));
  return slot;
}

/** Pengaturan, "PIN Verifikasi": change the PIN (needs the current one), or create it when there is none yet. */
function pinSettingsPanel(app: AppContext): HTMLElement {
  const body = h('div', { class: 'ce-stack' }, skeleton(1));
  const panel = card('PIN Verifikasi', body);
  function render(): void {
    mount(body, skeleton(1));
    void get<PinStatus>('auth/step-up-pin').then(({ data }) => {
      if (data.has_pin) {
        mount(body, h('p', null, badge('PIN sudah diatur', 'success')), h('p', { class: 'ce-muted' }, 'PIN 6 digit dipakai untuk Verifikasi tambahan. Lupa PIN? Buka Verifikasi tambahan lalu pilih Lupa PIN.'), pinCreateForm(app, { withCurrent: true, onDone: render }));
      } else {
        mount(body, h('p', null, badge('Belum diatur', 'warning')), selfStepUpForm(app, 'Buat PIN 6 digit untuk Verifikasi tambahan.', render));
      }
    }).catch((error: Error) => mount(body, errorState(error.message, render)));
  }
  render();
  return panel;
}

/** Old check (Google re-login or emailed code). Since 2 Nov 2026 only the bootstrap for the first PIN and the "Lupa PIN" fallback. Shared by the Google-account and email-login panels, both of which change something sensitive about how the account signs in. */
function legacyStepUpForm(app: AppContext, hint: string, onVerified: () => void): HTMLElement {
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
  return h('div', { class: 'ce-stack' }, h('p', { class: 'ce-muted' }, hint), stepUpControls(app, h('div', { class: 'ce-stack' }, request, form), { onVerified }));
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

/** Password sign-in, the fallback when Google is unavailable. Username is the registered email; the person sets the password after re-verifying. */
function passwordPanel(app: AppContext): HTMLElement {
  const body = h('div', { class: 'ce-stack' }, skeleton(1));
  const panel = card('Kata sandi', body);

  async function render(): Promise<void> {
    mount(body, skeleton(1));
    let status: PasswordStatus; let enabled: boolean;
    try {
      const [caps, current] = await Promise.all([get<AuthCapabilities>('auth/capabilities'), get<PasswordStatus>('auth/password')]);
      enabled = caps.data.password_login;
      status = current.data;
    } catch (error) {
      mount(body, errorState(error instanceof Error ? error.message : 'Data tidak dapat dimuat.', () => { void render(); }));
      return;
    }
    if (!enabled) { mount(body, h('p', { class: 'ce-muted' }, 'Masuk dengan kata sandi tidak diaktifkan di server ini.')); return; }
    const parts: (HTMLElement | null)[] = [
      h('p', { class: 'ce-muted' }, 'Cadangan bila Google bermasalah. Masuk dengan email terdaftar (' + (status.username ?? 'belum ada') + ')' + (status.nama_stay ? ', Nama Stay (' + status.nama_stay + ')' : '') + (status.whatsapp_number ? ', atau nomor WhatsApp (' + status.whatsapp_number + ')' : '') + '.'),
      h('p', null, status.has_password ? badge('Kata sandi sudah diatur', 'success') : badge('Belum diatur', 'warning')),
    ];
    if (!status.username) { mount(body, ...parts); return; }
    if (!isElevated(app)) {
      parts.push(selfStepUpForm(app, 'Untuk ' + (status.has_password ? 'mengganti atau menghapus' : 'mengatur') + ' kata sandi, verifikasi ulang dulu.', () => { void render(); }));
      mount(body, ...parts);
      return;
    }
    const current = status.has_password ? field({ name: 'current_password', label: 'Kata sandi saat ini', type: 'password', required: true, autocomplete: 'current-password', maxlength: 128 }) : null;
    const next = field({ name: 'new_password', label: 'Kata sandi baru', type: 'password', required: true, autocomplete: 'new-password', maxlength: 128, minlength: 8, hint: 'Minimal 8 karakter, berisi huruf dan angka. Jangan sama dengan email atau nomor WhatsApp.' });
    const confirm = field({ name: 'confirm_password', label: 'Ulangi kata sandi baru', type: 'password', required: true, autocomplete: 'new-password', maxlength: 128 });
    const fields = [...(current ? [current] : []), next, confirm];
    const submit = button(status.has_password ? 'Ganti kata sandi' : 'Simpan kata sandi', { variant: 'primary', type: 'submit', full: true });
    const form = h('form', { class: 'ce-form', novalidate: true }, fields.map((item) => item.root), submit);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      for (const item of fields) item.setError(null);
      if (current && !current.value()) { current.setError('Isi kata sandi saat ini, atau hapus kata sandi bila lupa.'); return; }
      if (next.value().length < 8) { next.setError('Kata sandi minimal 8 karakter.'); return; }
      if (!/[A-Za-z]/.test(next.value()) || !/\d/.test(next.value())) { next.setError('Kata sandi harus memuat huruf dan angka.'); return; }
      if (next.value() !== confirm.value()) { confirm.setError('Kata sandi tidak sama.'); return; }
      void withBusy(submit, async () => {
        await put('auth/password', { new_password: next.value(), ...(current ? { current_password: current.value() } : {}) });
        toast('Kata sandi tersimpan.', 'success');
        await render();
      }, (error) => { (error.code === 'CURRENT_PASSWORD_REQUIRED' || error.code === 'INVALID_CREDENTIALS' ? current ?? next : next).setError(error.message); });
    });
    parts.push(form);
    if (status.has_password) {
      parts.push(button('Hapus kata sandi', { variant: 'danger', icon: 'cross', onClick: (_event, target) => {
        void (async () => {
          if (!(await confirmDialog('Hapus kata sandi', 'Masuk dengan kata sandi tidak bisa dipakai sampai Anda mengaturnya lagi. Masuk dengan Google tetap berlaku.', 'Hapus', true))) return;
          await withBusy(target, async () => { await request('DELETE', 'auth/password'); toast('Kata sandi dihapus.', 'success'); await render(); });
        })();
      } }));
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

type SettingsKey = 'push' | 'email' | 'pin' | 'password' | 'sessions' | 'google' | 'devices';
const SETTINGS_MENU: { key: SettingsKey; label: string; icon: IconName }[] = [
  { key: 'push', label: 'Notifikasi Push', icon: 'bell' },
  { key: 'email', label: 'Email Login', icon: 'key' },
  { key: 'pin', label: 'PIN Verifikasi', icon: 'key' },
  { key: 'password', label: 'Kata Sandi', icon: 'shield' },
  { key: 'sessions', label: 'Sesi Aktif dan Riwayat', icon: 'history' },
  { key: 'google', label: 'Akun Google', icon: 'shield' },
  { key: 'devices', label: 'Perangkat', icon: 'phone' },
];

/** Pengaturan menu: one list, each item opens its own content. `onBack` returns to the page that holds the menu. */
export type SettingsExtra = { label: string; icon: IconName; detail: () => HTMLElement };

export function renderAccountSettings(host: HTMLElement, app: AppContext, onBack: () => void, extras: SettingsExtra[] = []): void {
  const sessions = h('div');
  const devices = h('div');
  let entriesLoaded = false;

  /** Grouped behind one "Pengaturan" menu instead of five always-expanded cards: picking an item is what loads
   * and shows its own full content, so the account page starts short and each section only costs what it needs. */
  function settingsDetail(key: SettingsKey): HTMLElement {
    if (key === 'push') return pushNotificationCard();
    if (key === 'email') return emailLoginPanel(app);
    if (key === 'pin') return pinSettingsPanel(app);
    if (key === 'password') return passwordPanel(app);
    if (key === 'google') return googleAccountPanel(app);
    if (!entriesLoaded) { entriesLoaded = true; entryList('sessions', app, sessions); entryList('devices', app, devices); }
    if (key === 'sessions') return card('Sesi aktif dan riwayat', sessions);
    return card('Perangkat', devices, { footer: h('small', null, 'Mencabut perangkat mengakhiri semua sesi pada perangkat tersebut.') });
  }

  function drawSettingsDetail(label: string, detail: () => HTMLElement): void {
    mount(host, h('div', { class: 'ce-stack' },
      h('div', { class: 'ce-row-between' }, button('Kembali', { variant: 'ghost', icon: 'back', onClick: () => drawSettingsMenu() }), h('strong', null, label)),
      detail()));
  }

  function drawSettingsMenu(): void {
    mount(host, h('div', { class: 'ce-stack' },
      h('div', { class: 'ce-row-between' }, button('Kembali', { variant: 'ghost', icon: 'back', onClick: onBack }), h('strong', null, 'Pengaturan')),
      h('div', { class: 'ce-list' }, [...SETTINGS_MENU.map((item) => ({ label: item.label, icon: item.icon, detail: () => settingsDetail(item.key) })), ...extras].map((item) =>
        h('button', { type: 'button', class: 'ce-list-item ce-tappable-row', onClick: () => drawSettingsDetail(item.label, item.detail) },
          h('div', { class: 'ce-row' }, icon(item.icon, { size: 18 }), h('strong', null, item.label)),
          icon('chevron', { size: 18 }))))));
  }

  drawSettingsMenu();
}

/** Account page. `profile` shows the identity card (admin); `settingsTile` shows the Pengaturan entry (admin). A driver
 * places the identity data inside its Data Driver page and the Pengaturan entry below it, so both are switched off there. */
/** The Keluar button. Pages can place it themselves (the driver profile puts it at the very bottom). */
export function logoutButton(app: AppContext): HTMLElement {
  return button('Keluar', { icon: 'logout', full: true, onClick: (_event, target) => {
    void (async () => {
      const ok = await confirmDialog('Keluar', 'Anda akan keluar dari akun ini di perangkat ini.', 'Keluar', true);
      if (!ok) return;
      await withBusy(target, () => app.logout());
    })();
  } });
}

/** A link to the other portal this same login can open (Driver who is also an admin, and the other way round); null when there is none. */
export function portalSwitchTile(app: AppContext): HTMLElement | null {
  const { identity } = app;
  const admin = identity.roles.some((grant) => (ADMIN_ROLES as readonly string[]).includes(grant.role));
  const here = portalKind();
  const target = here === 'driver' && admin ? 'admin' : here === 'admin' && hasRole(identity, 'DRIVER') ? 'driver' : null;
  const href = target ? siblingPortalUrl(target) : null;
  if (!target || !href) return null;
  return h('a', { class: 'ce-list-item ce-tappable-row', href, rel: 'noopener' },
    h('div', null, h('strong', null, target === 'admin' ? 'Buka Portal Admin' : 'Buka Portal Driver'), h('small', null, 'Akun yang sama; masuk dengan Google yang sama di halaman itu')),
    icon('chevron', { size: 18 }));
}

export function renderAccount(host: HTMLElement, app: AppContext, options: { profile?: boolean; settingsTile?: boolean; logout?: boolean } = {}): void {
  const { identity } = app;
  const showProfile = options.profile !== false;
  const showSettings = options.settingsTile !== false;
  const showLogout = options.logout !== false;

  function drawMain(): void {
    mount(
      host,
      h('div', { class: 'ce-stack' },
        showProfile ? card('Profil', keyValues([
          ['Nama', identity.display_name ?? '—'],
          ['Jenis akses', identity.user_type ? badge(identity.user_type, 'brand') : '—'],
          ['Peran', identity.roles.map((grant) => grant.role + ' (' + grant.scope + ')').join(', ') || '—'],
          ['Status akun', identity.status ? badge(identity.status === 'ACTIVE' ? 'Aktif' : identity.status === 'INACTIVE' ? 'Nonaktif' : identity.status, identity.status === 'ACTIVE' ? 'success' : identity.status === 'INACTIVE' ? 'danger' : 'neutral') : '—']
        ])) : null,
        stepUpPanel(app),
        showSettings ? h('button', { type: 'button', class: 'ce-list-item ce-tappable-row', onClick: () => renderAccountSettings(host, app, () => drawMain()) },
          h('div', null, h('strong', null, 'Pengaturan'), h('small', null, 'Notifikasi, login, sesi, dan perangkat')),
          icon('chevron', { size: 18 })) : null,
        portalSwitchTile(app),
        showLogout ? logoutButton(app) : null,
      ),
    );
  }

  drawMain();
}
