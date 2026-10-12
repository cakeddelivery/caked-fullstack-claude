import type { AppContext } from '../session.js';
import { get, post } from '../ui/api.js';
import { badge, button, card, dataTable, emptyState, errorState, field, friendlyError, keyValues, openDialog, pageHead, skeleton, toast, withBusy, type Tone } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
import { dateTime } from '../ui/format.js';

type Proposal = {
  id: string; agent_key: string; tool_key: string; target_type: string; target_id: string | null;
  proposed_action: string; data_change: Record<string, unknown>; impact: string; evidence: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED'; decided_by: string | null; decided_at: string | null; decision_note: string | null; created_at: string;
};

const STATUS: Record<Proposal['status'], { label: string; tone: Tone }> = {
  PENDING: { label: 'Menunggu keputusan', tone: 'warning' }, APPROVED: { label: 'Disetujui', tone: 'success' }, REJECTED: { label: 'Ditolak', tone: 'neutral' },
};
const FILTERS: { key: Proposal['status'] | 'ALL'; label: string }[] = [{ key: 'PENDING', label: 'Menunggu' }, { key: 'APPROVED', label: 'Disetujui' }, { key: 'REJECTED', label: 'Ditolak' }, { key: 'ALL', label: 'Semua' }];

/**
 * Akses API Hermes "Aksi AI" (Owner, 12 Okt 2026): every AI tool call this app ever authorizes is recorded here —
 * approved immediately if the tool is within AGENTS.md §7.3's pre-approved list, or held PENDING for the Owner to
 * Approve/Reject if it's ever classified high-impact (AGENTS.md §7.5: Target, Proposed action, Data that will
 * change, Impact, Evidence/reason). No tool any agent is allowed today needs a decision — this page exists so the
 * review flow is ready and tested before one ever does (security audit, 12 Okt 2026).
 */
export function renderOwnerAiActions(host: HTMLElement, _app: AppContext): void {
  const listHost = h('div', { class: 'ce-stack' }, skeleton(3));
  const filters = h('div', { class: 'ce-pills', role: 'group', 'aria-label': 'Saring status' });
  let filter: (typeof FILTERS)[number]['key'] = 'PENDING';

  function openDecide(row: Proposal): void {
    const note = field({ name: 'note', label: 'Catatan keputusan', required: true, multiline: true, maxlength: 500, hint: 'Wajib diisi — alasan persetujuan atau penolakan.' });
    const approve = button('Setujui', { variant: 'primary', icon: 'check' });
    const reject = button('Tolak', { variant: 'danger', icon: 'cross' });
    const decide = (decision: 'APPROVE' | 'REJECT') => {
      note.setError(null);
      if (note.value().trim().length < 3) { note.setError('Tulis alasan keputusan (minimal 3 karakter).'); return; }
      void withBusy(decision === 'APPROVE' ? approve : reject, async () => {
        await post('admin/ai-actions/' + row.id + '/decide', { decision, note: note.value().trim() });
        toast(decision === 'APPROVE' ? 'Aksi AI disetujui.' : 'Aksi AI ditolak.', 'success');
        dialog.close();
        await load();
      }, (error) => toast(friendlyError(error), 'error'));
    };
    approve.addEventListener('click', () => decide('APPROVE'));
    reject.addEventListener('click', () => decide('REJECT'));
    const dialog = openDialog({
      title: row.agent_key + ' — ' + row.tool_key, variant: 'sheet',
      body: h('div', { class: 'ce-stack' },
        keyValues([
          ['Target', row.target_type + (row.target_id ? ' · ' + row.target_id : ' (tidak spesifik)')],
          ['Aksi yang diusulkan', row.proposed_action],
          ['Data yang akan berubah', h('pre', { class: 'ce-block', style: 'white-space: pre-wrap; padding: 12px; border-radius: 12px; background: var(--surface-section); font-size: var(--text-caption);' }, JSON.stringify(row.data_change, null, 2))],
          ['Dampak', row.impact],
          ['Bukti / alasan', row.evidence],
        ]),
        note.root),
      footer: h('div', { class: 'ce-sticky-action-row' }, reject, approve),
    });
  }

  function openReadOnly(row: Proposal): void {
    openDialog({
      title: row.agent_key + ' — ' + row.tool_key, variant: 'sheet',
      body: h('div', { class: 'ce-stack' },
        badge(STATUS[row.status].label, STATUS[row.status].tone),
        keyValues([
          ['Target', row.target_type + (row.target_id ? ' · ' + row.target_id : ' (tidak spesifik)')],
          ['Aksi yang diusulkan', row.proposed_action],
          ['Dampak', row.impact],
          ['Bukti / alasan', row.evidence],
          ...(row.decision_note ? [['Catatan keputusan', row.decision_note] as const] : []),
        ]),
        row.decided_at ? h('small', { class: 'ce-hint' }, 'Diputuskan ' + dateTime(row.decided_at)) : null),
    });
  }

  async function load(): Promise<void> {
    mount(filters, FILTERS.map((item) => h('button', { type: 'button', class: 'ce-pill', 'aria-pressed': String(item.key === filter), onClick: () => { filter = item.key; void load(); } }, item.label)));
    try {
      const { data } = await get<Proposal[]>('admin/ai-actions' + (filter === 'ALL' ? '' : '?status=' + filter));
      if (!data.length) { mount(listHost, emptyState('shield', 'Tidak ada aksi AI', filter === 'PENDING' ? 'Tidak ada aksi AI yang menunggu keputusan saat ini.' : 'Belum ada riwayat untuk saringan ini.')); return; }
      mount(listHost, dataTable(
        [{ label: 'Agent', title: true }, { label: 'Tool' }, { label: 'Aksi yang diusulkan' }, { label: 'Status' }, { label: 'Diajukan' }, { label: 'Aksi', action: true }],
        data.map((row) => [
          h('strong', null, row.agent_key),
          h('code', null, row.tool_key),
          h('span', { class: 'ce-truncate' }, row.proposed_action),
          badge(STATUS[row.status].label, STATUS[row.status].tone),
          dateTime(row.created_at),
          row.status === 'PENDING'
            ? button('Putuskan', { size: 'sm', variant: 'primary', icon: 'check', onClick: () => openDecide(row) })
            : button('Lihat', { size: 'sm', variant: 'ghost', icon: 'file', onClick: () => openReadOnly(row) }),
        ]),
      ));
    } catch (error) {
      mount(listHost, errorState(error instanceof Error ? error.message : 'Daftar aksi AI belum dapat dimuat.', () => { void load(); }));
    }
  }

  mount(host, h('div', { class: 'ce-stack' },
    pageHead('Aksi AI', 'Setiap aksi AI berisiko tinggi (AGENTS.md §7.4) berhenti di sini sampai disetujui — belum ada yang membutuhkannya hari ini, tapi alurnya sudah siap.'),
    card('Antrean aksi AI', h('div', { class: 'ce-stack' }, filters, listHost))));
  void load();
}
