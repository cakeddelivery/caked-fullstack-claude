import { get, put } from '../ui/api.js';
import { field, button, card, toast, withBusy } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
type EvaluationLog = { id: string; request_id: string; created_at: string; model: string; status: string; error_code: string | null; evaluation: { provider: string | null; endpoint: string | null; requested_model: string; response_model: string | null; underlying_model: string | null; status: string; execution: string; latency_ms: number; usage: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number } | null } | null };
type Settings = { two_stage: boolean; endpoint: string; combo: string; key_saved: boolean; ai_ready: boolean; setup_reason: string };
export async function orderParserTab(host: HTMLElement): Promise<void> {
  const { data } = await get<Settings>('admin/settings/order-parser');
  const mode = field({ name: 'two_stage', label: 'Parser order', options: [{ value: 'false', label: 'Legacy (rollback)' }, { value: 'true', label: 'Eksperimen: lokal langsung + AI setelah setup' }] }); mode.input.value = String(data.two_stage);
  const endpoint = field({ name: 'endpoint', label: 'API base KelontongAI (hanya https://api.kelontongai.id/v1)', maxlength: 200 }); endpoint.input.value = data.endpoint;
  const combo = field({ name: 'combo', label: 'Identifier combo EXACT dari Owner', maxlength: 160 }); combo.input.value = data.combo;
  const key = field({ name: 'api_key', label: data.key_saved ? 'API key tersimpan (masked). Kosong = pertahankan.' : 'API key belum disimpan', type: 'password', maxlength: 500 }); key.input.setAttribute('autocomplete', 'new-password');
  const clear = field({ name: 'clear_key', label: 'Kredensial', options: [{ value: 'false', label: 'Pertahankan / ganti dengan input baru' }, { value: 'true', label: 'Hapus key tersimpan' }] });
  const save = button('Simpan pengaturan parser', { onClick: () => { void withBusy(save, async () => {
    await put('admin/settings/order-parser', { two_stage: mode.value() === 'true', endpoint: endpoint.value(), combo: combo.value(), ...(key.value() ? { api_key: key.value() } : {}), clear_key: clear.value() === 'true' });
    key.input.value = ''; toast('Pengaturan parser disimpan.', 'success'); await orderParserTab(host);
  }); } });
  const logHost = h('div', { 'aria-live': 'polite' });
  const filter = field({ name: 'log_status', label: 'Filter evaluasi', options: [{ value: '', label: 'Semua' }, { value: 'success', label: 'Sukses' }, { value: 'error', label: 'Error' }, { value: 'timeout', label: 'Timeout' }, { value: 'local', label: 'Lokal — tanpa provider' }, { value: 'disabled', label: 'AI nonaktif — tanpa provider' }] });
  const requestFilter = field({ name: 'log_request_id', label: 'Request ID (persis)' });
  async function loadLogs(): Promise<void> {
    const query = new URLSearchParams({ limit: '50' });
    if (filter.input.value) query.set('status', filter.input.value);
    if (requestFilter.input.value.trim()) query.set('request_id', requestFilter.input.value.trim());
    const { data: logs } = await get<EvaluationLog[]>('admin/settings/order-parser/logs?' + query);
    mount(logHost, logs.length ? h('div', { class: 'ce-table-wrap' }, h('table', { class: 'ce-table' },
      h('thead', {}, h('tr', {}, ...['Waktu / Request ID', 'Provider / Endpoint', 'Diminta / Dilaporkan', 'Model dasar', 'Status / Latensi', 'Token aktual'].map(label => h('th', {}, label)))),
      h('tbody', {}, ...logs.map(log => {
        const e = log.evaluation;
        return h('tr', {}, h('td', {}, new Date(log.created_at).toLocaleString('id-ID'), h('code', {}, log.request_id)),
          h('td', {}, e?.provider ?? '—', h('small', {}, e?.endpoint ?? 'Tanpa endpoint tercatat')),
          h('td', {}, e?.requested_model ?? log.model, h('small', {}, e?.response_model ?? 'Tidak dilaporkan')),
          h('td', {}, e?.underlying_model ?? 'Tidak diungkapkan (not_disclosed)'),
          h('td', {}, e ? `${e.status} · ${e.execution} · ${e.latency_ms} ms` : `${log.status} · metadata lama`, h('small', {}, log.error_code ?? '')),
          h('td', {}, e?.usage ? `input ${e.usage.prompt_tokens ?? '—'} / output ${e.usage.completion_tokens ?? '—'} / total ${e.usage.total_tokens ?? '—'}` : 'Tidak dilaporkan'));
      })))) : h('p', {}, 'Belum ada log sesuai filter.'));
  }
  const refresh = button('Muat log evaluasi', { onClick: () => withBusy(refresh, loadLogs) });
  mount(host, card('Eksperimen parser order (reversible)', [h('p', { role: 'status' }, data.setup_reason), mode.root, endpoint.root, combo.root, key.root, clear.root, save]),
    card('Evaluasi per request (Owner)', [h('p', {}, '50 request terbaru sesuai filter. Tidak menyimpan teks WhatsApp, identitas pelanggan, atau kredensial. Model dasar hanya ditampilkan bila diungkapkan provider; nama combo bukan bukti model dasar.'), filter.root, requestFilter.root, refresh, logHost]));
  await loadLogs();
}
