import { credentials, get, post } from './api.js';
import { button, field, openDialog, toast, withBusy, type DialogHandle } from './components.js';
import { h, mount } from './dom.js';
import { attachRegionCombobox, findRegion, type RegionOption } from './region-combobox.js';

type Session = { session: { access_token: string; expires_at: string } };
type CodeRequest = { registered?: boolean; challenge_id?: string; expires_at?: string };
type Signup = { whatsapp_number: string; name: string; address: string; region_name: string };

const DEVICE = { name: 'Pelanggan web', platform: 'web' };

/**
 * Customer sign-in is WhatsApp only (Owner, 25 Okt 2026). A number that already has an account gets a 6-digit code.
 * A number that does not is asked to register first (name, number, address, region) and receives the code after submitting.
 * Used by the Marketplace Profil tab and by the invoice page before a reward can be claimed.
 */
export function customerLoginPanel(options: { onSignedIn: () => void; intro?: string }): HTMLElement {
  const root = h('div', { class: 'ce-stack ce-customer-login' });
  let regionOptions: RegionOption[] = [];
  void get<RegionOption[]>('marketplace/service-regions?detail=1', { anonymous: true }).then(({ data }) => { regionOptions = data; }, () => undefined);

  function done(data: Session): void {
    credentials.set(data.session.access_token, data.session.expires_at);
    toast('Berhasil masuk.', 'success');
    options.onSignedIn();
  }

  function codeStep(phoneNumber: string, challengeId: string, signup: Signup | null): void {
    let challenge = challengeId;
    const code = field({ name: 'otp', label: 'Kode dari WhatsApp', required: true, inputmode: 'numeric', maxlength: 6, placeholder: '6 digit', autocomplete: 'one-time-code' });
    const verify = button(signup ? 'Verifikasi & Daftar' : 'Masuk', { variant: 'primary', icon: 'check', full: true });
    const resend = button('Kirim ulang kode', { variant: 'ghost', full: true });
    const change = button('Ganti nomor', { variant: 'ghost', full: true });
    const sendAgain = async () => {
      const path = signup ? 'auth/customer/register/otp' : 'auth/customer/otp/request';
      const { data } = await post<CodeRequest>(path, signup ?? { whatsapp_number: phoneNumber }, { anonymous: true });
      if (data.challenge_id) challenge = data.challenge_id;
      code.input.value = '';
      toast('Kode baru dikirim ke WhatsApp.', 'success');
    };
    resend.addEventListener('click', () => { void withBusy(resend, sendAgain, (error) => { toast(error.message, 'error'); }); });
    change.addEventListener('click', () => { phoneStep(phoneNumber); });
    const submit = () => {
      if (!/^\d{6}$/.test(code.value())) { code.setError('Masukkan 6 digit kode.'); code.input.focus(); return; }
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
      h('p', { class: 'ce-muted', role: 'status' }, 'Kode 6 digit sudah dikirim ke WhatsApp ' + phoneNumber + '. Berlaku beberapa menit, jangan bagikan kepada siapa pun.'),
      h('form', { class: 'ce-form', novalidate: true, onsubmit: (event: Event) => { event.preventDefault(); submit(); } }, code.root, verify, resend, change));
    code.input.focus();
  }

  function registerStep(phoneNumber: string): void {
    const name = field({ name: 'name', label: 'Nama Lengkap', required: true, maxlength: 120, capitalize: true, autocomplete: 'name' });
    const phone = field({ name: 'whatsapp', label: 'Nomor WhatsApp', required: true, type: 'tel', inputmode: 'tel', placeholder: '08xxxxxxxxxx', value: phoneNumber });
    const address = field({ name: 'address', label: 'Alamat Lengkap', required: true, multiline: true, maxlength: 300, placeholder: 'Nama jalan, nomor rumah, RT/RW, patokan' });
    const region = field({ name: 'region', label: 'Region Alamat', required: true, maxlength: 120, placeholder: 'Ketik huruf pertama, lalu pilih dari daftar', hint: 'Pilih Desa/Kelurahan dari daftar Cak Ed.', capitalize: true });
    attachRegionCombobox(region, () => regionOptions);
    const send = button('Daftar dan Kirim Kode', { variant: 'primary', icon: 'check', full: true });
    const back = button('Kembali', { variant: 'ghost', full: true });
    back.addEventListener('click', () => { phoneStep(phone.value()); });
    const submit = () => {
      const fields = [name, phone, address, region];
      for (const item of fields) item.setError(null);
      const missing = fields.find((item) => item.value() === '');
      if (missing) { missing.setError('Wajib diisi.'); missing.input.focus(); return; }
      const known = regionOptions.length ? findRegion(regionOptions, region.value()) : undefined;
      if (regionOptions.length && !known) { region.setError('Pilih Desa/Kelurahan dari daftar.'); region.input.focus(); return; }
      const body: Signup = { whatsapp_number: phone.value(), name: name.value(), address: address.value(), region_name: known?.name ?? region.value() };
      void withBusy(send, async () => {
        const { data } = await post<CodeRequest>('auth/customer/register/otp', body, { anonymous: true });
        codeStep(body.whatsapp_number, data.challenge_id!, body);
      }, (error) => { toast(error.message, 'error'); });
    };
    send.addEventListener('click', submit);
    mount(root,
      h('p', { class: 'ce-muted' }, 'Nomor ini belum terdaftar. Lengkapi data berikut untuk mendaftar sebagai pelanggan, lalu kami kirim kode ke WhatsApp Anda.'),
      h('form', { class: 'ce-form', novalidate: true, onsubmit: (event: Event) => { event.preventDefault(); submit(); } }, name.root, phone.root, address.root, region.root, send, back));
  }

  function phoneStep(initial = ''): void {
    const phone = field({ name: 'whatsapp', label: 'Nomor WhatsApp', required: true, type: 'tel', inputmode: 'tel', placeholder: '08xxxxxxxxxx', autocomplete: 'tel', value: initial });
    const send = button('Kirim Kode ke WhatsApp', { variant: 'primary', icon: 'whatsapp', full: true });
    const submit = () => {
      if (!phone.value()) { phone.setError('Nomor WhatsApp wajib diisi.'); phone.input.focus(); return; }
      phone.setError(null);
      void withBusy(send, async () => {
        const { data } = await post<CodeRequest>('auth/customer/otp/request', { whatsapp_number: phone.value() }, { anonymous: true });
        if (data.registered && data.challenge_id) codeStep(phone.value(), data.challenge_id, null);
        else registerStep(phone.value());
      }, (error) => { toast(error.message, 'error'); });
    };
    send.addEventListener('click', submit);
    mount(root,
      options.intro ? h('p', { class: 'ce-muted' }, options.intro) : null,
      h('form', { class: 'ce-form', novalidate: true, onsubmit: (event: Event) => { event.preventDefault(); submit(); } }, phone.root, send));
  }

  phoneStep();
  return root;
}

/** The same sign-in as a dialog, for pages that only ask for it at the moment it is needed (claiming a reward). */
export function openCustomerLogin(options: { title?: string; intro?: string; onSignedIn: () => void }): DialogHandle {
  let dialog: DialogHandle | null = null;
  const panel = customerLoginPanel({ ...(options.intro ? { intro: options.intro } : {}), onSignedIn: () => { dialog?.close(); options.onSignedIn(); } });
  dialog = openDialog({ title: options.title ?? 'Masuk dengan WhatsApp', body: panel });
  return dialog;
}
