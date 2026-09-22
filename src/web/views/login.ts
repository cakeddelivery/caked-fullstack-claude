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

export function renderLogin(root: HTMLElement, options: { notice?: string; onLoggedIn: () => Promise<void>; onRegister: () => void }): void {
  let challengeId = '';
  let resendTimer = 0;

  const phone = field({ name: 'whatsapp_number', label: 'Nomor WhatsApp', type: 'tel', required: true, autocomplete: 'tel', inputmode: 'tel', minlength: 8, maxlength: 30, placeholder: 'Contoh: 081234567890', hint: 'Kode OTP dikirim ke nomor WhatsApp aktif Anda.' });
  const otp = field({ name: 'otp', label: 'Kode OTP', required: true, autocomplete: 'one-time-code', inputmode: 'numeric', maxlength: 6, minlength: 6, pattern: '[0-9]{6}', hint: 'Masukkan 6 digit kode dari WhatsApp.' });
  const notice = h('div', { class: 'ce-inline-notice', role: 'status', hidden: !options.notice }, options.notice ?? '');

  const requestButton = button('Kirim Kode OTP', { variant: 'primary', type: 'submit', full: true, large: true, icon: 'phone' });
  const verifyButton = button('MASUK KE APLIKASI', { variant: 'primary', type: 'submit', full: true, large: true, icon: 'logout' });
  const resendButton = button('Kirim ulang kode', { variant: 'ghost', full: true });
  const changeButton = button('Ubah nomor', { variant: 'ghost', full: true });

  const requestForm = h('form', { novalidate: true, class: 'ce-form' }, phone.root, requestButton);
  const verifyForm = h('form', { novalidate: true, class: 'ce-form', hidden: true }, otp.root, verifyButton, h('div', { class: 'ce-row' }, resendButton, changeButton));

  // Only usable for an account already linked from Profil — this never creates one, so it stays hidden until the
  // server confirms Google login is configured at all (production without GOOGLE_* env stays exactly as before).
  const googleButton = h('a', { class: 'ce-btn ce-btn-ghost ce-btn-full ce-btn-lg', href: '/api/v1/auth/google/login/start' }, 'Masuk dengan Google');
  const googleBlock = h('div', { class: 'ce-stack', hidden: true }, h('p', { class: 'ce-muted' }, 'atau'), googleButton);
  void get<{ google_login: boolean }>('auth/capabilities', { anonymous: true }).then(({ data }) => { googleBlock.hidden = !data.google_login; }).catch(() => undefined);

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
    const fields: Field[] = [phone];
    phone.setError(null);
    if (phone.value().length < 8) { phone.setError('Isi nomor WhatsApp yang valid.'); phone.input.focus(); return; }
    await withBusy(requestButton, async () => {
      const { data } = await post<OtpChallenge>('auth/otp/request', { whatsapp_number: phone.value(), purpose: 'LOGIN' }, { anonymous: true });
      challengeId = data.challenge_id;
      requestForm.hidden = true;
      verifyForm.hidden = false;
      showNotice('Kode dikirim melalui WhatsApp. Berlaku beberapa menit.');
      startCooldown();
      otp.input.focus();
    }, (error) => { if (!showIssues(fields, error)) showNotice(error.message); });
  }

  requestForm.addEventListener('submit', (event) => { event.preventDefault(); void requestOtp(); });
  resendButton.addEventListener('click', () => { requestForm.hidden = false; verifyForm.hidden = true; void requestOtp(); });
  changeButton.addEventListener('click', () => { window.clearInterval(resendTimer); challengeId = ''; otp.input.value = ''; verifyForm.hidden = true; requestForm.hidden = false; notice.hidden = true; phone.input.focus(); });

  verifyForm.addEventListener('submit', (event) => {
    event.preventDefault();
    otp.setError(null);
    if (!/^\d{6}$/.test(otp.value())) { otp.setError('Kode OTP terdiri dari 6 digit angka.'); otp.input.focus(); return; }
    void withBusy(verifyButton, async () => {
      const { data } = await post<AuthResult>('auth/otp/verify', { challenge_id: challengeId, otp: otp.value(), device: { name: deviceName(), platform: 'web' } }, { anonymous: true });
      window.clearInterval(resendTimer);
      credentials.set(data.session.access_token, data.session.expires_at);
      otp.input.value = '';
      await options.onLoggedIn();
    }, (error: ApiError) => { otp.input.value = ''; otp.setError(error.message); otp.input.focus(); });
  });

  mount(
    root,
    h(
      'main', { class: 'ce-auth', id: 'main' },
      h(
        'section', { class: 'ce-auth-card' },
        brandHeader('PORTAL MITRA CAK ED', 'Masuk dengan nomor WhatsApp Anda. Tanpa kata sandi.'),
        h(
          'div', { class: 'ce-auth-body' },
          notice, requestForm, verifyForm, googleBlock,
          h('div', { class: 'ce-auth-foot' }, h('p', null, 'Belum terdaftar sebagai mitra kurir?'), button('Daftar Mitra Driver', { icon: 'users', onClick: () => options.onRegister() })),
        ),
      ),
      h('p', { class: 'ce-auth-note' }, icon('shield', { size: 14 }), ' Kode OTP hanya untuk Anda. Jangan bagikan kepada siapa pun, termasuk tim Cak Ed.'),
    ),
  );
  phone.input.focus();
}
