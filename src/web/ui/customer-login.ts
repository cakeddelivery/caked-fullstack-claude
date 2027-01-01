import { credentials, get, post } from './api.js';
import { button, field, openDialog, toast, withBusy, type DialogHandle } from './components.js';
import { h, mount } from './dom.js';
import { pendingWaLogin, waLoginStep, type WaCapabilities, type WaChallenge } from './wa-login.js';
import { attachRegionCombobox, findRegion, type RegionOption } from './region-combobox.js';

type Session = { session: { access_token: string; expires_at: string } };
type CodeRequest = { registered?: boolean; challenge_id?: string; expires_at?: string };
type Signup = { whatsapp_number: string; name: string; address: string; region_name: string };

const DEVICE = { name: 'Pelanggan web', platform: 'web' };

/**
 * Customer sign-in is WhatsApp only (Owner, 25 Okt 2026). A number that does not have an account yet is asked to register first
 * (name, number, address, region). The number is then proven by a message the person sends us (Cak Ed, 1 Jan 2027, ui/wa-login.ts)
 * or, while the Owner has that switched off, by a 6-digit code we send. When neither works the panel says so instead of offering it.
 * Used by the Marketplace Profil tab and by the invoice page before a reward can be claimed.
 */
export function customerLoginPanel(options: { onSignedIn: () => void; intro?: string; unavailable?: () => HTMLElement }): HTMLElement {
  const root = h('div', { class: 'ce-stack ce-customer-login' });
  let regionOptions: RegionOption[] = [];
  let inbound = false;
  void get<RegionOption[]>('marketplace/service-regions?detail=1', { anonymous: true }).then(({ data }) => { regionOptions = data; }, () => undefined);

  function done(data: Session): void {
    credentials.set(data.session.access_token, data.session.expires_at);
    toast('Berhasil Masuk.', 'success');
    options.onSignedIn();
  }

  /** The code goes out from the person's own WhatsApp; `signup` travels along and is only used once their message is in. */
  async function inboundStep(phoneNumber: string, signup: Signup | null): Promise<boolean> {
    const details = signup ? { signup: { name: signup.name, address: signup.address, region_name: signup.region_name } } : {};
    const { data } = await post<WaChallenge | { registered: false }>('auth/wa-login/start', { whatsapp_number: phoneNumber, ...details }, { anonymous: true });
    if (!('challenge_id' in data)) return false;
    showInbound(phoneNumber, data, signup);
    return true;
  }
  function showInbound(phoneNumber: string, challenge: WaChallenge, signup: Signup | null): void {
    waLoginStep(root, {
      phone: phoneNumber, challenge, onSession: done, onChangeNumber: () => { phoneStep(phoneNumber); },
      onNewCode: async () => { if (!(await inboundStep(phoneNumber, signup))) registerStep(phoneNumber); },
    });
  }

  function codeStep(phoneNumber: string, challengeId: string, signup: Signup | null): void {
    let challenge = challengeId;
    const code = field({ name: 'otp', label: 'Kode Dari WhatsApp', required: true, inputmode: 'numeric', maxlength: 6, placeholder: '6 Digit', autocomplete: 'one-time-code' });
    const verify = button(signup ? 'Verifikasi & Daftar' : 'Masuk', { variant: 'primary', icon: 'check', full: true });
    const resend = button('Kirim Ulang Kode', { variant: 'ghost', full: true });
    const change = button('Ganti Nomor', { variant: 'ghost', full: true });
    const sendAgain = async () => {
      const path = signup ? 'auth/customer/register/otp' : 'auth/customer/otp/request';
      const { data } = await post<CodeRequest>(path, signup ?? { whatsapp_number: phoneNumber }, { anonymous: true });
      if (data.challenge_id) challenge = data.challenge_id;
      code.input.value = '';
      toast('Kode Baru Dikirim Ke WhatsApp.', 'success');
    };
    resend.addEventListener('click', () => { void withBusy(resend, sendAgain, (error) => { toast(error.message, 'error'); }); });
    change.addEventListener('click', () => { phoneStep(phoneNumber); });
    const submit = () => {
      if (!/^\d{6}$/.test(code.value())) { code.setError('Masukkan 6 Digit Kode.'); code.input.focus(); return; }
      code.setError(null);
      void withBusy(verify, async () => {
        const { data } = signup
          ? await post<Session>('auth/customer/register/complete', { ...signup, challenge_id: challenge, otp: code.value(), device: DEVICE }, { anonymous: true })
          : await post<Session>('auth/otp/verify', { challenge_id: challenge, otp: code.value(), device: DEVICE }, { anonymous: true });
        done(data);
      }, (error) => { code.setError(error.message); });
    };
    verify.addEventListener('click', submit);
    mount(root,
      h('p', { class: 'ce-muted ce-keep', role: 'status' }, 'Kode 6 Digit Sudah Dikirim Ke WhatsApp ' + phoneNumber + '. Berlaku beberapa menit, jangan bagikan kepada siapa pun.'),
      h('form', { class: 'ce-form', novalidate: true, onsubmit: (event: Event) => { event.preventDefault(); submit(); } }, code.root, verify, resend, change));
    code.input.focus();
  }

  function registerStep(phoneNumber: string): void {
    const name = field({ name: 'name', label: 'Nama Lengkap', required: true, maxlength: 120, capitalize: true, autocomplete: 'name' });
    const phone = field({ name: 'whatsapp', label: 'Nomor WhatsApp', required: true, type: 'tel', inputmode: 'tel', placeholder: '08xxxxxxxxxx', value: phoneNumber });
    const address = field({ name: 'address', label: 'Alamat Lengkap', required: true, multiline: true, maxlength: 300, placeholder: 'Nama Jalan, Nomor Rumah, RT/RW, Patokan' });
    const region = field({ name: 'region', label: 'Region Alamat', required: true, maxlength: 120, placeholder: 'Ketik Huruf Pertama, Lalu Pilih Dari Daftar', hint: 'Pilih Desa/Kelurahan Dari Daftar Cak Ed.', capitalize: true });
    attachRegionCombobox(region, () => regionOptions);
    const send = button(inbound ? 'Lanjut Ke WhatsApp' : 'Daftar Dan Kirim Kode', { variant: 'primary', icon: 'check', full: true });
    const back = button('Kembali', { variant: 'ghost', full: true });
    back.addEventListener('click', () => { phoneStep(phone.value()); });
    const submit = () => {
      const fields = [name, phone, address, region];
      for (const item of fields) item.setError(null);
      const missing = fields.find((item) => item.value() === '');
      if (missing) { missing.setError('Wajib Diisi.'); missing.input.focus(); return; }
      const known = regionOptions.length ? findRegion(regionOptions, region.value()) : undefined;
      if (regionOptions.length && !known) { region.setError('Pilih Desa/Kelurahan Dari Daftar.'); region.input.focus(); return; }
      const body: Signup = { whatsapp_number: phone.value(), name: name.value(), address: address.value(), region_name: known?.name ?? region.value() };
      void withBusy(send, async () => {
        if (inbound) { await inboundStep(body.whatsapp_number, body); return; }
        const { data } = await post<CodeRequest>('auth/customer/register/otp', body, { anonymous: true });
        codeStep(body.whatsapp_number, data.challenge_id!, body);
      }, (error) => { toast(error.message, 'error'); });
    };
    send.addEventListener('click', submit);
    mount(root,
      h('p', { class: 'ce-muted ce-keep' }, 'Nomor Ini Belum Terdaftar. Lengkapi Data Berikut Untuk Mendaftar Sebagai Pelanggan, ' + (inbound ? 'Lalu Buktikan Nomor Anda Dengan Satu Pesan WhatsApp.' : 'Lalu Kami Kirim Kode Ke WhatsApp Anda.')),
      h('form', { class: 'ce-form', novalidate: true, onsubmit: (event: Event) => { event.preventDefault(); submit(); } }, name.root, phone.root, address.root, region.root, send, back));
  }

  function phoneStep(initial = ''): void {
    const phone = field({ name: 'whatsapp', label: 'Nomor WhatsApp', required: true, type: 'tel', inputmode: 'tel', placeholder: '08xxxxxxxxxx', autocomplete: 'tel', value: initial });
    const send = button(inbound ? 'Masuk Dengan WhatsApp' : 'Kirim Kode Ke WhatsApp', { variant: 'primary', icon: 'whatsapp', full: true });
    const submit = () => {
      if (!phone.value()) { phone.setError('Nomor WhatsApp Wajib Diisi.'); phone.input.focus(); return; }
      phone.setError(null);
      void withBusy(send, async () => {
        if (inbound) { if (!(await inboundStep(phone.value(), null))) registerStep(phone.value()); return; }
        const { data } = await post<CodeRequest>('auth/customer/otp/request', { whatsapp_number: phone.value() }, { anonymous: true });
        if (data.registered && data.challenge_id) codeStep(phone.value(), data.challenge_id, null);
        else registerStep(phone.value());
      }, (error) => { toast(error.message, 'error'); });
    };
    send.addEventListener('click', submit);
    mount(root,
      options.intro ? h('p', { class: 'ce-muted' }, options.intro) : null,
      h('p', { class: 'ce-muted ce-keep' }, inbound ? 'Anda Mengirim Satu Pesan Dari WhatsApp Anda, Lalu Langsung Masuk. Tanpa Kode Yang Ditunggu.' : 'Kami Kirim Kode 6 Digit Ke WhatsApp Anda.'),
      h('form', { class: 'ce-form', novalidate: true, onsubmit: (event: Event) => { event.preventDefault(); submit(); } }, phone.root, send));
  }

  function unavailableStep(): void {
    mount(root, options.unavailable?.() ?? h('div', { class: 'ce-stack' },
      h('div', { class: 'ce-inline-notice ce-keep', role: 'status' }, 'Masuk Dengan WhatsApp Sedang Gangguan, Jadi Kami Sembunyikan Dulu. Anda Tetap Bisa Memesan Tanpa Masuk.'),
      button('Periksa Lagi', { icon: 'refresh', full: true, onClick: (_event, self) => { void withBusy(self, begin); } })));
  }
  async function begin(): Promise<void> {
    let caps: WaCapabilities = {};
    // An unanswered question is not a broken sign-in: show the form, its own request reports what is wrong.
    try { ({ data: caps } = await get<WaCapabilities>('auth/capabilities', { anonymous: true })); } catch { /* keep the defaults */ }
    inbound = caps.whatsapp_login?.on ?? false;
    const pending = inbound ? pendingWaLogin() : null;
    if (pending) showInbound(pending.phone, pending.challenge, null);
    else if (inbound ? !caps.whatsapp_login?.shown : caps.whatsapp_otp === false) unavailableStep();
    else phoneStep();
  }

  mount(root, h('p', { class: 'ce-muted', role: 'status' }, 'Memuat…'));
  void begin();
  return root;
}

/** The same sign-in as a dialog, for pages that only ask for it at the moment it is needed (claiming a reward). */
export function openCustomerLogin(options: { title?: string; intro?: string; onSignedIn: () => void }): DialogHandle {
  let dialog: DialogHandle | null = null;
  const panel = customerLoginPanel({ ...(options.intro ? { intro: options.intro } : {}), onSignedIn: () => { dialog?.close(); options.onSignedIn(); } });
  dialog = openDialog({ title: options.title ?? 'Masuk Dengan WhatsApp', body: panel });
  return dialog;
}
