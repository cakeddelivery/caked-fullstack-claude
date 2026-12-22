import { ADMIN_ROLES, hasRole, isElevated, mayChangeAccount, type AppContext } from '../session.js';
import { get, post, put, request, type PageInfo } from '../ui/api.js';
import { backHead, badge, button, card, confirmDialog, emptyState, errorState, field, keyValues, openDialog, skeleton, toast, withBusy } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { dateTime, untilClock } from '../ui/format.js';
import { icon, type IconName } from '../ui/icons.js';
import { siblingPortalUrl, portalKind } from '../ui/portal.js';
import { installTile } from '../ui/install-app.js';
import { enablePush, pushPermission } from '../ui/push.js';
import { pageParam, pager } from '../ui/pager.js';
import type { StepUpReason } from '../ui/step-up-gate.js';

type Entry = { id: string; name?: string; platform?: string; current: boolean; issued_at: string; expires_at?: string; revoked_at: string | null; last_seen_at: string | null };

function entryStatus(entry: Entry): HTMLElement {
  if (entry.revoked_at) return badge('Dicabut', 'danger', 'cross');
  if (entry.expires_at && new Date(entry.expires_at).getTime() <= Date.now()) return badge('Kedaluwarsa', 'neutral', 'history');
  return badge(entry.current ? 'Aktif · Perangkat Ini' : 'Aktif', 'success', 'check');
}

function entryList(kind: 'sessions' | 'devices', app: AppContext, host: HTMLElement): void {
  const list = h('div', { class: 'ce-list' });
  const more = pager('account:1', () => { void load(true); });

  async function load(append: boolean): Promise<void> {
    if (!append) mount(list, skeleton(2));
    try {
      const suffix = pageParam(more.page());
      const { data, page } = await get<Entry[]>('auth/' + kind + '?limit=10' + suffix);
      mount(list);
      if (!data.length) list.append(emptyState('shield', 'Belum Ada Data', 'Tidak Ada Entri Untuk Ditampilkan.'));
      for (const entry of data) {
        const revoke = button(kind === 'devices' ? 'Cabut Perangkat' : 'Cabut Sesi', {
          variant: 'danger',
          onClick: (_event, target) => {
            void (async () => {
              const ok = await confirmDialog('Cabut Akses', (kind === 'devices' ? 'Cabut Perangkat Ini Dan Akhiri Seluruh Sesinya?' : 'Cabut Sesi Ini?') + (entry.current ? ' Anda Akan Keluar Dari Halaman Ini.' : ''), 'Cabut', true);
              if (!ok) return;
              await withBusy(target, async () => {
                await post('auth/' + kind + '/' + encodeURIComponent(entry.id) + '/revoke', {});
                if (entry.current) { await app.logout(); return; }
                toast('Akses Berhasil Dicabut.', 'success');
                await load(false);
              });
            })();
          },
        });
        const expired = Boolean(entry.expires_at && new Date(entry.expires_at).getTime() <= Date.now());
        list.append(
          h('article', { class: 'ce-list-item' },
            h('div', null,
              h('strong', null, kind === 'devices' ? entry.name ?? 'Perangkat' : entry.current ? 'Sesi Halaman Ini' : 'Sesi Akun'),
              entryStatus(entry),
              h('small', null, (entry.platform ? 'Platform ' + entry.platform + ' · ' : '') + 'Dibuat ' + dateTime(entry.issued_at) + ' · Terakhir Aktif ' + dateTime(entry.last_seen_at))),
            !entry.revoked_at && !expired ? revoke : null),
        );
      }
      const info: PageInfo | null = page;
      more.set({ has_more: Boolean(info?.has_more), total: info?.total, limit: info?.limit ?? 20 });
    } catch (error) {
      mount(list, errorState(error instanceof Error ? error.message : 'Data Tidak Dapat Dimuat.', () => { void load(false); }));
    }
  }
  host.append(list, more.root);
  void load(false);
}

type AuthCapabilities = { google_login: boolean; email_login: boolean; staff_otp_login: boolean; password_login: boolean };

/** What the server answers when a PIN or another check is accepted. */
type StepUpResult = { verification_level: string; elevated_until: string; account_change_until: string };

