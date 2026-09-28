import { credentials, get, post, type ApiError } from '../ui/api.js';
import { button, field, showIssues, withBusy, type Field } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { icon } from '../ui/icons.js';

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

export function renderLogin(root: HTMLElement, options: { notice?: string; onLoggedIn: () => Promise<void>; onRegister: () => void }): void {
  const notice = h('div', { class: 'ce-inline-notice', role: 'status', hidden: !options.notice }, options.notice ?? '');

  const emailFlow = otpFlow('email', notice, options.onLoggedIn);
  const whatsappFlow = otpFlow('whatsapp', notice, options.onLoggedIn);
  // Email is the mandatory Admin/Driver login path; WhatsApp only shows if the server has no EMAIL_* configured yet,
  // so a production deploy never loses its only working login before RESEND_API_KEY is set.
  emailFlow.requestForm.hidden = true; emailFlow.verifyForm.hidden = true;
  whatsappFlow.requestForm.hidden = true; whatsappFlow.verifyForm.hidden = true;
  const head = brandHeader('PORTAL MITRA CAK ED', 'Memuat cara masuk…');
  const subtitle = head.querySelector('p')!;

  // Google never creates an account: it signs in only an email already registered to a Driver or Admin. It stays hidden
  // until the server confirms Google login is configured at all.
  const googleButton = h('a', { class: 'ce-btn ce-btn-primary ce-btn-full ce-btn-lg', href: '/api/v1/auth/google/login/start' }, 'Masuk dengan Google');
  const googleDivider = h('p', { class: 'ce-muted' }, 'atau');
  const googleBlock = h('div', { class: 'ce-stack', hidden: true }, googleDivider, googleButton);
  const otpNote = h('p', { class: 'ce-auth-note' }, icon('shield', { size: 14 }), ' Kode OTP hanya untuk Anda. Jangan bagikan kepada siapa pun, termasuk tim Cak Ed.');
  const googleNote = h('p', { class: 'ce-auth-note' }, icon('shield', { size: 14 }), ' Gunakan akun Google dengan email yang didaftarkan ke Cak Ed. Tanpa kata sandi.');
  googleNote.hidden = true;

  // Driver and Admin sign in with Google only. OTP forms come back only when the server reports staff OTP is on
  // (or Google is not configured), so a server without Google credentials never loses its only login path.
  function showOtp(data: { email_login: boolean }): void {
    subtitle.textContent = 'Masuk dengan email atau nomor WhatsApp terdaftar Anda. Tanpa kata sandi.';
    if (data.email_login) { emailFlow.requestForm.hidden = false; emailFlow.focus(); }
    else { whatsappFlow.requestForm.hidden = false; whatsappFlow.focus(); }
  }
  void get<{ google_login: boolean; email_login: boolean; staff_otp_login: boolean }>('auth/capabilities', { anonymous: true }).then(({ data }) => {
    googleBlock.hidden = !data.google_login;
    if (data.google_login && !data.staff_otp_login) {
      subtitle.textContent = 'Masuk dengan akun Google yang terdaftar di Cak Ed. Tanpa kata sandi.';
      googleDivider.hidden = true; otpNote.hidden = true; googleNote.hidden = false;
      return;
    }
    googleButton.className = 'ce-btn ce-btn-ghost ce-btn-full ce-btn-lg';
    showOtp(data);
  }).catch(() => showOtp({ email_login: false }));

  mount(
    root,
    h(
      'main', { class: 'ce-auth', id: 'main' },
      h(
        'section', { class: 'ce-auth-card' },
        head,
        h(
          'div', { class: 'ce-auth-body' },
          notice, emailFlow.requestForm, emailFlow.verifyForm, whatsappFlow.requestForm, whatsappFlow.verifyForm, googleBlock,
          h('div', { class: 'ce-auth-foot' }, h('p', null, 'Belum terdaftar sebagai mitra kurir?'), button('Daftar Mitra Driver', { icon: 'users', onClick: () => options.onRegister() })),
        ),
      ),
      otpNote, googleNote,
    ),
  );
}
