export type AccessIdentity = {
  id?: string;
  guest: boolean;
  elevated_until?: string | null;
  roles?: { role: string; scope: string }[];
  permissions?: string[];
  permissions_version?: number | string;
  verification_level?: string;
};
type Row = Record<string, unknown>;
type Catalog = 'users' | 'roles' | 'permissions';
type Envelope = {
  data: unknown;
  meta?: { pagination?: { next_cursor: string | null; has_more: boolean } };
  error?: { code?: string; message?: string; details?: { field?: string }[] };
};
class AccessError extends Error {
  constructor(readonly status: number, readonly code: string) { super(code); }
}
const object = (value: unknown): Row => value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Row : {};
const scalar = (value: unknown): string => typeof value === 'string' || typeof value === 'number' ? String(value) : 'Tidak Tersedia';
const rows = (value: unknown): Row[] => Array.isArray(value) ? value.map(object) : [];
function node<K extends keyof HTMLElementTagNameMap>(tag: K, text = '', className = ''): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  element.textContent = text;
  element.className = className;
  return element;
}
function button(text: string, action: () => void, style = 'secondary'): HTMLButtonElement {
  const element = node('button', text, `button ${style}`);
  element.type = 'button'; element.addEventListener('click', action); return element;
}
function detail(parent: HTMLElement, label: string, value: unknown): void {
  parent.append(node('dt', label), node('dd', scalar(value)));
}
function errorText(error: unknown): string {
  if (!(error instanceof AccessError)) return 'Koneksi Terputus Atau Waktu Tunggu Habis. Coba Lagi Dengan Permintaan Yang Sama.';
  if (error.code === 'ELEVATION_REQUIRED' || error.code === 'VERIFICATION_REQUIRED') return 'Verifikasi Elevated Diperlukan. OTP Biasa Hanya VERIFIED; Halaman Ini Tidak Menyediakan Bypass Verifikasi.';
  if (error.code === 'APPROVAL_REQUIRED') return 'Persetujuan Masih Diperlukan. Tinjau Action Request Sebelum Perubahan Dapat Berlaku.';
  if (error.status === 401) return 'Sesi Berakhir. Masuk Kembali Untuk Melanjutkan.';
  if (error.status === 403) return 'Akses Ditolak (FORBIDDEN). Izin Dan Scope Ditentukan Oleh Server; Muat Ulang Profil Anda.';
  if (error.status === 404) return 'Data Tidak Ditemukan, Di Luar Scope, Atau Endpoint Belum Tersedia. Tidak Ada Data Pengganti.';
  if (error.status === 409) return `Konflik (${error.code}). Muat Ulang Data Dan Tinjau Status Request Sebelum Mengajukan Perubahan Lain.`;
  if (error.status === 400 || error.status === 422) return `Isian Atau State Tidak Valid (${error.code}). Periksa Target, Scope, Alasan, Dan Evidence.`;
  return `Permintaan Gagal (${error.code || error.status}). Coba Lagi Nanti.`;
}