/** Taken over from the answer itself, so a weak signal right after a correct PIN cannot make it look refused. */
function markVerified(app: AppContext, result: StepUpResult): void {
  app.identity = { ...app.identity, ...result };
  toast('Verifikasi Berhasil. Berlaku Sampai ' + untilClock(result.elevated_until) + '.', 'success');
}

/** Google-only mode: the extra verification is a fresh Google login instead of an emailed code. The page reloads on the way back, see `resumeStepUp`. */
function googleStepUpButton(forgotPin: boolean): HTMLElement {
  return button('Konfirmasi Dengan Google', {
    variant: 'primary', icon: 'key', full: true,
    onClick: (_event, target) => {
      void withBusy(target, async () => {
        const returnTo = window.location.hash || '#/profil';
        const { data } = await get<{ url: string }>('auth/google/step-up/start?return_to=' + encodeURIComponent(returnTo) + (forgotPin ? '&forgot_pin=1' : ''));
        window.location.href = data.url;
      });
    },
  });
}

type PasswordStatus = { has_password: boolean; username: string | null; nama_stay?: string | null; whatsapp_number?: string | null };

/** Re-entering the account password also elevates the session, so sensitive actions stay reachable while Google is down. */
function passwordStepUpForm(app: AppContext, onVerified: () => void): HTMLElement {
  const password = field({ name: 'step_up_password', label: 'Kata Sandi', type: 'password', required: true, autocomplete: 'current-password', maxlength: 128 });
  const submit = button('Konfirmasi Dengan Kata Sandi', { variant: 'primary', type: 'submit', full: true });
  const form = h('form', { class: 'ce-form', novalidate: true }, password.root, submit);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    password.setError(null);
    if (!password.value()) { password.setError('Isi Kata Sandi.'); return; }
    void withBusy(submit, async () => {
      const { data } = await post<StepUpResult>('auth/password/step-up', { password: password.value() });
      password.input.value = '';
      markVerified(app, data);
      onVerified();
    }, (error) => { password.input.value = ''; password.setError(error.message); });
  });
  return form;
}

/** Shows the OTP controls, or the Google button when the server only allows Google sign-in for staff; a password re-check is offered too once one is set. */
function stepUpControls(app: AppContext, otpUi: HTMLElement, options: { forgotPin: boolean; onVerified: () => void }): HTMLElement {
  const slot = h('div', { class: 'ce-stack' }, skeleton(1));
  void get<AuthCapabilities>('auth/capabilities').then(async ({ data }) => {
    const parts: HTMLElement[] = [data.google_login && !data.staff_otp_login ? googleStepUpButton(options.forgotPin) : otpUi];
    if (data.password_login) {
      try {
        const { data: status } = await get<PasswordStatus>('auth/password');
        if (status.has_password) parts.push(h('p', { class: 'ce-muted' }, 'Atau, Bila Google Bermasalah:'), passwordStepUpForm(app, options.onVerified));
      } catch { /* the password option simply stays hidden */ }
    }
    mount(slot, parts);
  }).catch(() => mount(slot, otpUi));
  return slot;
}

/** Extra verification before sensitive approvals, by 6-digit PIN. Gone from Profil Saya once the session is verified (Owner, 2 Nov 2026). */
function stepUpPanel(app: AppContext): HTMLElement | null {
  const isOwner = app.identity.roles.some((grant) => grant.role === 'OWNER' && grant.scope.toUpperCase() === 'GLOBAL');
  const isStaff = app.identity.roles.some((grant) => ['OWNER', 'OPS_ADMIN', 'HRD', 'FINANCE_ADMIN'].includes(grant.role));
  if (!isStaff || isElevated(app.identity)) return null;
  const panel = card(isOwner ? 'Verifikasi Tambahan Owner' : 'Verifikasi Tambahan', [
    selfStepUpForm(app, { hint: 'PIN 6 Digit Untuk Aksi Sensitif. Berlaku 12 Jam Sejak Dimasukkan.', onVerified: () => { panel.remove(); } }),
  ]);
  return panel;
}

const STEP_UP_HINT: Record<StepUpReason, string> = {
  action: 'Masukkan PIN Sekali, Aksi Tadi Langsung Dilanjutkan. Berlaku 12 Jam.',
  account: 'Mengubah Email, Kata Sandi, PIN, Atau Akun Google Butuh PIN Yang Baru Dimasukkan (Paling Lama 10 Menit).',
};

