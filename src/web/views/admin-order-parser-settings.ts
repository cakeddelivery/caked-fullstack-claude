import { get, put } from '../ui/api.js';
import { field, button, card, toast, withBusy } from '../ui/components.js';
import { h, mount } from '../ui/dom.js';
type Settings = { two_stage: boolean; endpoint: string; combo: string; key_saved: boolean; ai_ready: boolean; setup_reason: string };
export async function orderParserTab(host: HTMLElement): Promise<void> {
  const { data } = await get<Settings>('admin/settings/order-parser');
  const mode = field({ name: 'two_stage', label: 'Parser order', options: [{ value: 'false', label: 'Legacy (rollback)' }, { value: 'true', label: 'Eksperimen: lokal langsung + AI setelah setup' }] }); mode.input.value = String(data.two_stage);
  const endpoint = field({ name: 'endpoint', label: 'Endpoint KelontongAI', maxlength: 200 }); endpoint.input.value = data.endpoint; endpoint.input.setAttribute('readonly', '');
  const combo = field({ name: 'combo', label: 'Identifier combo EXACT dari Owner', maxlength: 160 }); combo.input.value = data.combo;
  const key = field({ name: 'api_key', label: data.key_saved ? 'API key tersimpan (masked). Kosong = pertahankan.' : 'API key belum disimpan', type: 'password', maxlength: 500 }); key.input.setAttribute('autocomplete', 'new-password');
  const clear = field({ name: 'clear_key', label: 'Kredensial', options: [{ value: 'false', label: 'Pertahankan / ganti dengan input baru' }, { value: 'true', label: 'Hapus key tersimpan' }] });
  const save = button('Simpan pengaturan parser', { onClick: () => { void withBusy(save, async () => {
    await put('admin/settings/order-parser', { two_stage: mode.value() === 'true', endpoint: endpoint.value(), combo: combo.value(), ...(key.value() ? { api_key: key.value() } : {}), clear_key: clear.value() === 'true' });
    key.input.value = ''; toast('Pengaturan disimpan. AI tetap nonaktif hingga dokumentasi combo tersedia.', 'success'); await orderParserTab(host);
  }); } });
  mount(host, card('Eksperimen parser order (reversible)', [h('p', { role: 'status' }, data.setup_reason), mode.root, endpoint.root, combo.root, key.root, clear.root, save]));
}
