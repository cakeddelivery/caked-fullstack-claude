import { credentials, get, post, type ApiError } from '../ui/api.js';
import { button, field, showIssues, withBusy, type Field } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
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
    h('span', { class: 'ce-brand', 'aria-label': 'Cak Ed Indonesia' }, h('span', { class: 'ce-brand-mark', 'aria-hidden': 'true' }, 'ce'), h('span', { class: 'ce-brand-name' }, 'CAK ED', h('small', null, 'INDONESIA'))),
    h('h1', null, title),
    h('p', null, subtitle),
  );
}

/**
 * One OTP request/verify flow, parameterized by channel. Admin/Driver login is mandatory by email (built after the
 * WhatsApp/Fonnte number became unreachable and locked Owner out); the WhatsApp form is kept only as a fallback
 * shown until the server confirms email is actually configured (`auth/capabilities`), so a production server
 * without RESEND_* set never loses its only working login path.
 */
export function otpFlow(kind: 'email' | 'whatsapp', notice: HTMLElement, onLoggedIn: () => Promise<void>) {
  let challengeId = '';
  let resendTimer = 0;
  const isEmail = kind === 'email';
  const requestPath = isEmail ? 'auth/email-otp/request' : 'auth/otp/request';
  const verifyPath = isEmail ? 'auth/email-otp/verify' : 'auth/otp/verify';

  const identifier = isEmail
    ? field({ name: 'email', label: 'Email', type: 'email', required: true, autocomplete: 'email', maxlength: 200, placeholder: 'nama@contoh.com', hint: 'Kode OTP dikirim ke email terdaftar Anda.' })
    : field({ name: 'whatsapp_number', label: 'Nomor WhatsApp', type: 'tel', required: true, autocomplete: 'tel', inputmode: 'tel', minlength: 8, maxlength: 30, placeholder: 'Contoh: 081234567890', hint: 'Kode OTP dikirim ke nomor WhatsApp aktif Anda.' });
  const otp = field({ name: 'otp', label: 'Kode OTP', required: true, autocomplete: 'one-time-code', inputmode: 'numeric', maxlength: 6, minlength: 6, pattern: '[0-9]{6}', hint: 'Masukkan 6 digit kode dari ' + (isEmail ? 'email' : 'WhatsApp') + '.' });

  const requestButton = button('Kirim Kode OTP', { variant: 'primary', type: 'submit', full: true, large: true, icon: isEmail ? 'key' : 'phone' });
  const verifyButton = button('MASUK KE APLIKASI', { variant: 'primary', type: 'submit', full: true, large: true, icon: 'logout' });
  const resendButton = button('Kirim ulang kode', { variant: 'ghost', full: true });
  const changeButton = button(isEmail ? 'Ubah email' : 'Ubah nomor', { variant: 'ghost', full: true });

  const requestForm = h('form', { novalidate: true, class: 'ce-form' }, identifier.root, requestButton);
  const verifyForm = h('form', { novalidate: true, class: 'ce-form', hidden: true }, otp.root, verifyButton, h('div', { class: 'ce-row' }, resendButton, changeButton));

  function showNotice(message: string): void { notice.hidden = false; notice.textContent = message; }

  function startCooldown(): void {
    window.clearInterval(resendTimer);
    let left = RESEND_SECONDS;
    resendButton.disabled = true;
    const label = resendButton.lastChild;
    const tick = () => {
      if (label) label.textContent = left > 0 ? 'Kirim ulang dalam ' + left + ' dtk' : 'Kirim ulang kode';
      if (left <= 0) { window.clearInterval(resendTimer); resendButton.disabled = false; }
      left -= 1;
    };
    tick();
    resendTimer = window.setInterval(tick, 1000);
  }

  async function requestOtp(): Promise<void> {
    const fields: Field[] = [identifier];
    identifier.setError(null);
    if (isEmail ? !identifier.value().includes('@') : identifier.value().length < 8) { identifier.setError(isEmail ? 'Isi alamat email yang valid.' : 'Isi nomor WhatsApp yang valid.'); identifier.input.focus(); return; }
    await withBusy(requestButton, async () => {
      const body = isEmail ? { email: identifier.value() } : { whatsapp_number: identifier.value(), purpose: 'LOGIN' };
      const { data } = await post<OtpChallenge>(requestPath, body, { anonymous: true });
      challengeId = data.challenge_id;
      requestForm.hidden = true;
      verifyForm.hidden = false;
      showNotice('Kode dikirim melalui ' + (isEmail ? 'email' : 'WhatsApp') + '. Berlaku beberapa menit.');
      startCooldown();
      otp.input.focus();
    }, (error) => { if (!showIssues(fields, error)) showNotice(error.message); });
  }

  requestForm.addEventListener('submit', (event) => { event.preventDefault(); void requestOtp(); });
  resendButton.addEventListener('click', () => { requestForm.hidden = false; verifyForm.hidden = true; void requestOtp(); });
  changeButton.addEventListener('click', () => { window.clearInterval(resendTimer); challengeId = ''; otp.input.value = ''; verifyForm.hidden = true; requestForm.hidden = false; notice.hidden = true; identifier.input.focus(); });

  verifyForm.addEventListener('submit', (event) => {
    event.preventDefault();
    otp.setError(null);
    if (!/^\d{6}$/.test(otp.value())) { otp.setError('Kode OTP terdiri dari 6 digit angka.'); otp.input.focus(); return; }
    void withBusy(verifyButton, async () => {
      const { data } = await post<AuthResult>(verifyPath, { challenge_id: challengeId, otp: otp.value(), device: { name: deviceName(), platform: 'web' } }, { anonymous: true });
      window.clearInterval(resendTimer);
      credentials.set(data.session.access_token, data.session.expires_at);
      otp.input.value = '';
      await onLoggedIn();
    }, (error: ApiError) => { otp.input.value = ''; otp.setError(error.message); otp.input.focus(); });
  });

  return { requestForm, verifyForm, focus: () => identifier.input.focus(), stop: () => window.clearInterval(resendTimer) };
}