/**
 * The PIN question of every portal (Cak Ed, 22 Des 2026). It opens on top of whatever is on screen, at the moment an action needs it, and
 * answers true once the PIN is right, so that action carries on by itself; closing it answers false and nothing is sent.
 */
export function askStepUp(app: AppContext, reason: StepUpReason): Promise<boolean> {
  return new Promise((resolve) => {
    const popup = openDialog({
      title: 'Verifikasi Tambahan', variant: 'modal', guard: false, onClose: () => resolve(false),
      body: selfStepUpForm(app, { hint: STEP_UP_HINT[reason], focus: true, onVerified: () => { resolve(true); popup.close(); } }),
    });
    popup.root.classList.add('ce-step-up-popup');
  });
}

/** Back from confirming with Google, which reloaded the page: say that it worked, and let someone without a usable PIN make one right away. */
export function resumeStepUp(app: AppContext, forgotPin: boolean): void {
  if (app.identity.has_pin && !forgotPin) { toast('Verifikasi Berhasil, Berlaku Sampai ' + untilClock(app.identity.elevated_until) + '. Ulangi Aksi Tadi.', 'success'); return; }
  const popup = openDialog({ title: forgotPin ? 'Buat PIN Baru' : 'Buat PIN Verifikasi', variant: 'modal', guard: false, body: newPinForm(app, { forgotPin, checked: true, onDone: () => popup.close() }) });
  popup.root.classList.add('ce-step-up-popup');
}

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

const PIN = /^\d{6}$/;

/** Makes or changes the 6-digit PIN. 'change' asks for the current one; the other two rely on a check from the last minutes, and 'forgot' first drops the PIN nobody remembers. */
function pinForm(app: AppContext, options: { mode: 'first' | 'forgot' | 'change'; onDone: () => void; onExpired?: () => void }): HTMLElement {
  const current = options.mode === 'change' ? pinField('current_pin', 'PIN Saat Ini', 'current-password') : null;
  const next = pinField('new_pin', options.mode === 'first' ? 'Buat PIN 6 Digit' : 'PIN Baru', 'new-password');
  const confirm = pinField('confirm_pin', 'Ulangi PIN', 'new-password');
  const submit = button(current ? 'Ganti PIN' : 'Simpan PIN', { variant: 'primary', type: 'submit', full: true });
  const form = h('form', { class: 'ce-form', novalidate: true }, current?.root ?? null, next.root, confirm.root, submit);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    for (const item of [current, next, confirm]) item?.setError(null);
    if (current && !PIN.test(current.value())) { current.setError('PIN Terdiri Dari 6 Digit Angka.'); return; }
    if (!PIN.test(next.value())) { next.setError('PIN Terdiri Dari 6 Digit Angka.'); return; }
    if (next.value() !== confirm.value()) { confirm.setError('PIN Tidak Sama.'); return; }
    void withBusy(submit, async () => {
      if (options.mode === 'forgot') {
        await request('DELETE', 'auth/step-up-pin', { stepUp: 'never' });
        app.identity = { ...app.identity, has_pin: false };
      }
      await put('auth/step-up-pin', { new_pin: next.value(), ...(current ? { current_pin: current.value() } : {}) }, { stepUp: 'never' });
      app.identity = { ...app.identity, has_pin: true };
      toast('PIN Tersimpan.', 'success');
      options.onDone();
    }, (error) => {
      if (error.code === 'ELEVATION_REQUIRED' && options.onExpired) { toast('Waktu Membuat PIN Habis. Verifikasi Sekali Lagi.', 'error'); options.onExpired(); return; }
      (current && error.code === 'PIN_INVALID' ? current : next).setError(error.message);
    });
  });
  return form;
}

/** For someone without a usable PIN: the first one, or a new one after "Lupa PIN?". They prove themselves the old way first, unless they did so in the last minutes. */
function newPinForm(app: AppContext, options: { forgotPin: boolean; checked?: boolean; onDone: () => void }): HTMLElement {
  const slot = h('div', { class: 'ce-stack' });
  const note = (text: string) => h('p', { class: 'ce-muted ce-keep' }, text);
  const create = (): void => mount(slot, note('PIN Ini Yang Dipakai Untuk Verifikasi Berikutnya, Tidak Perlu Google Lagi.'), pinForm(app, { mode: options.forgotPin ? 'forgot' : 'first', onDone: options.onDone, onExpired: check }));
  const check = (): void => mount(slot, note(options.forgotPin ? 'Verifikasi Dulu Dengan Cara Lama, Lalu Buat PIN Baru.' : 'Belum Ada PIN. Verifikasi Sekali Dengan Cara Lama, Lalu Buat PIN 6 Digit.'), legacyStepUpForm(app, { forgotPin: options.forgotPin, onVerified: create }));
  if (options.checked || mayChangeAccount(app.identity)) create(); else check();
  return slot;
}

