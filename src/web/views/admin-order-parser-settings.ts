import { get, put } from '../ui/api.js';
import { badge, field, button, card, dataTable, toast, withBusy } from '../ui/components.js';
import { dateTime } from '../ui/format.js';
import { h, mount } from '../ui/dom.js';
type EvaluationLog = { id: string; request_id: string; created_at: string; model: string; status: string; error_code: string | null; evaluation: { provider: string | null; endpoint: string | null; requested_model: string; response_model: string | null; underlying_model: string | null; status: string; execution: string; latency_ms: number; usage: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number } | null } | null };
type Settings = { two_stage: boolean; endpoint: string; combo: string; key_saved: boolean; ai_ready: boolean; setup_reason: string };
const RESULT: Record<string, { label: string; tone: 'success' | 'danger' | 'warning' | 'neutral' }> = {
  success: { label: 'Sukses', tone: 'success' }, OK: { label: 'Sukses', tone: 'success' }, error: { label: 'Error', tone: 'danger' }, ERROR: { label: 'Error', tone: 'danger' },
  timeout: { label: 'Timeout', tone: 'warning' }, local: { label: 'Lokal', tone: 'neutral' }, disabled: { label: 'AI Nonaktif', tone: 'neutral' },
};

export async function orderParserTab(host: HTMLElement): Promise<void> {
  const { data } = await get<Settings>('admin/settings/order-parser');
  const mode = field({ name: 'two_stage', label: 'Parser Order', options: [{ value: 'false', label: 'Legacy (Rollback)' }, { value: 'true', label: 'Eksperimen: Lokal Langsung + AI Setelah Setup' }] }); mode.input.value = String(data.two_stage);
  const endpoint = field({ name: 'endpoint', label: 'API Base KelontongAI (Hanya https://api.kelontongai.id/v1)', maxlength: 200 }); endpoint.input.value = data.endpoint;
  const combo = field({ name: 'combo', label: 'Identifier Combo EXACT Dari Owner', maxlength: 160 }); combo.input.value = data.combo;
  const key = field({ name: 'api_key', label: data.key_saved ? 'API Key Tersimpan (Masked). Kosong = Pertahankan.' : 'API Key Belum Disimpan', type: 'password', maxlength: 500 }); key.input.setAttribute('autocomplete', 'new-password');
  const clear = field({ name: 'clear_key', label: 'Kredensial', options: [{ value: 'false', label: 'Pertahankan / Ganti Dengan Input Baru' }, { value: 'true', label: 'Hapus Key Tersimpan' }] });
  const save = button('Simpan Pengaturan Parser', { onClick: () => { void withBusy(save, async () => {
    await put('admin/settings/order-parser', { two_stage: mode.value() === 'true', endpoint: endpoint.value(), combo: combo.value(), ...(key.value() ? { api_key: key.value() } : {}), clear_key: clear.value() === 'true' });
    key.input.value = ''; toast('Pengaturan Parser Disimpan.', 'success'); await orderParserTab(host);
  }); } });
  const logHost = h('div', { 'aria-live': 'polite' });
  const filter = field({ name: 'log_status', label: 'Filter Evaluasi', options: [{ value: '', label: 'Semua' }, { value: 'success', label: 'Sukses' }, { value: 'error', label: 'Error' }, { value: 'timeout', label: 'Timeout' }, { value: 'local', label: 'Lokal — Tanpa Provider' }, { value: 'disabled', label: 'AI Nonaktif — Tanpa Provider' }] });
  const requestFilter = field({ name: 'log_request_id', label: 'Request ID (Persis)' });
  async function loadLogs(): Promise<void> {
    const query = new URLSearchParams({ limit: '50' });
    if (filter.input.value) query.set('status', filter.input.value);
    if (requestFilter.input.value.trim()) query.set('request_id', requestFilter.input.value.trim());
    const { data: logs } = await get<EvaluationLog[]>('admin/settings/order-parser/logs?' + query);
    // The endpoint is one per app and is shown in the form above; a request id is long, so only the desktop table carries it.
    mount(logHost, logs.length ? dataTable([{ label: 'Waktu', title: true }, { label: 'Hasil' }, { label: 'Model' }, { label: 'Token' }, { label: 'Latensi', num: true, phone: 'value' }, { label: 'Request ID', phone: 'hide' }],
      logs.map((log) => {
        const e = log.evaluation;
        const outcome = e && (e.execution === 'local' || e.execution === 'disabled') ? e.execution : e?.status ?? log.status;
        const result = RESULT[outcome] ?? { label: outcome, tone: 'neutral' as const };
        const reported = [e?.response_model, e?.underlying_model].filter((name): name is string => Boolean(name) && name !== e?.requested_model);
        return [
          dateTime(log.created_at),
          h('div', null, badge(result.label, result.tone), log.error_code ? h('div', { class: 'ce-muted' }, log.error_code) : null),
          h('div', null, h('div', null, e?.requested_model ?? log.model), reported.length ? h('div', { class: 'ce-muted' }, 'Dilaporkan: ' + reported.join(' · ')) : null),
          e?.usage ? h('div', null, (e.usage.total_tokens ?? '—') + ' Token', h('div', { class: 'ce-muted' }, 'Input ' + (e.usage.prompt_tokens ?? '—') + ' · Output ' + (e.usage.completion_tokens ?? '—'))) : '—',
          e ? e.latency_ms + ' ms' : '—',
          h('span', { class: 'ce-cell-clip', title: log.request_id }, log.request_id),
        ];
      })) : h('p', { class: 'ce-muted ce-keep' }, 'Belum Ada Log Sesuai Filter.'));
  }
  const refresh = button('Muat Log Evaluasi', { onClick: () => withBusy(refresh, loadLogs) });
  mount(host, card('Eksperimen Parser Order (Reversible)', [h('p', { role: 'status' }, data.setup_reason), mode.root, endpoint.root, combo.root, key.root, clear.root, save]),
    card('Evaluasi Per Request (Owner)', [h('p', { class: 'ce-muted ce-desc-hide' }, '50 Request Terbaru Sesuai Filter. Tidak Menyimpan Teks WhatsApp, Identitas Pelanggan, Atau Kredensial. Model Dasar Hanya Ditampilkan Bila Diungkapkan Provider.'), filter.root, requestFilter.root, refresh, logHost]));
  await loadLogs();
}