type RegisterKind = 'driver' | 'merchant';
type Capabilities = { google_login: boolean; email_login: boolean; staff_otp_login: boolean; password_login: boolean; whatsapp_otp?: boolean };

/** Email + password form, shown only under "Google bermasalah?" so it stays a fallback and never the main path. */
function passwordFlow(notice: HTMLElement, onLoggedIn: () => Promise<void>) {
  const email = field({ name: 'identifier', label: 'Email, username, atau nomor WhatsApp', required: true, autocomplete: 'username', maxlength: 200, placeholder: 'nama@contoh.com' });
  const password = field({ name: 'password', label: 'Kata sandi', type: 'password', required: true, autocomplete: 'current-password', maxlength: 128 });
  const submit = button('Masuk dengan kata sandi', { variant: 'primary', type: 'submit', full: true, large: true, icon: 'key' });
  const form = h('form', { novalidate: true, class: 'ce-form' }, email.root, password.root, submit);
  const fields: Field[] = [email, password];
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    for (const item of fields) item.setError(null);
    if (email.value().trim().length < 3) { email.setError('Isi email, username, atau nomor WhatsApp.'); email.input.focus(); return; }
    if (!password.value()) { password.setError('Isi kata sandi.'); password.input.focus(); return; }
    void withBusy(submit, async () => {
      const { data } = await post<AuthResult>('auth/password/login', { identifier: email.value().trim(), password: password.value(), device: { name: deviceName(), platform: 'web' } }, { anonymous: true });
      credentials.set(data.session.access_token, data.session.expires_at);
      password.input.value = '';
      await onLoggedIn();
    }, (error: ApiError) => {
      password.input.value = '';
      if (!showIssues(fields, error)) { notice.hidden = false; notice.textContent = error.message; }
    });
  });
  return { form, focus: () => email.input.focus() };
}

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

  const emailFlow = otpFlow('email', notice, options.onLoggedIn);
  const whatsappFlow = otpFlow('whatsapp', notice, options.onLoggedIn);
  // OTP forms exist only as a switch-back: they show when the server reports staff OTP is on (or Google is not configured).
  emailFlow.requestForm.hidden = true; emailFlow.verifyForm.hidden = true;
  whatsappFlow.requestForm.hidden = true; whatsappFlow.verifyForm.hidden = true;
  const head = brandHeader(portalName().toUpperCase(), 'Memuat cara masuk…');
  const subtitle = head.querySelector('p')!;

  // Google never creates an account: it signs in only an email already registered to this portal's users.
  const googleButton = h('a', { class: 'ce-btn ce-btn-primary ce-btn-full ce-btn-lg', href: '/api/v1/auth/google/login/start' }, 'Masuk dengan Google');
  const googleDivider = h('p', { class: 'ce-muted' }, 'atau');
  const googleBlock = h('div', { class: 'ce-stack', hidden: true }, googleDivider, googleButton);
  const otpNote = h('p', { class: 'ce-auth-note' }, icon('shield', { size: 14 }), ' Kode OTP hanya untuk Anda. Jangan bagikan kepada siapa pun, termasuk tim Cak Ed.');
  const googleNote = h('p', { class: 'ce-auth-note' }, icon('shield', { size: 14 }), ' Gunakan akun Google dengan email yang didaftarkan ke Cak Ed.');
  googleNote.hidden = true;

  const whatsappToggle = button('Masuk dengan kode WhatsApp', { variant: 'ghost', full: true, onClick: () => {
    const open = whatsappFlow.requestForm.hidden && whatsappFlow.verifyForm.hidden;
    whatsappFlow.requestForm.hidden = !open; whatsappFlow.verifyForm.hidden = true;
    if (open) whatsappFlow.focus();
  } });
  const whatsappBlock = h('div', { class: 'ce-stack', hidden: true }, whatsappToggle);

  const password = passwordFlow(notice, options.onLoggedIn);
  password.form.hidden = true;
  const passwordToggle = button('Google bermasalah? Masuk dengan kata sandi', { variant: 'ghost', full: true, onClick: () => { password.form.hidden = !password.form.hidden; if (!password.form.hidden) password.focus(); } });
  const passwordBlock = h('div', { class: 'ce-stack', hidden: true }, passwordToggle, password.form);

  function showOtp(data: { email_login: boolean; whatsapp_otp?: boolean }): void {
    const whatsappFrozen = data.whatsapp_otp === false;
    subtitle.textContent = data.email_login ? 'Masuk dengan email terdaftar Anda.' : whatsappFrozen ? 'Masuk dengan Google atau kata sandi.' : 'Masuk dengan email atau nomor WhatsApp terdaftar Anda.';
    if (data.email_login) { emailFlow.requestForm.hidden = false; emailFlow.focus(); }
    else if (!whatsappFrozen) { whatsappFlow.requestForm.hidden = false; whatsappFlow.focus(); }
  }
  void get<Capabilities>('auth/capabilities', { anonymous: true }).then(({ data }) => {
    googleBlock.hidden = !data.google_login;
    passwordBlock.hidden = !data.password_login;
    if (data.google_login && !data.staff_otp_login) {
      subtitle.textContent = 'Masuk dengan akun Google yang terdaftar di Cak Ed.';
      googleDivider.hidden = true; otpNote.hidden = true; googleNote.hidden = false;
      // WhatsApp code is an extra option for registered accounts, kept behind a toggle so Google stays the main path.
      whatsappBlock.hidden = data.whatsapp_otp === false;
      return;
    }
    googleButton.className = 'ce-btn ce-btn-ghost ce-btn-full ce-btn-lg';
    showOtp(data);
  }).catch(() => showOtp({ email_login: false }));

  const registerLabel: Record<RegisterKind, string> = { driver: 'Daftar Mitra Driver', merchant: 'Daftar Merchant' };
  const kinds = registrationKinds();
  const registerPrompt = kinds.length === 1 && kinds[0] === 'merchant' ? 'Belum terdaftar sebagai merchant?' : kinds.length === 1 ? 'Belum terdaftar sebagai mitra kurir?' : 'Belum terdaftar sebagai mitra?';

  mount(
    root,
    h(
      'main', { class: 'ce-auth', id: 'main' },
      h(
        'section', { class: 'ce-auth-card' },
        head,
        h(
          'div', { class: 'ce-auth-body' },
          notice, emailFlow.requestForm, emailFlow.verifyForm, googleBlock, whatsappBlock, whatsappFlow.requestForm, whatsappFlow.verifyForm, passwordBlock,
          kinds.length ? h('div', { class: 'ce-auth-foot' }, h('p', null, registerPrompt), kinds.map((kind) => button(registerLabel[kind], { icon: 'users', onClick: () => goRegister(kind) }))) : null,
        ),
      ),
      otpNote, googleNote,
    ),
  );
}