/** Verifikasi tambahan with the 6-digit PIN. `onVerified` runs once the server accepted it, also when the person had to make a PIN first. */
function selfStepUpForm(app: AppContext, options: { hint: string; focus?: boolean; onVerified: () => void }): HTMLElement {
  const slot = h('div', { class: 'ce-stack' });
  function showPin(): void {
    const pin = pinField('step_up_pin', 'PIN Verifikasi', 'current-password');
    const submit = button('Verifikasi', { variant: 'primary', type: 'submit', full: true });
    const form = h('form', { class: 'ce-form', novalidate: true }, pin.root, submit);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      pin.setError(null);
      if (!PIN.test(pin.value())) { pin.setError('PIN Terdiri Dari 6 Digit Angka.'); return; }
      void withBusy(submit, async () => {
        const { data } = await post<StepUpResult>('auth/step-up-pin/verify', { pin: pin.value() });
        markVerified(app, data);
        options.onVerified();
      }, (error) => { pin.input.value = ''; pin.setError(error.message); pin.input.focus(); });
    });
    mount(slot, h('p', { class: 'ce-muted' }, options.hint), form, button('Lupa PIN?', { variant: 'ghost', onClick: () => {
      mount(slot, newPinForm(app, { forgotPin: true, onDone: options.onVerified }), button('Kembali Ke PIN', { variant: 'ghost', onClick: showPin }));
    } }));
    // `autofocus` is for a dialog about to open (showModal looks for it), focus() for one already on screen.
    if (options.focus) { pin.input.setAttribute('autofocus', ''); pin.input.focus(); }
  }
  /** Without a PIN in the profile: ask, because it may have been made on another device since this page was opened. */
  function load(): void {
    mount(slot, skeleton(1));
    void get<{ has_pin: boolean }>('auth/step-up-pin').then(({ data }) => {
      app.identity = { ...app.identity, has_pin: data.has_pin };
      if (data.has_pin) showPin(); else mount(slot, newPinForm(app, { forgotPin: false, onDone: options.onVerified }));
    }).catch((error: Error) => mount(slot, errorState(error.message, load)));
  }
  if (app.identity.has_pin) showPin(); else load();
  return slot;
}

/** Pengaturan, "PIN Verifikasi": change the PIN (needs the current one), replace a forgotten one, or create it when there is none yet. */
function pinSettingsPanel(app: AppContext): HTMLElement {
  const body = h('div', { class: 'ce-stack' });
  const panel = card('PIN Verifikasi', body);
  function render(): void {
    mount(body, skeleton(1));
    void get<{ has_pin: boolean }>('auth/step-up-pin').then(({ data }) => {
      if (!data.has_pin) { mount(body, h('p', null, badge('Belum Diatur', 'warning')), newPinForm(app, { forgotPin: false, onDone: render })); return; }
      mount(body, h('p', null, badge('PIN Sudah Diatur', 'success')),
        h('p', { class: 'ce-muted ce-desc-hide' }, 'PIN 6 Digit Diminta Saat Aksi Sensitif, Cukup Sekali Untuk 12 Jam.'),
        pinForm(app, { mode: 'change', onDone: render }),
        button('Lupa PIN?', { variant: 'ghost', onClick: () => { mount(body, newPinForm(app, { forgotPin: true, onDone: render }), button('Kembali', { variant: 'ghost', onClick: render })); } }));
    }).catch((error: Error) => mount(body, errorState(error.message, render)));
  }
  render();
  return panel;
}

