import { credentials, get, post, type ApiError } from '../ui/api.js';
import { button, field, showIssues, withBusy, type Field } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { installLoginButton } from '../ui/install-app.js';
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
    ? field({ name: 'email', label: 'Email', type: 'email', required: true, autocomplete: 'email', maxlength: 200, placeholder: 'nama@contoh.com', hint: 'Kode OTP Dikirim Ke Email Terdaftar Anda.' })
    : field({ name: 'whatsapp_number', label: 'Nomor WhatsApp', type: 'tel', required: true, autocomplete: 'tel', inputmode: 'tel', minlength: 8, maxlength: 30, placeholder: 'Contoh: 081234567890', hint: 'Kode OTP Dikirim Ke Nomor WhatsApp Aktif Anda.' });
  const otp = field({ name: 'otp', label: 'Kode OTP', required: true, autocomplete: 'one-time-code', inputmode: 'numeric', maxlength: 6, minlength: 6, pattern: '[0-9]{6}', hint: 'Masukkan 6 Digit Kode Dari ' + (isEmail ? 'email' : 'WhatsApp') + '.' });

  const requestButton = button('Kirim Kode OTP', { variant: 'primary', type: 'submit', full: true, large: true, icon: isEmail ? 'key' : 'phone' });
  const verifyButton = button('MASUK KE APLIKASI', { variant: 'primary', type: 'submit', full: true, large: true, icon: 'logout' });
  const resendButton = button('Kirim Ulang Kode', { variant: 'ghost', full: true });
  const changeButton = button(isEmail ? 'Ubah Email' : 'Ubah Nomor', { variant: 'ghost', full: true });

  const requestForm = h('form', { novalidate: true, class: 'ce-form' }, identifier.root, requestButton);
  const verifyForm = h('form', { novalidate: true, class: 'ce-form', hidden: true }, otp.root, verifyButton, h('div', { class: 'ce-row' }, resendButton, changeButton));

  function showNotice(message: string): void { notice.hidden = false; notice.textContent = message; }

  function startCooldown(): void {
    window.clearInterval(resendTimer);
    let left = RESEND_SECONDS;
    resendButton.disabled = true;
    const label = resendButton.lastChild;
    const tick = () => {
      if (label) label.textContent = left > 0 ? 'Kirim Ulang Dalam ' + left + ' dtk' : 'Kirim Ulang Kode';
      if (left <= 0) { window.clearInterval(resendTimer); resendButton.disabled = false; }
      left -= 1;
    };
    tick();
    resendTimer = window.setInterval(tick, 1000);
  }

  async function requestOtp(): Promise<void> {
    const fields: Field[] = [identifier];
    identifier.setError(null);
    if (isEmail ? !identifier.value().includes('@') : identifier.value().length < 8) { identifier.setError(isEmail ? 'Isi Alamat Email Yang Valid.' : 'Isi Nomor WhatsApp Yang Valid.'); identifier.input.focus(); return; }
    await withBusy(requestButton, async () => {
      const body = isEmail ? { email: identifier.value() } : { whatsapp_number: identifier.value(), purpose: 'LOGIN' };
      const { data } = await post<OtpChallenge>(requestPath, body, { anonymous: true });
      challengeId = data.challenge_id;
      requestForm.hidden = true;
      verifyForm.hidden = false;
      showNotice('Kode Dikirim Melalui ' + (isEmail ? 'email' : 'WhatsApp') + '. Berlaku beberapa menit.');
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
    if (!/^\d{6}$/.test(otp.value())) { otp.setError('Kode OTP Terdiri Dari 6 Digit Angka.'); otp.input.focus(); return; }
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

/** Identifier + password form: the main login path. */
function passwordFlow(notice: HTMLElement, onLoggedIn: () => Promise<void>) {
  const email = field({ name: 'identifier', label: 'Username / Email / No. WhatsApp', required: true, autocomplete: 'username', maxlength: 200, placeholder: 'Username, Email, Atau No. WhatsApp' });
  const password = field({ name: 'password', label: 'Kata Sandi', type: 'password', required: true, autocomplete: 'current-password', maxlength: 128 });
  const submit = button('Login', { variant: 'primary', type: 'submit', full: true, large: true, icon: 'logout' });
  const form = h('form', { novalidate: true, class: 'ce-form' }, email.root, password.root, submit);
  const fields: Field[] = [email, password];
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    for (const item of fields) item.setError(null);
    if (email.value().trim().length < 3) { email.setError('Isi Username, Email, Atau No. WhatsApp.'); email.input.focus(); return; }
    if (!password.value()) { password.setError('Isi Kata Sandi.'); password.input.focus(); return; }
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
  for (const flow of [emailFlow, whatsappFlow]) { flow.requestForm.hidden = true; flow.verifyForm.hidden = true; }
  const head = brandHeader(portalName().toUpperCase(), 'Masuk Dengan Username, Email, Atau Nomor WhatsApp Anda.');

  // Main path (Owner, 4 Nov 2026): identifier + password + Login; other methods sit underneath.
  const password = passwordFlow(notice, options.onLoggedIn);

  const brandIcon = (src: string) => h('img', { src, alt: '', width: '20', height: '20', class: 'ce-login-brand-icon', 'aria-hidden': 'true' });
  // Google never creates an account: it signs in only an email already registered to this portal's users.
  const googleButton = h('a', { class: 'ce-btn ce-btn-secondary ce-btn-full ce-btn-lg ce-login-alt', href: '/api/v1/auth/google/login/start' }, brandIcon('/brand/google-g.svg'), h('span', null, 'Login Dengan Google'));
  const whatsappButton = h('button', { type: 'button', class: 'ce-btn ce-btn-secondary ce-btn-full ce-btn-lg ce-login-alt' }, brandIcon('/brand/whatsapp.svg'), h('span', null, 'Login Dengan WhatsApp'));
  whatsappButton.addEventListener('click', () => {
    const open = whatsappFlow.requestForm.hidden && whatsappFlow.verifyForm.hidden;
    whatsappFlow.requestForm.hidden = !open; whatsappFlow.verifyForm.hidden = true;
    if (open) whatsappFlow.focus();
  });
  const emailButton = button('Login Dengan Kode Email', { variant: 'ghost', full: true, onClick: () => {
    const open = emailFlow.requestForm.hidden && emailFlow.verifyForm.hidden;
    emailFlow.requestForm.hidden = !open; emailFlow.verifyForm.hidden = true;
    if (open) emailFlow.focus();
  } });
  googleButton.hidden = true; whatsappButton.hidden = true; emailButton.hidden = true;
  const otherBlock = h(
    'section', { class: 'ce-stack ce-login-other', 'aria-label': 'Metode Login Lain', hidden: true },
    h('div', { class: 'ce-login-divider' }, h('span', null, 'Metode Login Lain')),
    googleButton, whatsappButton, emailButton,
  );
  const googleNote = h('p', { class: 'ce-auth-note' }, icon('shield', { size: 14 }), ' Login Google Hanya Untuk Email Yang Didaftarkan Ke Cak Ed. Kode OTP Jangan Dibagikan Kepada Siapa Pun.');

  function showOthers(data: Partial<Capabilities>): void {
    googleButton.hidden = !data.google_login;
    whatsappButton.hidden = data.whatsapp_otp === false;
    emailButton.hidden = !data.email_login;
    otherBlock.hidden = googleButton.hidden && whatsappButton.hidden && emailButton.hidden;
  }
  // Password form stays visible until the server says password login is off; WhatsApp stays offered if capabilities fail to load.
  void get<Capabilities>('auth/capabilities', { anonymous: true }).then(({ data }) => {
    password.form.hidden = data.password_login === false;
    showOthers(data);
  }).catch(() => showOthers({ google_login: false, whatsapp_otp: true }));

  const registerLabel: Record<RegisterKind, string> = { driver: 'Daftar Mitra Driver', merchant: 'Daftar Merchant' };
  const kinds = registrationKinds();
  const registerPrompt = kinds.length === 1 && kinds[0] === 'merchant' ? 'Belum Terdaftar Sebagai Merchant?' : kinds.length === 1 ? 'Belum Terdaftar Sebagai Mitra Kurir?' : 'Belum Terdaftar Sebagai Mitra?';

  mount(
    root,
    h(
      'main', { class: 'ce-auth', id: 'main' },
      h(
        'section', { class: 'ce-auth-card' },
        head,
        h(
          'div', { class: 'ce-auth-body' },
          notice, password.form, otherBlock, emailFlow.requestForm, emailFlow.verifyForm, whatsappFlow.requestForm, whatsappFlow.verifyForm,
          installLoginButton(),
          kinds.length ? h('div', { class: 'ce-auth-foot' }, h('p', null, registerPrompt), kinds.map((kind) => button(registerLabel[kind], { icon: 'users', onClick: () => goRegister(kind) }))) : null,
        ),
      ),
      googleNote,
    ),
  );
}
