import { credentials, get, post, type ApiError } from '../ui/api.js';
import { button, field, showIssues, withBusy } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { brandLogo } from '../ui/brand-logo.js';
import { icon } from '../ui/icons.js';
import { installLoginButton } from '../ui/install-app.js';
import { pendingWaLogin, waLoginStep, type WaCapabilities, type WaChallenge } from '../ui/wa-login.js';
import { portalKind, portalName, registrationKinds } from '../ui/portal.js';

type AuthResult = { guest: boolean; session: { access_token: string; expires_at: string } };
type OtpChallenge = { challenge_id: string; expires_at: string };

const RESEND_SECONDS = 60;

function deviceName(): string {
  const platform = typeof navigator.platform === 'string' && navigator.platform ? navigator.platform : 'web';
  return ('Browser ' + platform).slice(0, 100);
}

export function brandHeader(title: string, subtitle: string): HTMLElement {
  return h(
    'header', { class: 'ce-auth-head' },
    brandLogo('ce-auth-logo'),
    h('h1', null, title),
    h('p', null, subtitle),
  );
}

type RegisterKind = 'driver' | 'merchant';
type Capabilities = { google_login: boolean; email_login: boolean; staff_otp_login: boolean; password_login: boolean } & WaCapabilities;

type Detected = 'none' | 'username' | 'email' | 'whatsapp';

/** One box for everything (Owner, 10 Nov 2026): an email or a phone number gets a one-time code, anything else is a username with a password. */
export function detectIdentifier(raw: string): Detected {
  const value = raw.trim();
  if (value.length < 3) return 'none';
  if (/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value)) return 'email';
  if (/^(\+62|62|0)\d{8,14}$/.test(value.replace(/[\s-]/g, ''))) return 'whatsapp';
  return value.includes('@') ? 'none' : 'username';
}

const DETECTED_LABEL: Record<Exclude<Detected, 'none'>, string> = { username: 'Username Terdeteksi', email: 'Email Terdeteksi', whatsapp: 'No. WhatsApp Terdeteksi' };