/** Old check (Google re-login, emailed code or password). Since 2 Nov 2026 only the bootstrap for the first PIN and the "Lupa PIN" fallback. */
function legacyStepUpForm(app: AppContext, options: { forgotPin: boolean; onVerified: () => void }): HTMLElement {
  let challengeId = '';
  const code = field({ name: 'code', label: 'Kode OTP Verifikasi Tambahan', required: true, inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 6, minlength: 6 });
  const form = h('form', { class: 'ce-form', hidden: true, novalidate: true }, code.root);
  const verify = button('Verifikasi Kode', { variant: 'primary', type: 'submit' });
  form.append(verify);
  const request = button('Kirim OTP Verifikasi Tambahan', {
    icon: 'key',
    onClick: (_event, target) => {
      void withBusy(target, async () => {
        const { data } = await post<{ challenge_id: string }>('auth/self-step-up/request', {});
        challengeId = data.challenge_id;
        form.hidden = false;
        code.input.focus();
        toast('OTP Verifikasi Tambahan Dikirim Ke Email Anda.', 'success');
      });
    },
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    code.setError(null);
    if (!/^\d{6}$/.test(code.value())) { code.setError('Kode OTP Terdiri Dari 6 Digit Angka.'); return; }
    void withBusy(verify, async () => {
      const { data } = await post<StepUpResult>('auth/self-step-up/verify', { challenge_id: challengeId, code: code.value() });
      code.input.value = '';
      markVerified(app, data);
      options.onVerified();
    }, (error) => code.setError(error.message));
  });
  return stepUpControls(app, h('div', { class: 'ce-stack' }, request, form), options);
}

