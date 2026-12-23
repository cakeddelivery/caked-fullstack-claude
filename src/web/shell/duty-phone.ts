import type { AppContext } from '../session.js';
import { get, post } from '../ui/api.js';
import { badge, button, card, confirmDialog, emptyState, errorState, field, openDialog, pageHead, skeleton, toast, withBusy } from '../ui/components.js';
import { brandLogo } from '../ui/brand-logo.js';
import { h, mount } from '../ui/dom.js';
import { clock } from '../ui/format.js';
import { icon, type IconName } from '../ui/icons.js';
import { liveRefresh } from '../ui/realtime.js';
import { depositsTab } from '../views/admin-finance.js';
import { openShiftReportDialog, shiftOf } from '../views/staff-attendance.js';

type Officer = { user_id: string; display_name: string; checked_in_at: string; report_done: boolean; has_pin: boolean };
type Duty = { officers: Officer[]; active: { user_id: string; display_name: string; checked_in_at: string; reviewed_count: number } | null; pending_deposits: number };

/** `/keuangan` because the top-up link in the WhatsApp notice opens that address (`?tab=deposits&open=<id>`). */
const TABS: { path: string; label: string; icon: IconName }[] = [{ path: '/keuangan', label: 'Top-up', icon: 'wallet' }, { path: '/laporan-shift', label: 'Laporan Shift', icon: 'file' }];
const shiftName = (checkedInAt: string): string => 'Shift ' + shiftOf(checkedInAt).no;
const avatar = (name: string): HTMLElement => h('span', { class: 'ce-absen-avatar', 'aria-hidden': 'true' }, name.charAt(0).toUpperCase());

/**
 * HP Cak Ed (Cak Ed, 23 Des 2026): the shared phone of the Admin OPS on duty. Two pages only, and both wait until an admin
 * who checked in on their own account has entered their PIN here; the server checks that again on every request.
 */