// UI visibility is a convenience only. Every read, proposal and decision is authorized by the API.
export function createOwnerAccess(host: HTMLElement, getToken: () => string, expireSession: () => void) {
  let generation = 0;
  let identity: AccessIdentity | null = null;
  let uncertain = false;
  let writing = false;
  let identityKey = '';
  let previewRevision = 0;
  let pending: { path: string; method: string; payload: unknown; key: string } | null = null;
  const controllers = new Set<AbortController>();
  const catalogs: Record<Catalog, Row[]> = { users: [], roles: [], permissions: [] };
  const cursors: Record<Catalog, string | null> = { users: null, roles: null, permissions: null };
  const revisions: Record<Catalog, number> = { users: 0, roles: 0, permissions: 0 };
  const panels = new Map<Catalog, { list: HTMLElement; status: HTMLElement; more: HTMLButtonElement; load: HTMLButtonElement }>();
  const forms: HTMLFieldSetElement[] = [];
  let notice = node('div');
  let review = node('div');
  let reviewId = node('input');
  let userSelect = node('select');
  let roleSelect = node('select');
  let updateRoleSelect = node('select');
  let staffNotice = node('div');
  let staffPending: { payload: unknown; key: string } | null = null;
  let staffWriting = false;

  function reset(preservePending = false): void {
    generation++; previewRevision++; controllers.forEach(controller => controller.abort()); controllers.clear();
    identity = null; writing = false;
    if (!preservePending) { pending = null; identityKey = ''; }
    uncertain = pending !== null;
    staffPending = null; staffWriting = false;
    host.hidden = true; host.replaceChildren(); panels.clear(); forms.length = 0;
    for (const kind of ['users', 'roles', 'permissions'] as const) { catalogs[kind] = []; cursors[kind] = null; revisions[kind]++; }
  }
  async function request(path: string, method = 'GET', payload?: unknown, key?: string): Promise<Envelope> {
    const current = generation;
    const controller = new AbortController(); controllers.add(controller);
    const timeout = window.setTimeout(() => controller.abort(), 15000);
    const headers: Record<string, string> = { Accept: 'application/json', Authorization: `Bearer ${getToken()}`, 'X-Request-Id': crypto.randomUUID() };
    if (payload !== undefined) headers['Content-Type'] = 'application/json';
    if (key) headers['Idempotency-Key'] = key;
    try {
      const response = await fetch(`/api/v1/${path}`, { method, headers, ...(payload === undefined ? {} : { body: JSON.stringify(payload) }), signal: controller.signal, credentials: 'omit', cache: 'no-store', redirect: 'error' });
      if (current !== generation) throw new DOMException('Session Changed', 'AbortError');
      if (response.status === 401) { expireSession(); throw new AccessError(401, 'AUTH_REQUIRED'); }
      let result: Envelope;
      try { result = await response.json() as Envelope; } catch { throw new AccessError(502, 'INVALID_RESPONSE'); }
      if (current !== generation) throw new DOMException('Session Changed', 'AbortError');
      if (!response.ok || result.error) throw new AccessError(response.status, result.error?.code ?? 'REQUEST_FAILED');
      return result;
    } finally { window.clearTimeout(timeout); controllers.delete(controller); }
  }
  function isElevated(): boolean { return identity?.verification_level === 'ELEVATED' && Boolean(identity.elevated_until && Date.parse(identity.elevated_until) > Date.now()); }
  function lockForms(): void { forms.forEach(fieldset => { fieldset.disabled = writing || uncertain || staffWriting || Boolean(staffPending) || !isElevated(); }); }
  function message(text: string, style: 'loading' | 'error' | 'success', retry?: () => void): void {
    notice.className = `notice ${style}`; notice.hidden = false;
    notice.setAttribute('role', style === 'error' ? 'alert' : 'status');
    notice.replaceChildren(node('p', text));
    if (retry) notice.append(button('Coba Lagi — Request Yang Sama', retry));
  }
  function staffMessage(text: string, style: 'loading' | 'error' | 'success', retry?: () => void): void {
    staffNotice.className = `notice ${style}`; staffNotice.hidden = false;
    staffNotice.setAttribute('role', style === 'error' ? 'alert' : 'status');
    staffNotice.replaceChildren(node('p', text));
    if (retry) staffNotice.append(button('Coba Lagi — Permintaan Yang Sama', retry));
  }
  /** Direct staff creation (Owner alone, elevated session) — a separate, simpler path from the two-person
   * governance commands below. Retries an uncertain outcome (timeout/5xx/429) with the same Idempotency-Key
   * instead of risking a duplicate account. */
  async function submitStaffPending(): Promise<void> {
    if (staffWriting || !staffPending || !isElevated()) { lockForms(); return; }
    const operation = staffPending; const current = generation;
    staffWriting = true; lockForms(); staffMessage('Mengirim Permintaan…', 'loading');
    try {
      const result = await request('owner/staff-accounts', 'POST', operation.payload, operation.key);
      if (current !== generation) return;
      staffPending = null;
      const data = object(result.data);
      staffMessage(`Akun ${scalar(data.display_name)} Berhasil Dibuat Sebagai ${scalar(data.role)}. Muat ulang daftar Pengguna untuk melihatnya.`, 'success');
      void load('users');
    } catch (error) {
      if (current !== generation) return;
      const uncertain = !(error instanceof AccessError) || error.status >= 500 || error.status === 429;
      if (!uncertain) staffPending = null;
      staffMessage(`${errorText(error)}${uncertain ? ' Hasil Belum Pasti; Coba Lagi Dengan Permintaan Yang Sama, Jangan Buat Pengajuan Baru.' : ''}`, 'error', uncertain ? () => { void submitStaffPending(); } : undefined);
    } finally { if (current === generation) { staffWriting = false; lockForms(); } }
  }
  function fillSelect(select: HTMLSelectElement, items: Row[], label: (item: Row) => string): void {
    const previous = select.value;
    const placeholder = node('option', 'Pilih Dari Data API'); placeholder.value = '';
    select.replaceChildren(placeholder);
    for (const item of items) {
      if (typeof item.id !== 'string') continue;
      const option = node('option', label(item)); option.value = item.id; select.append(option);
    }
    select.value = previous;
  }
  function updateSelections(): void {
    fillSelect(userSelect, catalogs.users, item => `${scalar(item.display_name)} · ${scalar(item.id)}`);
    for (const select of [roleSelect, updateRoleSelect]) fillSelect(select, catalogs.roles, item => `${scalar(item.code)} · ${scalar(item.name)}`);
  }
  function tagList(parent: HTMLElement, label: string, values: string[]): void {
    parent.append(node('dt', label));
    const dd = node('dd', '', 'rbac-tags');
    if (!values.length) dd.append(node('span', 'Tidak Ada', 'rbac-tag rbac-tag-muted'));
    else for (const value of values) dd.append(node('span', value, 'rbac-tag'));
    parent.append(dd);
  }
  /** A permission registry entry needs only one compact line, not a full disclosure — the catalog can hold dozens. */
  function renderPermissionRow(item: Row): HTMLElement {
    return node('div', `${scalar(item.resource)} · ${scalar(item.action)} · ${scalar(item.scope)}`, 'rbac-line');
  }
  /** One collapsed summary line per record; the full detail only renders once the Owner expands it, so a catalog of
   * many roles/users stays scannable instead of dumping every field (and every permission key) down the page. */
  const STAFF_ROLE_CODES = ['OPS_ADMIN', 'HRD', 'FINANCE_ADMIN'];
  /** The name/email the Owner typed to narrow the Pengguna list (blank = everyone). */
  let userQuery = '';
  /** Whether this user currently holds an active, GLOBAL Ops Admin or Finance Admin assignment — the only accounts
   * whose status this panel may flip directly (Owner alone, elevated). Never Owner; Driver/Merchant/Customer keep
   * their own dedicated status flows elsewhere, with their own business rules. */
  function isEditableStaff(item: Row): boolean {
    return rows(item.role_assignments).some(a => STAFF_ROLE_CODES.includes(scalar(a.role_code)) && a.scope_type === 'GLOBAL' && a.status === 'ACTIVE' && !a.revoked_at);
  }
  /** Inline status editor for one Pengguna row — self-contained (its own busy/message state via closures), so
   * editing one row never touches another's, and it needs no idempotency dance: repeating the same status is harmless. */
  function staffStatusEditor(item: Row): HTMLElement {
    const currentStatus = scalar(item.status);
    const select = node('select');
    for (const [value, label] of [['ACTIVE', 'Aktif'], ['INACTIVE', 'Nonaktif']] as const) { const option = node('option', label); option.value = value; select.append(option); }
    select.value = currentStatus === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE';
    const reasonInput = node('textarea'); reasonInput.required = true; reasonInput.minLength = 3; reasonInput.maxLength = 300; reasonInput.rows = 2;
    const fieldset = node('fieldset'); fieldset.disabled = !isElevated();
    const statusNotice = node('div'); statusNotice.hidden = true; statusNotice.setAttribute('aria-live', 'polite');
    const submit = node('button', 'Simpan Status', 'button primary'); submit.type = 'submit';
    field(fieldset, 'Status Akun', select, `staff-status-${scalar(item.id)}`);
    field(fieldset, 'Alasan (Tercatat Di Audit)', reasonInput, `staff-status-reason-${scalar(item.id)}`);
    fieldset.append(submit, statusNotice);
    const form = node('form', '', 'rbac-form'); form.append(fieldset);
    let writing = false;
    form.addEventListener('submit', event => {
      event.preventDefault();
      if (writing || !isElevated()) return;
      if (!form.reportValidity()) return;
      if (select.value === currentStatus) { statusNotice.hidden = false; statusNotice.className = 'notice error'; statusNotice.textContent = 'Pilih Status Yang Berbeda Dari Status Saat Ini.'; return; }
      writing = true; fieldset.disabled = true; statusNotice.hidden = false; statusNotice.className = 'notice loading'; statusNotice.textContent = 'Menyimpan…';
      void request(`owner/staff-accounts/${encodeURIComponent(scalar(item.id))}/status`, 'PATCH', { status: select.value, reason: reasonInput.value.trim() }).then(() => {
        statusNotice.className = 'notice success'; statusNotice.textContent = 'Status Diperbarui. Muat Ulang Daftar Pengguna Untuk Melihat Perubahan.';
      }, error => { statusNotice.className = 'notice error'; statusNotice.textContent = errorText(error); }).finally(() => { writing = false; fieldset.disabled = !isElevated(); });
    });
    return form;
  }
  /** Whether this account is a Driver: only those can be designated admin on the same login (Owner decision, 20 Okt 2026). */
  function isDriver(item: Row): boolean {
    return rows(item.role_assignments).some(a => a.role_code === 'DRIVER' && a.status === 'ACTIVE' && !a.revoked_at);
  }
  /** Designate (or take back) an Ops/Finance Admin role on a Driver's own login — one account, both portals. */
  function driverAdminEditor(item: Row): HTMLElement {
    const select = node('select');
    for (const [value, label] of [['OPS_ADMIN', 'Ops Admin'], ['HRD', 'HRD'], ['FINANCE_ADMIN', 'Finance Admin']] as const) { const option = node('option', label); option.value = value; select.append(option); }
    const reasonInput = node('textarea'); reasonInput.required = true; reasonInput.minLength = 3; reasonInput.maxLength = 300; reasonInput.rows = 2;
    const fieldset = node('fieldset'); fieldset.disabled = !isElevated();
    const result = node('div'); result.hidden = true; result.setAttribute('aria-live', 'polite');
    const held = rows(item.role_assignments).filter(a => STAFF_ROLE_CODES.includes(scalar(a.role_code)) && a.scope_type === 'GLOBAL' && a.status === 'ACTIVE' && !a.revoked_at).map(a => scalar(a.role_code));
    fieldset.append(node('legend', `Admin Di Login Yang Sama${held.length ? ` — Saat Ini: ${held.join(', ')}` : ''}`));
    field(fieldset, 'Peran Admin', select, `driver-admin-role-${scalar(item.id)}`);
    field(fieldset, 'Alasan (Tercatat Di Audit)', reasonInput, `driver-admin-reason-${scalar(item.id)}`);
    const grant = node('button', 'Tambahkan Peran', 'button primary'); grant.type = 'button';
    const revoke = node('button', 'Cabut Peran', 'button secondary'); revoke.type = 'button';
    fieldset.append(grant, revoke, result);
    const form = node('form', '', 'rbac-form'); form.append(fieldset);
    let busy = false;
    const run = (method: 'POST' | 'DELETE'): void => {
      if (busy || !isElevated() || !form.reportValidity()) return;
      busy = true; fieldset.disabled = true; result.hidden = false; result.className = 'notice loading'; result.textContent = 'Menyimpan…';
      const id = encodeURIComponent(scalar(item.id));
      const call = method === 'POST' ? request(`owner/staff-accounts/${id}/roles`, 'POST', { role_code: select.value, reason: reasonInput.value.trim() }) : request(`owner/staff-accounts/${id}/roles/${encodeURIComponent(select.value)}`, 'DELETE', { reason: reasonInput.value.trim() });
      void call.then(() => { result.className = 'notice success'; result.textContent = method === 'POST' ? 'Peran Ditambahkan. Driver Ini Kini Bisa Masuk Portal Admin Dengan Akun Yang Sama.' : 'Peran Dicabut. Peran Driver Tidak Berubah.'; void load('users'); },
        error => { result.className = 'notice error'; result.textContent = errorText(error); }).finally(() => { busy = false; fieldset.disabled = !isElevated(); });
    };
    grant.addEventListener('click', () => run('POST')); revoke.addEventListener('click', () => run('DELETE'));
    return form;
  }
  function renderRow(kind: Catalog, item: Row): HTMLElement {
    if (kind === 'permissions') return renderPermissionRow(item);
    const details = node('details', '', 'rbac-record');
    const summary = node('summary');
    if (kind === 'users') {
      summary.append(node('span', scalar(item.display_name), 'rbac-summary-title'), node('span', `${scalar(item.user_type)} · ${scalar(item.status)}`, 'rbac-summary-meta'));
    } else {
      const count = Array.isArray(item.permission_keys) ? item.permission_keys.length : 0;
      summary.append(node('span', scalar(item.code), 'rbac-summary-title'), node('span', `${scalar(item.status)} · ${count} Permission`, 'rbac-summary-meta'));
    }
    details.append(summary);
    const list = node('dl'); detail(list, 'ID', item.id);
    if (kind === 'users') {
      detail(list, 'Versi Permission', item.permissions_version);
      for (const assignment of rows(item.role_assignments)) {
        detail(list, 'Role / Scope', `${scalar(assignment.role_code)} · ${scalar(assignment.scope_type)}${assignment.scope_id ? ` · ${scalar(assignment.scope_id)}` : ''}`);
        detail(list, 'Status Assignment', assignment.status);
        if (assignment.effective_from) detail(list, 'Berlaku Mulai', assignment.effective_from);
        if (assignment.effective_until) detail(list, 'Berlaku Sampai', assignment.effective_until);
        if (assignment.revoked_at) detail(list, 'Dicabut', assignment.revoked_at);
      }
    } else {
      detail(list, 'Nama', item.name);
      tagList(list, 'Permission', Array.isArray(item.permission_keys) ? item.permission_keys.map(scalar) : []);
    }
    details.append(list);
    if (kind === 'users' && isEditableStaff(item)) details.append(staffStatusEditor(item));
    if (kind === 'users' && isDriver(item)) details.append(driverAdminEditor(item));
    return details;
  }
  async function load(kind: Catalog, more = false): Promise<void> {
    const panel = panels.get(kind); if (!panel) return;
    const current = generation; const revision = ++revisions[kind];
    panel.load.disabled = true; panel.more.disabled = true;
    panel.list.setAttribute('aria-busy', 'true');
    panel.status.className = 'skeleton'; panel.status.textContent = 'Memuat Data Dari API…';
    panel.status.removeAttribute('role');
    if (!more) { catalogs[kind] = []; cursors[kind] = null; panel.more.hidden = true; panel.list.replaceChildren(); updateSelections(); }
    try {
      const cursor = more ? cursors[kind] : null;
      const result = await request(`owner/${kind}?limit=25${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}${kind === 'users' && userQuery ? `&q=${encodeURIComponent(userQuery)}` : ''}`);
      if (current !== generation || revision !== revisions[kind]) return;
      if (!Array.isArray(result.data)) throw new AccessError(502, 'INVALID_RESPONSE');
      const incoming = rows(result.data); catalogs[kind].push(...incoming);
      panel.list.append(...incoming.map(item => renderRow(kind, item)));
      panel.status.textContent = catalogs[kind].length ? `${catalogs[kind].length} Data Dimuat Dari API.` : 'Belum Ada Data Dalam Scope Ini. Gunakan Muat Ulang Untuk Memeriksa Kembali.';
      panel.status.className = 'muted';
      cursors[kind] = result.meta?.pagination?.next_cursor ?? null;
      panel.more.hidden = !result.meta?.pagination?.has_more || !cursors[kind]; updateSelections();
    } catch (error) {
      if (current !== generation || revision !== revisions[kind]) return;
      if (error instanceof AccessError && error.status === 403) {
        catalogs[kind] = []; cursors[kind] = null; panel.more.hidden = true; panel.list.replaceChildren(); updateSelections();
        previewRevision++; review.replaceChildren();
      }
      panel.status.className = 'field-error'; panel.status.setAttribute('role', 'alert');
      panel.status.replaceChildren(node('p', errorText(error)), button('Coba Lagi', () => { void load(kind, more && cursors[kind] !== null); }));
    } finally {
      if (current === generation && revision === revisions[kind]) { panel.load.disabled = false; panel.more.disabled = false; panel.list.removeAttribute('aria-busy'); }
    }
  }
  function field(parent: HTMLElement, labelText: string, input: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement, name: string): void {
    input.id = `rbac-${name}`; input.name = name;
    const label = node('label', labelText); label.htmlFor = input.id;
    parent.append(label, input);
  }
  function reasonField(parent: HTMLElement, name: string): HTMLTextAreaElement {
    const input = node('textarea'); input.required = true; input.minLength = 3; input.maxLength = 500; input.rows = 3;
    field(parent, 'Alasan Perubahan / Keputusan', input, name); return input;
  }
  function form(title: string): { form: HTMLFormElement; fields: HTMLFieldSetElement } {
    const element = node('form', '', 'rbac-form'); const fields = node('fieldset');
    fields.append(node('legend', title)); element.append(fields); forms.push(fields); return { form: element, fields };
  }
  async function command(path: string, method: string, payload: unknown): Promise<void> {
    if (writing || pending || !isElevated()) { lockForms(); return; }
    pending = { path, method, payload, key: crypto.randomUUID() };
    await retryPending();
  }
  async function retryPending(): Promise<void> {
    if (writing || !pending || !isElevated()) { lockForms(); return; }
    const operation = pending; const current = generation;
    previewRevision++; writing = true; uncertain = true; lockForms(); message('Mengirim Permintaan…', 'loading');
    try {
      const result = await request(operation.path, operation.method, operation.payload, operation.key);
      if (current !== generation) return;
      pending = null; uncertain = false;
      const data = object(result.data); renderReview(data);
      if (typeof data.action_request_id === 'string') reviewId.value = data.action_request_id;
      message(data.status === 'PENDING_APPROVAL' ? 'Menunggu Persetujuan (PENDING_APPROVAL). Proposal Tersimpan; Akses Belum Berubah.' : `Server Mengembalikan Status: ${scalar(data.status)}. Muat ulang profil dan daftar untuk melihat hak akses terbaru.`, 'success');
    } catch (error) {
      if (current !== generation) return;
      uncertain = !(error instanceof AccessError) || error.status >= 500 || error.status === 429;
      if (!uncertain) pending = null;
      message(`${errorText(error)}${uncertain ? ' Hasil Belum Pasti Atau Dibatasi; Pengajuan Baru Dikunci. Retry Menggunakan Idempotency-Key Yang Sama, Termasuk Setelah Muat Ulang Profil.' : ''}`, 'error', uncertain ? () => { void retryPending(); } : undefined);
    } finally { if (current === generation) { writing = false; lockForms(); } }
  }
  function renderReview(data: Row): void {
    review.replaceChildren();
    const details = node('dl');
    for (const [key, label] of [['action_request_id', 'Request ID'], ['action_key', 'Usulan Aksi'], ['status', 'Status'], ['risk_level', 'Dampak / Risiko'], ['required_approver_role', 'Approver'], ['permissions_version', 'Versi Permission'], ['expires_at', 'Kedaluwarsa'], ['reason', 'Alasan']] as const) detail(details, label, data[key]);
    review.append(details);
    // These are server-redacted governance preview fields, rendered only as text, never markup.
    for (const [key, label] of [['target', 'Target'], ['current_state_snapshot', 'Data Saat Ini'], ['proposed_changes', 'Data Yang Diusulkan'], ['evidence_refs', 'Referensi Evidence']] as const) {
      review.append(node('h4', label), node('pre', data[key] === undefined ? 'Tidak Tersedia' : JSON.stringify(data[key], null, 2)));
    }
    if (data.status !== 'PENDING_APPROVAL' || typeof data.action_request_id !== 'string') return;
    const requestId = data.action_request_id;
    const decision = form('Keputusan Owner');
    const reason = reasonField(decision.fields, 'decision-reason');
    const evidence = node('textarea'); evidence.rows = 2; evidence.readOnly = true;
    const serverEvidence = Array.isArray(data.evidence_refs) ? data.evidence_refs.filter((item): item is string => typeof item === 'string') : [];
    evidence.value = serverEvidence.join(', ');
    field(decision.fields, 'Evidence Audit Dari Preview API (Read-only)', evidence, 'decision-evidence');
    const errors = node('p', '', 'field-error'); errors.setAttribute('role', 'alert'); decision.fields.append(errors);
    for (const action of ['approve', 'reject'] as const) {
      decision.fields.append(button(action === 'approve' ? 'Setujui & Jalankan' : 'Tolak Usulan', () => {
        if (!decision.form.reportValidity()) return;
        const refs = evidence.value.split(',').map(item => item.trim()).filter(Boolean);
        if ((action === 'approve' && !refs.length) || refs.some(ref => !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(ref))) {
          errors.textContent = 'Gunakan UUID Evidence Yang Valid; Approve Membutuhkan Minimal Satu Evidence.'; evidence.setAttribute('aria-invalid', 'true'); evidence.focus(); return;
        }
        evidence.removeAttribute('aria-invalid'); errors.textContent = '';
        if (!window.confirm(`${action === 'approve' ? 'Setujui Dan Jalankan' : 'Tolak'} Request ${requestId}? Server Akan Memvalidasi Ulang Izin, Scope, Evidence, Dan State.`)) return;
        void command(`ai/action-requests/${encodeURIComponent(requestId)}/${action}`, 'POST', { reason: reason.value.trim(), evidence_refs: refs });
      }, action === 'approve' ? 'primary' : 'danger'));
    }
    decision.form.addEventListener('submit', event => event.preventDefault()); review.append(decision.form); lockForms();
  }
  async function lookup(id: string): Promise<void> {
    if (!id || writing || uncertain) return;
    const current = generation; const revision = ++previewRevision;
    review.replaceChildren(node('p', 'Memuat Preview Persetujuan…', 'skeleton'));
    try {
      const result = await request(`ai/action-requests/${encodeURIComponent(id)}`);
      if (current !== generation || revision !== previewRevision) return;
      renderReview(object(result.data));
    } catch (error) {
      if (current !== generation || revision !== previewRevision) return;
      review.replaceChildren(node('p', errorText(error), 'field-error'), button('Coba Lagi', () => { void lookup(id); }));
    }
  }
  function setIdentity(data: AccessIdentity): void {
    const nextIdentityKey = data.id ? `${getToken()}\n${data.id}` : '';
    reset(Boolean(nextIdentityKey && nextIdentityKey === identityKey));
    identityKey = nextIdentityKey;
    const canView = !data.guest && (data.roles?.some(role => role.role === 'OWNER' && role.scope.toUpperCase() === 'GLOBAL') || data.permissions?.some(permission => ['owner.users.manage', 'owner.roles.manage', 'owner.permissions.manage'].includes(permission)));
    if (!canView) return;
    identity = data; host.hidden = false; host.className = 'card rbac'; host.setAttribute('aria-labelledby', 'rbac-title');
    const title = node('h2', 'Akses Owner'); title.id = 'rbac-title';
    host.append(node('span', 'GOVERNANCE · RBAC', 'eyebrow'), title, node('p', 'Kelola Usulan Akses Melalui API. Tampilan Ini Bukan Otorisasi: Server Selalu Memvalidasi Role, Permission, Scope, Approval, Dan Audit.', 'muted'));
    const context = node('dl'); detail(context, 'Versi Permission Sesi', data.permissions_version); detail(context, 'Verifikasi Sesi', data.verification_level); host.append(context);
    if (!isElevated()) host.append(node('p', 'Verifikasi Elevated Diperlukan Untuk Proposal Dan Keputusan. Gunakan Verifikasi Tambahan Owner Pada Bagian Profil, Lalu Muat Ulang Profil Dari API. Formulir Tetap Dikunci Sampai /Me Mengonfirmasi Sesi Elevated Yang Belum Kedaluwarsa.', 'guest-note'));

    // Direct staff onboarding (Owner decision, 29 Sep 2026): the two-person governance below needs a SECOND Owner
    // to approve, which a single-Owner deployment can never satisfy. This path is Owner alone, elevated session
    // required, restricted to OPS_ADMIN/FINANCE_ADMIN only — never OWNER, and never routed through ai_action_requests.
    const addStaff = form('Tambah Akun Ops Admin / Finance Admin (Langsung, Tanpa Persetujuan Owner Lain)');
    addStaff.fields.append(node('p', 'Dibuat Langsung Begitu Dikirim. Hanya Untuk Peran Ops Admin Dan Finance Admin.', 'muted'));
    const staffName = node('input'); staffName.required = true; staffName.maxLength = 120;
    field(addStaff.fields, 'Nama Lengkap', staffName, 'staff-name');
    const staffPhone = node('input'); staffPhone.type = 'tel'; staffPhone.required = true; staffPhone.maxLength = 30; staffPhone.placeholder = 'Contoh: 081234567890';
    field(addStaff.fields, 'Nomor WhatsApp', staffPhone, 'staff-phone');
    const staffEmail = node('input'); staffEmail.type = 'email'; staffEmail.required = true; staffEmail.maxLength = 200; staffEmail.placeholder = 'nama@contoh.com';
    field(addStaff.fields, 'Email (Dipakai Untuk Masuk Dengan Google)', staffEmail, 'staff-email');
    const staffRole = node('select'); staffRole.required = true;
    for (const [value, label] of [['OPS_ADMIN', 'Ops Admin'], ['HRD', 'HRD'], ['FINANCE_ADMIN', 'Finance Admin']] as const) { const option = node('option', label); option.value = value; staffRole.append(option); }
    field(addStaff.fields, 'Peran', staffRole, 'staff-role');
    staffNotice = node('div'); staffNotice.hidden = true; staffNotice.setAttribute('aria-live', 'polite'); addStaff.fields.append(staffNotice);
    const staffSubmit = node('button', 'Buat Akun', 'button primary'); staffSubmit.type = 'submit'; addStaff.fields.append(staffSubmit);
    addStaff.form.addEventListener('submit', event => {
      event.preventDefault();
      if (staffWriting || staffPending || !isElevated()) { lockForms(); return; }
      if (!addStaff.form.reportValidity()) return;
      staffPending = { payload: { display_name: staffName.value.trim(), whatsapp_number: staffPhone.value.trim(), email: staffEmail.value.trim(), role_code: staffRole.value }, key: crypto.randomUUID() };
      void submitStaffPending().then(() => { if (!staffPending) { staffName.value = ''; staffPhone.value = ''; staffEmail.value = ''; } });
    });
    host.append(addStaff.form);

    const catalogGrid = node('div', '', 'rbac-catalogs');
    for (const [kind, label] of [['users', 'Pengguna'], ['roles', 'Role'], ['permissions', 'Permission (Read-only)']] as const) {
      const section = node('section', '', 'rbac-catalog'); const list = node('div', '', 'records'); const status = node('div'); status.setAttribute('aria-live', 'polite');
      const loadButton = button('Muat Ulang', () => { void load(kind); }); loadButton.setAttribute('aria-label', `Muat ulang ${label}`);
      const more = button('Muat Berikutnya', () => { void load(kind, true); }); more.hidden = true;
      if (kind === 'users') {
        const searchBox = node('input'); searchBox.type = 'search'; searchBox.maxLength = 80; searchBox.placeholder = 'Cari Nama Atau Email Pengguna';
        searchBox.setAttribute('aria-label', 'Cari pengguna');
        searchBox.addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); userQuery = searchBox.value.trim(); void load('users'); } });
        searchBox.addEventListener('search', () => { userQuery = searchBox.value.trim(); void load('users'); });
        section.append(node('h3', label), searchBox, loadButton, status, list, more);
      } else section.append(node('h3', label), loadButton, status, list, more);
      panels.set(kind, { list, status, more, load: loadButton }); catalogGrid.append(section);
    }
    host.append(catalogGrid);
    notice = node('div'); notice.hidden = true; notice.setAttribute('aria-live', 'polite'); host.append(notice);
    const assignment = form('Usulan Assignment Role');
    userSelect = node('select'); userSelect.required = true; roleSelect = node('select'); roleSelect.required = true;
    field(assignment.fields, 'Pengguna (Dari Halaman Daftar Yang Dimuat)', userSelect, 'assignment-user');
    field(assignment.fields, 'Role (Dari Halaman Daftar Yang Dimuat)', roleSelect, 'assignment-role');
    const operation = node('select');
    for (const [value, label] of [['GRANT', 'Berikan Role'], ['REVOKE', 'Cabut Role']] as const) { const option = node('option', label); option.value = value; operation.append(option); }
    field(assignment.fields, 'Operasi', operation, 'assignment-operation');
    const scope = node('select'); for (const value of ['GLOBAL', 'SELF']) { const option = node('option', value); option.value = value; scope.append(option); }
    field(assignment.fields, 'Scope (Akan Divalidasi Oleh Server)', scope, 'assignment-scope');
    const scopeId = node('input'); scopeId.maxLength = 36;
    field(assignment.fields, 'Scope ID (Opsional, Sesuai Target Yang Sah)', scopeId, 'assignment-scope-id');
    const reason = reasonField(assignment.fields, 'assignment-reason');
    const send = node('button', 'Ajukan — Belum Mengubah Akses', 'button primary'); send.type = 'submit'; assignment.fields.append(send);
    assignment.form.addEventListener('submit', event => {
      event.preventDefault(); if (writing || uncertain || !isElevated()) { lockForms(); return; }
      void command(`owner/users/${encodeURIComponent(userSelect.value)}/roles`, 'POST', { operation: operation.value, role_id: roleSelect.value, scope_type: scope.value, ...(scopeId.value.trim() ? { scope_id: scopeId.value.trim() } : {}), reason: reason.value.trim() });
    });
    const roleUpdate = form('Usulan Perubahan Nama Role');
    updateRoleSelect = node('select'); updateRoleSelect.required = true;
    field(roleUpdate.fields, 'Role', updateRoleSelect, 'update-role');
    const name = node('input'); name.required = true; name.maxLength = 120; field(roleUpdate.fields, 'Nama Baru', name, 'role-name');
    const roleReason = reasonField(roleUpdate.fields, 'role-reason');
    const saveRole = node('button', 'Ajukan Perubahan Nama', 'button primary'); saveRole.type = 'submit'; roleUpdate.fields.append(saveRole);
    roleUpdate.form.addEventListener('submit', event => {
      event.preventDefault(); if (writing || uncertain || !isElevated()) { lockForms(); return; }
      void command(`owner/roles/${encodeURIComponent(updateRoleSelect.value)}`, 'PATCH', { name: name.value.trim(), reason: roleReason.value.trim() });
    });
    host.append(assignment.form, roleUpdate.form, node('p', 'Permission Registry Ditampilkan Read-only. API Yang Tersedia Hanya Mendukung Perubahan Nama Role, Bukan Perubahan Daftar Permission. Tidak Ada Role Switch Atau Pemberian Akses Lokal.', 'footnote'));
    const reviewSection = node('section', '', 'rbac-review'); reviewSection.append(node('h3', 'Tinjau Persetujuan'));
    reviewSection.append(node('p', 'Cari Action Request Berdasarkan ID. Endpoint Daftar Persetujuan Belum Tersedia; Tidak Ada Daftar Buatan.', 'muted'));
    const search = node('form'); reviewId = node('input'); reviewId.required = true; reviewId.maxLength = 100;
    field(search, 'Action Request ID', reviewId, 'review-id'); const searchButton = node('button', 'Muat Preview Dari API', 'button secondary'); searchButton.type = 'submit'; search.append(searchButton);
    reviewId.addEventListener('input', () => { previewRevision++; review.replaceChildren(); });
    search.addEventListener('submit', event => { event.preventDefault(); void lookup(reviewId.value.trim()); });
    review = node('div'); review.setAttribute('aria-live', 'polite'); reviewSection.append(search, review); host.append(reviewSection);
    if (pending) message('Permintaan Sebelumnya Belum Dipastikan. Pengajuan Baru Tetap Dikunci; Retry Memakai Payload Dan Idempotency-Key Yang Sama. Verifikasi Tambahan Harus Aktif Untuk Retry.', 'error', () => { void retryPending(); });
    lockForms(); for (const kind of ['users', 'roles', 'permissions'] as const) void load(kind);
  }
  return { reset, setIdentity };
}
