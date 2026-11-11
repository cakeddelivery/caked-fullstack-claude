import './ui/no-zoom.js';
import { get, post } from './ui/api.js';
import { badge, button, card, errorState, field, keyValues, skeleton, toast, withBusy } from './ui/components.js';
import { h, mount } from './ui/dom.js';
import { dateTime } from './ui/format.js';

type Invitation = { full_name: string; interview_at: string; location: string | null; business_name: string; response: 'ATTENDING' | 'DECLINED' | 'RESCHEDULE' | null; response_note: string | null; responded_at: string | null; can_answer: boolean };

const root = document.querySelector<HTMLElement>('#portal');
if (!root) throw new Error('Portal Container Missing');
// The link is the only credential; it stays in this page's URL.
const token = window.location.pathname.split('/').filter(Boolean).at(-1) ?? '';
const api = 'public/interviews/' + encodeURIComponent(token);

const ANSWER = { ATTENDING: { label: 'Hadir', tone: 'success' }, DECLINED: { label: 'Tidak Bisa Hadir', tone: 'danger' }, RESCHEDULE: { label: 'Minta Jadwal Lain', tone: 'warning' } } as const;

function render(data: Invitation): void {
  const answered = data.response ? ANSWER[data.response] : null;
  const note = field({ name: 'note', label: 'Alasan Atau Usulan Jam (Wajib Untuk Minta Jadwal Lain)', multiline: true, maxlength: 300, placeholder: 'Contoh: Saya Bisa Hadir Lusa Pukul 13.00 WIB.' });
  const send = (response: Invitation['response'], target: HTMLButtonElement) => {
    note.setError(null);
    if (response === 'RESCHEDULE' && note.value().trim().length < 3) { note.setError('Tulis Alasan Atau Usulan Jam Yang Anda Inginkan.'); note.input.focus(); return; }
    void withBusy(target, async () => {
      try {
        await post(api + '/respond', { response, ...(note.value().trim() ? { note: note.value().trim() } : {}) });
        toast('Jawaban Anda Sudah Kami Terima.', 'success');
        await load();
      } catch (error) { toast(error instanceof Error ? error.message : 'Jawaban Gagal Dikirim.', 'error'); }
    });
  };
  mount(root!, [
    card('Undangan Interview ' + data.business_name, h('div', { class: 'ce-stack' },
      h('p', null, 'Halo ' + data.full_name + ', Anda Diundang Interview Driver.'),
      keyValues([['Jadwal', dateTime(data.interview_at) + ' WIB'], ['Lokasi', data.location ?? '—']]),
      answered ? h('div', null, h('p', { class: 'ce-hint' }, 'Jawaban Anda Saat Ini'), badge(answered.label, answered.tone), data.response_note ? h('p', { class: 'ce-hint' }, data.response_note) : null) : h('p', { class: 'ce-hint' }, 'Anda Belum Menjawab. Mohon Konfirmasi Kehadiran Anda.'))),
    data.can_answer
      ? card(answered ? 'Ubah Jawaban' : 'Konfirmasi Kehadiran', h('div', { class: 'ce-form' },
        button('Hadir', { variant: 'primary', icon: 'check', full: true, large: true, onClick: (_e, target) => send('ATTENDING', target) }),
        button('Tidak Bisa Hadir', { variant: 'danger', icon: 'cross', full: true, onClick: (_e, target) => send('DECLINED', target) }),
        note.root,
        button('Minta Jadwal Lain', { variant: 'secondary', icon: 'refresh', full: true, onClick: (_e, target) => send('RESCHEDULE', target) })))
      : h('p', { class: 'ce-hint' }, 'Jadwal Interview Sudah Lewat. Hubungi Admin Untuk Jadwal Baru.'),
  ]);
}

async function load(): Promise<void> {
  try {
    render((await get<Invitation>(api)).data);
  } catch (error) {
    mount(root!, errorState(error instanceof Error ? error.message : 'Undangan Tidak Dapat Dimuat.', () => { void load(); }));
  }
}

mount(root, skeleton(3));
void load();