export function renderLogin(root: HTMLElement, options: { notice?: string; onLoggedIn: () => Promise<void>; onRegister: (kind: RegisterKind) => void }): void {
  // Registration lives on the customer host; from a portal host (or the customer host itself) it is a normal page link.
  const goRegister = (kind: RegisterKind) => {
    const here = portalKind();
    if (here === 'generic') { options.onRegister(kind); return; }
    // The short canonical link (driver.caked.id/daftar) only makes sense when this host already IS that kind's
    // own portal; app. still uses the long form since it offers both kinds (Owner, 13 Okt 2026).
    window.location.href = here === kind ? '/daftar' : '/daftar/' + kind;
  };
  const notice = h('div', { class: 'ce-inline-notice', role: 'status', hidden: !options.notice }, options.notice ?? '');
  const showNotice = (message: string | null) => { notice.hidden = !message; notice.textContent = message ?? ''; };
  const head = brandHeader(portalName().toUpperCase(), 'Masuk Dengan Username, Email, Atau No. WhatsApp.');
  const subtitle = head.querySelector('p')!;

  let caps: Partial<Capabilities> = {};
  let sent = false;
  let challengeId = '';
  let resendTimer = 0;

  const identifier = field({ name: 'identifier', label: 'Username / Email / No. WhatsApp', required: true, autocomplete: 'username', maxlength: 200, placeholder: 'Username, Email, Atau No. WhatsApp' });
  const password = field({ name: 'password', label: 'Kata Sandi', type: 'password', required: true, autocomplete: 'current-password', maxlength: 128 });
  const otp = field({ name: 'otp', label: 'Kode OTP', required: true, autocomplete: 'one-time-code', inputmode: 'numeric', maxlength: 6, minlength: 6, pattern: '[0-9]{6}', placeholder: '6 Digit Kode' });
  const submit = button('Lanjut', { variant: 'primary', type: 'submit', full: true, large: true });
  const resend = button('Kirim Ulang Kode', { variant: 'ghost', full: true });

  // Tiny tab sitting on the top edge of the box (Owner, 10 Nov 2026), so the label stays on one line; becomes "Ubah" once a code was sent.
  const badge = h('span', { class: 'ce-login-badge', hidden: true });
  const change = h('button', { type: 'button', class: 'ce-login-badge ce-login-change', hidden: true }, 'Ubah');
  const inputBox = h('div', { class: 'ce-login-box' });
  identifier.input.replaceWith(inputBox);
  inputBox.append(identifier.input, badge, change);

  const unavailable = h('p', { class: 'ce-login-unavailable', role: 'status', hidden: true });
  const otpHint = h('small', { class: 'ce-hint' });
  otp.root.insertBefore(otpHint, otp.root.querySelector('.ce-field-error'));

  const brandIcon = (src: string) => h('img', { src, alt: '', width: '20', height: '20', class: 'ce-login-brand-icon', 'aria-hidden': 'true' });
  // Google never creates an account: it signs in only an email already registered to this portal's users.
  const googleButton = h('a', { class: 'ce-btn ce-btn-secondary ce-btn-full ce-btn-lg ce-login-alt', href: '/api/v1/auth/google/login/start' }, brandIcon('/brand/google-g.svg'), h('span', null, 'Login Dengan Google'));
  const divider = h('div', { class: 'ce-login-divider' }, h('span', null, 'Atau'));
  const googleBlock = h('div', { class: 'ce-stack ce-login-other', hidden: true }, divider, googleButton);
  const googleNoteText = h('span', null, 'Email Google Harus Terdaftar. Jangan Bagikan OTP.');
  const googleNote = h('p', { class: 'ce-auth-note ce-login-note' }, icon('shield', { size: 14 }), googleNoteText);

  const kindOf = (): Detected => detectIdentifier(identifier.input.value);
  /** With the reversed sign-in on, no code is sent: whatever was typed goes with a password (the server knows all three). */
  const noCodes = () => caps.whatsapp_login?.on ?? false;
  const usesCode = (kind: Detected) => !noCodes() && (kind === 'email' || (kind === 'whatsapp' && caps.whatsapp_otp !== false));
  function blockedMessage(kind: Detected): string | null {
    if (usesCode(kind) && kind === 'email' && !(caps.email_login && caps.staff_otp_login)) return 'Login Dengan Email Belum Aktif. Gunakan Username Atau Google.';
    if (kind !== 'none' && !usesCode(kind) && caps.password_login === false) return 'Login Dengan Kata Sandi Belum Aktif. Gunakan Google.';
    return null;
  }

  function apply(): void {
    const kind = sent ? (identifier.input.dataset.kind as Detected) : kindOf();
    const blocked = sent ? null : blockedMessage(kind);
    badge.hidden = sent || kind === 'none';
    if (kind !== 'none') badge.textContent = DETECTED_LABEL[kind];
    change.hidden = !sent;
    (identifier.input as HTMLInputElement).readOnly = sent;
    password.root.hidden = sent || kind === 'none' || usesCode(kind) || Boolean(blocked);
    otp.root.hidden = !sent;
    resend.hidden = !sent;
    unavailable.hidden = !blocked;
    unavailable.textContent = blocked ?? '';
    submit.disabled = !sent && (kind === 'none' || Boolean(blocked));
    const text = sent ? 'MASUK KE APLIKASI' : kind === 'none' ? 'Lanjut' : usesCode(kind) ? 'Kirim Kode OTP' : 'Login';
    if (submit.lastChild) submit.lastChild.textContent = text;
  }

  function startCooldown(): void {
    window.clearInterval(resendTimer);
    let left = RESEND_SECONDS;
    resend.disabled = true;
    const tick = () => {
      if (resend.lastChild) resend.lastChild.textContent = left > 0 ? 'Kirim Ulang Dalam ' + left + ' Dtk' : 'Kirim Ulang Kode';
      if (left <= 0) { window.clearInterval(resendTimer); resend.disabled = false; }
      left -= 1;
    };
    tick();
    resendTimer = window.setInterval(tick, 1000);
  }

  async function requestCode(kind: 'email' | 'whatsapp', button: HTMLButtonElement): Promise<void> {
    identifier.setError(null);
    await withBusy(button, async () => {
      const body = kind === 'email' ? { email: identifier.value() } : { whatsapp_number: identifier.value(), purpose: 'LOGIN' };
      const { data } = await post<OtpChallenge>(kind === 'email' ? 'auth/email-otp/request' : 'auth/otp/request', body, { anonymous: true });
      challengeId = data.challenge_id;
      identifier.input.dataset.kind = kind;
      sent = true;
      otpHint.textContent = 'Masukkan 6 Digit Kode Dari ' + (kind === 'email' ? 'Email' : 'WhatsApp') + ' Anda.';
      showNotice('Kode Dikirim Melalui ' + (kind === 'email' ? 'Email' : 'WhatsApp') + '. Berlaku Beberapa Menit.');
      apply();
      startCooldown();
      otp.input.focus();
    }, (error) => { if (!showIssues([identifier], error)) showNotice(error.message); });
  }

  identifier.input.addEventListener('input', () => { if (!sent) { showNotice(null); apply(); } });
  change.addEventListener('click', () => {
    window.clearInterval(resendTimer);
    sent = false; challengeId = ''; otp.input.value = ''; otp.setError(null); showNotice(null);
    apply();
    identifier.input.focus();
  });
  resend.addEventListener('click', () => { void requestCode(identifier.input.dataset.kind as 'email' | 'whatsapp', resend); });

  const form = h('form', { novalidate: true, class: 'ce-form' }, identifier.root, unavailable, password.root, otp.root, submit, resend);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    for (const item of [identifier, password, otp]) item.setError(null);
    const kind = sent ? (identifier.input.dataset.kind as Detected) : kindOf();
    if (kind === 'none') { identifier.setError('Isi Username, Email, Atau No. WhatsApp.'); identifier.input.focus(); return; }
    if (!sent && blockedMessage(kind)) return;
    if (sent || usesCode(kind)) {
      if (!sent) { void requestCode(kind as 'email' | 'whatsapp', submit); return; }
      if (!/^\d{6}$/.test(otp.value())) { otp.setError('Kode OTP Terdiri Dari 6 Digit Angka.'); otp.input.focus(); return; }
      void withBusy(submit, async () => {
        const { data } = await post<AuthResult>(kind === 'email' ? 'auth/email-otp/verify' : 'auth/otp/verify', { challenge_id: challengeId, otp: otp.value(), device: { name: deviceName(), platform: 'web' } }, { anonymous: true });
        window.clearInterval(resendTimer);
        credentials.set(data.session.access_token, data.session.expires_at);
        otp.input.value = '';
        await options.onLoggedIn();
      }, (error: ApiError) => { otp.input.value = ''; otp.setError(error.message); otp.input.focus(); });
      return;
    }
    if (!password.value()) { password.setError('Isi Kata Sandi.'); password.input.focus(); return; }
    void withBusy(submit, async () => {
      const { data } = await post<AuthResult>('auth/password/login', { identifier: identifier.value(), password: password.value(), device: { name: deviceName(), platform: 'web' } }, { anonymous: true });
      credentials.set(data.session.access_token, data.session.expires_at);
      password.input.value = '';
      await options.onLoggedIn();
    }, (error: ApiError) => {
      password.input.value = '';
      if (!showIssues([identifier, password], error)) showNotice(error.message);
    });
  });

  // Merchants (Cak Ed, 1 Jan 2027): a message from their own WhatsApp, or Google. The password form comes back only while WhatsApp is down.
  const waHost = h('div', { hidden: true });
  const enter = async (data: AuthResult | { session: AuthResult['session'] }) => { credentials.set(data.session.access_token, data.session.expires_at); await options.onLoggedIn(); };
  const merchantStart = async (phone: string): Promise<void> => {
    const { data } = await post<WaChallenge>('auth/wa-login/start', { whatsapp_number: phone }, { anonymous: true });
    merchantWait(phone, data);
  };
  function merchantWait(phone: string, challenge: WaChallenge): void {
    googleBlock.hidden = true;
    waLoginStep(waHost, { phone, challenge, onSession: enter, onNewCode: () => merchantStart(phone), onChangeNumber: () => { merchantPhone(phone); } });
  }
  function merchantPhone(initial = ''): void {
    googleBlock.hidden = !caps.google_login;
    const phone = field({ name: 'whatsapp', label: 'Nomor WhatsApp Terdaftar', required: true, type: 'tel', inputmode: 'tel', autocomplete: 'tel', maxlength: 30, placeholder: '08xxxxxxxxxx', value: initial });
    const go = button('Masuk Dengan WhatsApp', { variant: 'primary', type: 'submit', icon: 'whatsapp', full: true, large: true });
    mount(waHost, h('form', { class: 'ce-form', novalidate: true, onsubmit: (event: Event) => {
      event.preventDefault();
      phone.setError(null);
      if (phone.value().length < 8) { phone.setError('Isi Nomor WhatsApp Yang Valid.'); phone.input.focus(); return; }
      void withBusy(go, () => merchantStart(phone.value()), (error) => { if (!showIssues([phone], error)) showNotice(error.message); });
    } }, phone.root, go));
  }
  function applyCapabilities(): void {
    googleBlock.hidden = !caps.google_login;
    const merchantWa = portalKind() === 'merchant' && noCodes();
    const shown = merchantWa && caps.whatsapp_login?.shown === true;
    const pending = merchantWa ? pendingWaLogin() : null;
    form.hidden = shown || Boolean(pending);
    waHost.hidden = !form.hidden;
    if (noCodes()) googleNoteText.textContent = 'Email Google Harus Terdaftar. Jangan Kirim Kode Yang Diminta Orang Lain.';
    if (form.hidden) subtitle.textContent = 'Masuk Dengan WhatsApp Atau Google.';
    else if (merchantWa) showNotice('Masuk Dengan WhatsApp Sedang Gangguan. Gunakan ' + (caps.google_login ? 'Google Atau ' : '') + 'Kata Sandi.');
    if (pending) merchantWait(pending.phone, pending.challenge);
    else if (shown) merchantPhone();
    apply();
  }

  apply();
  // On the merchant portal the form waits for the answer, so it does not flash up and change into another one.
  form.hidden = portalKind() === 'merchant';
  void get<Capabilities>('auth/capabilities', { anonymous: true }).then(({ data }) => { caps = data; applyCapabilities(); })
    .catch(() => { caps = { google_login: false, email_login: true, staff_otp_login: true, password_login: true, whatsapp_otp: true }; applyCapabilities(); });

  const registerLabel: Record<RegisterKind, string> = { driver: 'Daftar Mitra Driver', merchant: 'Daftar Merchant' };
  const kinds = registrationKinds();
  const registerPrompt = kinds.length === 1 && kinds[0] === 'merchant' ? 'Belum Terdaftar Sebagai Merchant?' : kinds.length === 1 ? 'Belum Terdaftar Sebagai Mitra Kurir?' : 'Belum Terdaftar Sebagai Mitra?';

  // Illustrated header (phones) or left half (wide screens): the same Lamongan scene as the splash.
  // Phones get the picture cropped to the scene and the driver (it melts into the band's sky and road), wide screens the whole picture; the driver is never cut off.
  const art = h('div', { class: 'ce-auth-art', 'aria-hidden': 'true' },
    h('picture', null, h('source', { media: '(min-width: 880px)', srcset: '/brand/login-hero.jpg' }), h('img', { src: '/brand/login-hero-mid.jpg', alt: '', decoding: 'async' })));
  mount(
    root,
    h(
      'main', { class: 'ce-auth ce-auth-hero', id: 'main' },
      art,
      h(
        'div', { class: 'ce-auth-pane' },
        h(
          'section', { class: 'ce-auth-card' },
          head,
          h(
            'div', { class: 'ce-auth-body' },
            notice, waHost, form, googleBlock,
            installLoginButton(),
            kinds.length ? h('div', { class: 'ce-auth-foot' }, h('p', null, registerPrompt), kinds.map((kind) => button(registerLabel[kind], { icon: 'users', onClick: () => goRegister(kind) }))) : null,
          ),
        ),
        googleNote,
      ),
    ),
  );
  identifier.input.focus();
}