export function mountDutyPhoneShell(root: HTMLElement, app: AppContext): () => void {
  let duty: Duty | null = null;
  let shown = '';
  const body = h('main', { class: 'ce-admin-body' }, skeleton(3));
  const currentTab = () => TABS.find((tab) => window.location.hash.slice(1).split('?')[0] === tab.path) ?? TABS[0]!;

  const nodes = TABS.map((tab) => ({ tab, node: h('button', { type: 'button', class: 'ce-nav-item', onClick: () => { window.location.hash = tab.path; } }, icon(tab.icon, { size: 20 }), h('span', null, tab.label)) }));
  const signOut = h('button', { type: 'button', class: 'ce-icon-btn', 'aria-label': 'Keluar', title: 'Keluar', onClick: () => {
    void confirmDialog('Keluar', 'HP Ini Keluar Dari Akun HP Cak Ed. Untuk Masuk Lagi Diperlukan Kata Sandi Dari Owner.', 'Keluar', true).then((ok) => { if (ok) void app.logout(); });
  } }, icon('logout', { size: 20 }));
  mount(root, h('div', { class: 'ce-shell ce-shell-admin ce-shell-duty' },
    h('div', { class: 'ce-admin-content', id: 'main' }, h('div', { class: 'ce-admin-top' }, brandLogo('ce-duty-logo'), h('strong', null, 'HP Cak Ed'), signOut), body),
    h('nav', { class: 'ce-bottom-nav ce-bottom-nav-admin', 'aria-label': 'Navigasi Utama' }, nodes.map(({ node }) => node))));

  function paintNav(): void {
    const active = currentTab();
    for (const { tab, node } of nodes) {
      node.classList.toggle('is-active', tab === active);
      node.setAttribute('aria-current', tab === active ? 'page' : 'false');
      node.querySelector('.ce-nav-mark')?.remove();
      const waiting = duty?.pending_deposits ?? 0;
      if (tab === TABS[0] && waiting > 0) node.append(h('i', { class: 'ce-nav-mark has-count', 'aria-label': waiting + ' Menunggu' }, waiting > 99 ? '99+' : String(waiting)));
    }
  }

  function askPin(officer: Officer): void {
    const pin = field({ name: 'duty_pin', label: 'PIN ' + officer.display_name, type: 'password', required: true, inputmode: 'numeric', autocomplete: 'off', maxlength: 6, minlength: 6, hint: 'PIN 6 Digit Yang Sama Dengan Di Akun Pribadi.' });
    pin.input.classList.add('ce-pin-input');
    const submit = button('Mulai Bertugas', { variant: 'primary', type: 'submit', full: true });
    const form = h('form', { class: 'ce-form', novalidate: true, autocomplete: 'off', onSubmit: (event: Event) => {
      event.preventDefault();
      if (!/^\d{6}$/.test(pin.value())) { pin.setError('PIN Terdiri Dari 6 Digit Angka.'); return; }
      void withBusy(submit, async () => {
        const { data } = await post<Duty>('staff/duty/start', { user_id: officer.user_id, pin: pin.value() });
        dialog.close();
        toast(officer.display_name + ' Sekarang Bertugas.', 'success');
        show(data);
      }, (error) => { (pin.input as HTMLInputElement).value = ''; pin.setError(error.message); pin.input.focus(); });
    } }, pin.root, submit);
    const dialog = openDialog({ title: 'Siapa Yang Bertugas', variant: 'modal', guard: false, body: form });
    dialog.root.classList.add('ce-step-up-popup');
    pin.input.focus();
  }

  function gate(state: Duty): HTMLElement {
    if (!state.officers.length) {
      return h('div', { class: 'ce-stack' }, pageHead(currentTab().label === 'Top-up' ? 'Top-up Driver' : 'Laporan Shift', ''),
        h('div', { class: 'ce-card' }, h('div', { class: 'ce-card-body' }, emptyState('key', 'Belum Ada Admin Yang Absen Masuk', 'Absen Masuk Dulu Di Akun Pribadi. Setelah Itu Nama Anda Muncul Di Sini.',
          button('Muat Ulang', { variant: 'secondary', icon: 'refresh', onClick: (_event, target) => { void withBusy(target, async () => { await refresh(); if (!duty?.officers.length) toast('Belum Ada Yang Absen Masuk.', 'info'); }); } })))));
    }
    return h('div', { class: 'ce-stack' }, pageHead('Siapa Yang Bertugas?', ''), card('Sudah Absen Masuk', [
      h('div', { class: 'ce-duty-list' }, state.officers.map((officer) => {
        const note = officer.report_done ? 'Laporan Shift Sudah Dikirim' : !officer.has_pin ? 'Buat PIN Dulu Di Profil Saya' : shiftName(officer.checked_in_at) + ', Absen Masuk ' + clock(officer.checked_in_at);
        const row = h('button', { type: 'button', class: 'ce-duty-person', onClick: () => askPin(officer) }, avatar(officer.display_name),
          h('span', { class: 'ce-duty-who' }, h('strong', null, officer.display_name), h('small', null, note)),
          officer.report_done ? badge('Selesai', 'success') : !officer.has_pin ? badge('Belum Ada PIN', 'warning') : icon('chevron', { size: 18 }));
        row.disabled = officer.report_done || !officer.has_pin;
        return row;
      })), h('p', { class: 'ce-muted ce-keep' }, 'Ketuk Nama Anda, Lalu Masukkan PIN Pribadi. Cukup Sekali Per Shift.')]));
  }

  function strip(active: NonNullable<Duty['active']>): HTMLElement {
    return h('div', { class: 'ce-duty-strip' }, avatar(active.display_name),
      h('span', { class: 'ce-duty-who' }, h('small', null, 'Bertugas'), h('strong', null, active.display_name + ', ' + shiftName(active.checked_in_at))),
      button('Ganti', { size: 'sm', variant: 'secondary', onClick: (_event, target) => { void withBusy(target, async () => { show((await post<Duty>('staff/duty/end', {})).data); }); } }));
  }

  /** Draws the page anew only when something it shows has changed, so a list being read never jumps. */
  function show(state: Duty): void {
    duty = state;
    paintNav();
    const tab = currentTab();
    const key = JSON.stringify([tab.path, state.active?.user_id ?? state.officers, tab === TABS[1] ? state.active?.reviewed_count : null, new URLSearchParams(window.location.hash.split('?')[1] ?? '').get('open')]);
    if (key === shown) return;
    shown = key;
    const { active } = state;
    if (!active) { mount(body, gate(state)); return; }
    if (tab === TABS[1]) {
      mount(body, h('div', { class: 'ce-stack' }, strip(active), pageHead('Laporan Shift', ''), card('Laporan ' + active.display_name, [
        h('div', { class: 'ce-row-between' }, h('span', null, 'Absen Masuk'), h('strong', null, clock(active.checked_in_at))),
        h('div', { class: 'ce-row-between' }, h('span', null, 'Top-up Diproses'), h('strong', null, String(active.reviewed_count))),
        h('p', { class: 'ce-muted ce-keep' }, 'Setelah Laporan Dikirim, Anda Bisa Absen Pulang Di Akun Pribadi.'),
        button('Isi Laporan Akhir Shift', { variant: 'primary', icon: 'file', full: true, onClick: () => openShiftReportDialog({ onDutyPhone: true, onDone: () => { window.location.hash = TABS[0]!.path; void refresh(); } }) })])));
      return;
    }
    const host = h('div', { class: 'ce-stack' });
    mount(body, h('div', { class: 'ce-stack' }, strip(active), pageHead('Top-up Driver', ''), host));
    depositsTab(host, true);
    // The linked top-up is open now and its id has left the address.
    shown = JSON.stringify([tab.path, active.user_id, null, null]);
  }

  async function refresh(): Promise<void> {
    try { show((await get<Duty>('staff/duty')).data); }
    catch (error) { if (!duty) { shown = ''; mount(body, errorState(error instanceof Error ? error.message : 'Data Tidak Dapat Dimuat.', () => { void refresh(); })); } }
  }

  const onRoute = (): void => { window.scrollTo(0, 0); if (duty) show(duty); };
  window.addEventListener('hashchange', onRoute);
  paintNav();
  void refresh();
  // Check-in, Absen Pulang and a new top-up are signalled at once; the timer also closes the duty at midnight.
  const stopLive = liveRefresh(root, ['review', 'finance'], refresh, 30_000);
  return () => { window.removeEventListener('hashchange', onRoute); stopLive(); };
}