/** Email login (mandatory for Admin/Driver): add or change the account's login email. Saving asks for the PIN (see `askStepUp`). */
function emailLoginPanel(app: AppContext): HTMLElement {
  const body = h('div', { class: 'ce-stack' }, skeleton(1));
  const panel = card('Email Login', body);

  function render(): void {
    mount(body);
    const current = app.identity.email;
    body.append(h('p', { class: 'ce-muted ce-keep' }, current ? 'Email Login Saat Ini: ' + current + '.' : 'Belum Ada Email Login. Wajib Diisi Supaya Bisa Masuk Lewat Kode Email.'));
    const emailField = field({ name: 'email', label: 'Email Login', type: 'email', required: true, autocomplete: 'email', maxlength: 200, value: current ?? '' });
    const form = h('form', { class: 'ce-form', novalidate: true }, emailField.root, button(current ? 'Simpan Perubahan' : 'Simpan Email', { variant: 'primary', type: 'submit' }));
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      emailField.setError(null);
      const value = emailField.value().trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) { emailField.setError('Isi Alamat Email Yang Valid.'); return; }
      void withBusy(form.querySelector('button')!, async () => {
        await put('auth/email', { email: value });
        toast('Email Login Tersimpan.', 'success');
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
 * primary: this only links/unlinks Google to the already-authenticated account. Both ask for the PIN when pressed.
 */
function googleAccountPanel(): HTMLElement {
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
      mount(body, errorState(error instanceof Error ? error.message : 'Data Tidak Dapat Dimuat.', () => { void render(); }));
      return;
    }
    const parts: (HTMLElement | null)[] = [h('p', { class: 'ce-muted ce-keep' }, status.linked ? 'Terhubung Sebagai ' + status.email + '.' : 'Belum Terhubung.')];
    if (status.linked) {
      parts.push(button('Putuskan Tautan Akun Google', {
        variant: 'danger', icon: 'cross',
        onClick: (_event, target) => {
          void (async () => {
            const ok = await confirmDialog('Putuskan Tautan Google', 'Tautan Akan Dibuat Lagi Otomatis Saat Anda Masuk Dengan Google Memakai Email Terdaftar. Putuskan Hanya Bila Ingin Mengganti Akun Google.', 'Putuskan', true);
            if (!ok) return;
            await withBusy(target, async () => { await request('DELETE', 'auth/google'); toast('Tautan Google Diputuskan.', 'success'); await render(); });
          })();
        },
      }));
    } else if (googleEnabled) {
      parts.push(button('Hubungkan Akun Google', {
        variant: 'primary', full: true,
        onClick: (_event, target) => {
          void withBusy(target, async () => {
            const { data } = await get<{ url: string }>('auth/google/link/start');
            window.location.href = data.url;
          });
        },
      }));
    } else {
      parts.push(h('p', { class: 'ce-muted ce-keep' }, 'Login Google Belum Diaktifkan Di Server Ini.'));
    }
    mount(body, ...parts);
  }

  void render();
  return panel;
}

/** Password sign-in, the fallback when Google is unavailable. Username is the registered email; saving or removing the password asks for the PIN. */
function passwordPanel(): HTMLElement {
  const body = h('div', { class: 'ce-stack' }, skeleton(1));
  const panel = card('Kata Sandi', body);

  async function render(): Promise<void> {
    mount(body, skeleton(1));
    let status: PasswordStatus; let enabled: boolean;
    try {
      const [caps, current] = await Promise.all([get<AuthCapabilities>('auth/capabilities'), get<PasswordStatus>('auth/password')]);
      enabled = caps.data.password_login;
      status = current.data;
    } catch (error) {
      mount(body, errorState(error instanceof Error ? error.message : 'Data Tidak Dapat Dimuat.', () => { void render(); }));
      return;
    }
    if (!enabled) { mount(body, h('p', { class: 'ce-muted ce-keep' }, 'Masuk Dengan Kata Sandi Tidak Diaktifkan Di Server Ini.')); return; }
    const parts: (HTMLElement | null)[] = [
      h('p', { class: 'ce-muted ce-desc-hide' }, 'Cadangan Bila Google Bermasalah. Masuk Dengan Email Terdaftar (' + (status.username ?? 'Belum Ada') + ')' + (status.nama_stay ? ', Nama Stay (' + status.nama_stay + ')' : '') + (status.whatsapp_number ? ', Atau Nomor WhatsApp (' + status.whatsapp_number + ')' : '') + '.'),
      h('p', null, status.has_password ? badge('Kata Sandi Sudah Diatur', 'success') : badge('Belum Diatur', 'warning')),
    ];
    if (!status.username) { mount(body, ...parts); return; }
    const current = status.has_password ? field({ name: 'current_password', label: 'Kata Sandi Saat Ini', type: 'password', required: true, autocomplete: 'current-password', maxlength: 128 }) : null;
    const next = field({ name: 'new_password', label: 'Kata Sandi Baru', type: 'password', required: true, autocomplete: 'new-password', maxlength: 128, minlength: 8, hint: 'Minimal 8 Karakter, Huruf Dan Angka. Jangan Pakai Email Atau Nomor WhatsApp.', hintKeep: true });
    const confirm = field({ name: 'confirm_password', label: 'Ulangi Kata Sandi Baru', type: 'password', required: true, autocomplete: 'new-password', maxlength: 128 });
    const fields = [...(current ? [current] : []), next, confirm];
    const submit = button(status.has_password ? 'Ganti Kata Sandi' : 'Simpan Kata Sandi', { variant: 'primary', type: 'submit', full: true });
    const form = h('form', { class: 'ce-form', novalidate: true }, fields.map((item) => item.root), submit);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      for (const item of fields) item.setError(null);
      if (current && !current.value()) { current.setError('Isi Kata Sandi Saat Ini, Atau Hapus Kata Sandi Bila Lupa.'); return; }
      if (next.value().length < 8) { next.setError('Kata Sandi Minimal 8 Karakter.'); return; }
      if (!/[A-Za-z]/.test(next.value()) || !/\d/.test(next.value())) { next.setError('Kata Sandi Harus Memuat Huruf Dan Angka.'); return; }
      if (next.value() !== confirm.value()) { confirm.setError('Kata Sandi Tidak Sama.'); return; }
      void withBusy(submit, async () => {
        await put('auth/password', { new_password: next.value(), ...(current ? { current_password: current.value() } : {}) });
        toast('Kata Sandi Tersimpan.', 'success');
        await render();
      }, (error) => { (error.code === 'CURRENT_PASSWORD_REQUIRED' || error.code === 'INVALID_CREDENTIALS' ? current ?? next : next).setError(error.message); });
    });
    parts.push(form);
    if (status.has_password) {
      parts.push(button('Hapus Kata Sandi', { variant: 'danger', icon: 'cross', onClick: (_event, target) => {
        void (async () => {
          if (!(await confirmDialog('Hapus Kata Sandi', 'Masuk Dengan Kata Sandi Tidak Bisa Dipakai Sampai Anda Mengaturnya Lagi. Masuk Dengan Google Tetap Berlaku.', 'Hapus', true))) return;
          await withBusy(target, async () => { await request('DELETE', 'auth/password'); toast('Kata Sandi Dihapus.', 'success'); await render(); });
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
  const enableBtn = button('Aktifkan Notifikasi Di Perangkat Ini', { variant: 'primary', icon: 'bell', full: true, onClick: (_event, target) => {
    void withBusy(target, async () => {
      const ok = await enablePush('/sw.js', 'push/subscribe');
      draw();
      toast(ok ? 'Notifikasi Push Diaktifkan Di Perangkat Ini.' : 'Notifikasi Tidak Dapat Diaktifkan. Periksa Izin Notifikasi Peramban Anda.', ok ? 'success' : 'error');
    });
  } });
  function draw(): void {
    const permission = pushPermission();
    if (permission === 'unsupported') status.textContent = 'Peramban Ini Tidak Mendukung Notifikasi Push.';
    else if (permission === 'granted') status.textContent = 'Notifikasi Push Aktif Di Perangkat Ini.';
    else if (permission === 'denied') status.textContent = 'Notifikasi Diblokir Di Pengaturan Peramban. Aktifkan Lewat Pengaturan Situs Untuk Menerima Notifikasi.';
    else status.textContent = 'Belum Aktif. Tanpa Ini, Notifikasi (Order, Top-up, Klaim, Dll.) Tetap Dikirim Lewat WhatsApp.';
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
  { key: 'sessions', label: 'Sesi Aktif Dan Riwayat', icon: 'history' },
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
    if (key === 'password') return passwordPanel();
    if (key === 'google') return googleAccountPanel();
    if (!entriesLoaded) { entriesLoaded = true; entryList('sessions', app, sessions); entryList('devices', app, devices); }
    if (key === 'sessions') return card('Sesi Aktif Dan Riwayat', sessions);
    return card('Perangkat', devices, { footer: h('small', null, 'Mencabut Perangkat Mengakhiri Semua Sesi Pada Perangkat Tersebut.') });
  }

  function drawSettingsDetail(label: string, detail: () => HTMLElement): void {
    mount(host, h('div', { class: 'ce-stack' },
      backHead(label, () => drawSettingsMenu()),
      detail()));
  }

  function drawSettingsMenu(): void {
    mount(host, h('div', { class: 'ce-stack' },
      backHead('Pengaturan', onBack),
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
      const ok = await confirmDialog('Keluar', 'Anda Akan Keluar Dari Akun Ini Di Perangkat Ini.', 'Keluar', true);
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
    h('div', null, h('strong', null, target === 'admin' ? 'Buka Portal Admin' : 'Buka Portal Driver'), h('small', null, 'Akun Yang Sama; Masuk Dengan Google Yang Sama Di Halaman Itu')),
    icon('chevron', { size: 18 }));
}

export function renderAccount(host: HTMLElement, app: AppContext, options: { profile?: boolean; settingsTile?: boolean; logout?: boolean; heading?: HTMLElement } = {}): void {
  const { identity } = app;
  const showProfile = options.profile !== false;
  const showSettings = options.settingsTile !== false;
  const showLogout = options.logout !== false;

  function drawMain(): void {
    mount(
      host,
      h('div', { class: 'ce-stack' },
        options.heading ?? null,
        showProfile ? card('Profil', keyValues([
          ['Nama', identity.display_name ?? '—'],
          ['Jenis Akses', identity.user_type ? badge(identity.user_type, 'brand') : '—'],
          ['Peran', identity.roles.map((grant) => grant.role + ' (' + grant.scope + ')').join(', ') || '—'],
          ['Status Akun', identity.status ? badge(identity.status === 'ACTIVE' ? 'Aktif' : identity.status === 'INACTIVE' ? 'Nonaktif' : identity.status, identity.status === 'ACTIVE' ? 'success' : identity.status === 'INACTIVE' ? 'danger' : 'neutral') : '—']
        ])) : null,
        stepUpPanel(app),
        showSettings ? h('button', { type: 'button', class: 'ce-list-item ce-tappable-row', onClick: () => renderAccountSettings(host, app, () => drawMain()) },
          h('div', null, h('strong', null, 'Pengaturan'), h('small', null, 'Notifikasi, Login, Sesi, Dan Perangkat')),
          icon('chevron', { size: 18 })) : null,
        installTile(),
        portalSwitchTile(app),
        showLogout ? logoutButton(app) : null,
      ),
    );
  }

  drawMain();
}
