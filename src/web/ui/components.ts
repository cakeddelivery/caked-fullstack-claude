import { ApiError, SERVICE_BACK_EVENT } from './api.js';
import { applyValues, clearDraft, collectValues, isDirty, loadDraft, saveDraft } from './drafts.js';
import { h, type Child } from './dom.js';
import { icon, type IconName } from './icons.js';
import { looksLikeMoney, numberStepper } from './number-stepper.js';

export type Tone = 'success' | 'warning' | 'danger' | 'info' | 'neutral' | 'brand';

const TONE_ICON: Record<Tone, IconName> = { success: 'check', warning: 'alert', danger: 'cross', info: 'bell', neutral: 'more', brand: 'star' };

/** Status is always color + icon + label, never color alone. */
export function badge(label: string, tone: Tone, iconName?: IconName): HTMLElement {
  return h('span', { class: 'ce-badge ce-tone-' + tone }, icon(iconName ?? TONE_ICON[tone], { size: 14 }), label);
}

type ButtonOptions = { variant?: 'primary' | 'secondary' | 'ghost' | 'danger'; icon?: IconName; type?: 'button' | 'submit'; full?: boolean; large?: boolean; size?: 'sm'; onClick?: (event: MouseEvent, button: HTMLButtonElement) => void; label?: string };

export function button(content: Child, options: ButtonOptions = {}): HTMLButtonElement {
  const node = h(
    'button',
    {
      type: options.type ?? 'button',
      class: ['ce-btn', 'ce-btn-' + (options.variant ?? 'secondary'), options.full ? 'ce-btn-full' : '', options.large ? 'ce-btn-lg' : '', options.size === 'sm' ? 'ce-btn-sm' : ''].filter(Boolean).join(' '),
      'aria-label': options.label,
    },
    options.icon ? icon(options.icon, { size: 18 }) : null,
    typeof content === 'string' ? content : h('span', null, content),
  );
  if (options.onClick) node.addEventListener('click', (event) => options.onClick?.(event, node));
  return node;
}

// ---- Feedback ---------------------------------------------------------------------------

let toastHost: HTMLElement | null = null;
export function toast(message: string, kind: 'success' | 'error' | 'info' = 'info'): void {
  if (!toastHost) {
    toastHost = h('div', { class: 'ce-toasts', 'aria-live': 'polite', 'aria-atomic': 'false' });
    // A modal <dialog> sits in the top layer above any z-index, so the host joins the top layer too or toasts raised from inside a dialog stay hidden.
    toastHost.setAttribute('popover', 'manual');
    document.body.appendChild(toastHost);
  }
  // Re-shown on every toast: the top layer stacks in opening order, so a dialog opened after the host was first
  // shown would otherwise sit on top of it. While a dialog is open the toasts move to the top edge, clear of its buttons.
  try { toastHost.hidePopover(); } catch { /* not shown yet */ }
  try { toastHost.showPopover(); } catch { /* popover unsupported: z-index still applies outside dialogs */ }
  toastHost.classList.toggle('is-over-dialog', Boolean(document.querySelector('dialog[open]')));
  // The same message already on screen is not stacked again (a repeated tap used to pile up identical toasts).
  if (Array.from(toastHost.children).some((child) => !child.classList.contains('is-leaving') && child.textContent === message)) return;
  const tone: Tone = kind === 'success' ? 'success' : kind === 'error' ? 'danger' : 'info';
  const node = h('div', { class: 'ce-toast ce-tone-' + tone, role: kind === 'error' ? 'alert' : 'status' }, icon(TONE_ICON[tone], { size: 18 }), h('span', null, message));
  toastHost.appendChild(node);
  const lifetime = kind === 'error' ? 8000 : 4500;
  window.setTimeout(() => node.classList.add('is-leaving'), lifetime - 220);
  window.setTimeout(() => node.remove(), lifetime);
}

/** Runs an async action with a busy button and turns failures into a contextual toast. */
export async function withBusy<T>(target: HTMLButtonElement | null, work: () => Promise<T>, onError?: (error: ApiError) => void): Promise<T | undefined> {
  if (target?.disabled) return undefined;
  if (target) { target.disabled = true; target.setAttribute('aria-busy', 'true'); target.classList.add('is-busy'); }
  try {
    const result = await work();
    // A short success cue on the button (green ring and a small pop) when the button is still on screen.
    if (target?.isConnected) { target.classList.remove('is-done'); void target.offsetWidth; target.classList.add('is-done'); window.setTimeout(() => target.classList.remove('is-done'), 700); }
    return result;
  } catch (error) {
    const failure = error instanceof ApiError ? error : new ApiError('Terjadi Kesalahan Tak Terduga.', 0, 'UNEXPECTED');
    if (onError) onError(failure); else toast(failure.message, 'error');
    return undefined;
  } finally {
    if (target) { target.disabled = false; target.removeAttribute('aria-busy'); target.classList.remove('is-busy'); }
  }
}

export function skeleton(lines = 3): HTMLElement {
  return h('div', { class: 'ce-skeleton', 'aria-hidden': 'true' }, Array.from({ length: lines }, () => h('span', { class: 'ce-skeleton-line' })));
}

export function emptyState(iconName: IconName, title: string, text: string, action?: HTMLElement): HTMLElement {
  return h('div', { class: 'ce-empty' }, icon(iconName, { size: 32 }), h('strong', null, title), h('p', null, text), action ?? null);
}

export function errorState(message: string, retry?: () => void): HTMLElement {
  const node = h('div', { class: 'ce-empty ce-empty-error', role: 'alert' }, icon('alert', { size: 32 }), h('strong', null, 'Gagal Memuat'), h('p', null, message), retry ? button('Coba Lagi', { icon: 'refresh', onClick: retry }) : null);
  // After an outage the screen loads itself again; nobody has to tap Coba Lagi.
  if (retry) window.addEventListener(SERVICE_BACK_EVENT, () => { if (node.isConnected) retry(); }, { once: true });
  return node;
}

// ---- Overlays ---------------------------------------------------------------------------

type DialogOptions = {
  title: string; body: Child; footer?: Child; variant?: 'modal' | 'sheet' | 'drawer'; dismissible?: boolean; onClose?: () => void;
  /** Persist typed values under this key so they survive leaving the app or a reload; cleared on save or an explicit discard. */
  draftKey?: string;
  /** Extra "has unsaved work" signal for state that is not a form control (e.g. a captured photo). */
  dirty?: () => boolean;
  /** Set false for dialogs whose fields are only filters, so closing them never asks for confirmation. */
  guard?: boolean;
};
export type DialogHandle = { root: HTMLDialogElement; close: () => void };

/** Native dialog: focus is trapped and Esc closes while the page behind stays inert. */
export function openDialog(options: DialogOptions): DialogHandle {
  const titleId = 'dlg-' + crypto.randomUUID();
  const dismissible = options.dismissible ?? true;
  const root = h('dialog', { class: 'ce-dialog ce-dialog-' + (options.variant ?? 'modal'), 'aria-labelledby': titleId });
  // A drawer is left with the back arrow beside its title, like any inner page; every other dialog has the X at the right.
  const drawer = options.variant === 'drawer';
  const closeButton = dismissible && !drawer ? button(icon('x', { size: 18 }), { variant: 'ghost', label: 'Tutup', onClick: () => requestClose() }) : null;
  const titleEl = h('h2', { id: titleId }, options.title);
  const backButton = dismissible && drawer ? button(icon('back', { size: 22 }), { variant: 'ghost', label: 'Kembali', onClick: () => requestClose() }) : null;
  backButton?.classList.add('ce-dialog-back');
  root.append(...(backButton ? [backButton] : []), h('header', { class: 'ce-dialog-head' }, titleEl, closeButton), h('div', { class: 'ce-dialog-body' }, options.body));
  if (options.footer) root.append(h('footer', { class: 'ce-dialog-foot' }, options.footer));
  // close() is the programmatic path (a successful save, a chosen action) and never asks; the X button, a tap on
  // the backdrop and Esc go through requestClose(), which confirms first when the form holds unsaved input.
  let persistTimer = 0;
  function close(): void {
    window.clearTimeout(persistTimer);
    if (options.draftKey) clearDraft(options.draftKey);
    if (!root.open) return;
    if (pushed) {
      // Desktop Admin (Cak Ed, 14 Des 2026): the drawer slides out while the page slides back, then the dialog closes.
      if (root.classList.contains('is-leaving')) return;
      root.classList.add('is-leaving');
      releasePush();
      window.setTimeout(() => { if (root.open) root.close(); }, 280);
      return;
    }
    // Every other dialog fades out (a drawer or sheet slides away) before it closes (Cak Ed, 22 Des 2026).
    if (root.classList.contains('is-closing')) return;
    root.classList.add('is-closing');
    window.setTimeout(() => { if (root.open) root.close(); }, 170);
  }
  let pushed = false;
  function releasePush(): void {
    if (!pushed) return;
    pushed = false;
    if (!document.querySelector('dialog.ce-dialog-push:not(.is-leaving)')) document.body.classList.remove('ce-drawer-pushed');
  }
  let baseline: Record<string, string> = {};
  const unsaved = (): boolean => options.guard !== false && (isDirty(root, baseline) || (options.dirty?.() ?? false));
  let asking = false;
  function requestClose(): void {
    if (!unsaved()) { close(); return; }
    if (asking) return;
    asking = true;
    void confirmDialog('Tutup Form Ini?', 'Data Yang Sudah Anda Isi Belum Tersimpan Dan Akan Hilang Jika Form Ditutup.', 'Ya, Tutup Form', true).then((discard) => { asking = false; if (discard) close(); });
  }
  root.addEventListener('close', () => { releasePush(); root.remove(); options.onClose?.(); });
  root.addEventListener('cancel', (event) => {
    if (!dismissible) { event.preventDefault(); return; }
    if (unsaved()) { event.preventDefault(); requestClose(); } else if (options.draftKey) { window.clearTimeout(persistTimer); clearDraft(options.draftKey); }
  });
  root.addEventListener('click', (event) => { if (dismissible && event.target === root) requestClose(); });
  document.body.appendChild(root);
  // Desktop Admin: a drawer does not cover the page. It opens non-modal and the page makes room (padding on the content,
  // see `ce-drawer-pushed` in ui.css). A non-modal dialog has no backdrop and no Esc, so Esc is wired here.
  pushed = options.variant === 'drawer' && !!document.querySelector('.ce-shell-admin .ce-admin-content') && typeof window.matchMedia === 'function' && window.matchMedia('(min-width: 1440px)').matches;
  if (pushed) {
    root.classList.add('ce-dialog-push');
    document.body.classList.add('ce-drawer-pushed');
    root.show();
    root.addEventListener('keydown', (event) => { if (event.key === 'Escape' && dismissible) { event.preventDefault(); requestClose(); } });
    // A non-modal drawer leaves the menus usable, so moving to another page must close it too (Cak Ed, 15 Des 2026);
    // unsaved input still asks first.
    const onLeave = (): void => { if (root.open) requestClose(); };
    window.addEventListener('hashchange', onLeave);
    window.addEventListener('ce-hub-tab', onLeave);
    root.addEventListener('close', () => { window.removeEventListener('hashchange', onLeave); window.removeEventListener('ce-hub-tab', onLeave); });
  } else root.showModal();
  baseline = collectValues(root);
  if (options.draftKey) {
    const key = options.draftKey;
    const saved = loadDraft(key);
    if (saved && applyValues(root, saved)) toast('Draf Sebelumnya Dipulihkan.', 'info');
    const persist = () => { window.clearTimeout(persistTimer); if (root.open) saveDraft(key, collectValues(root), true); };
    // Saved a moment after typing stops, not on every letter: a storage write per keystroke made typing lag on phones (Owner, 2 Nov 2026).
    const persistSoon = () => { window.clearTimeout(persistTimer); persistTimer = window.setTimeout(persist, 300); };
    root.addEventListener('input', persistSoon);
    root.addEventListener('change', persistSoon);
    persist();
  }
  attachScrollCue(root);
  return { root, close };
}

/**
 * Popup yang panjang ke bawah (Cak Ed, 30 Nov 2026): selama isinya masih ada di bawah layar, muncul penanda "Geser Ke Bawah" dengan bayangan
 * di tepi bawah, supaya driver tidak mengira popup hanya bagian atas. Hilang sendiri saat sudah sampai dasar atau bila isi muat satu layar.
 */
function attachScrollCue(root: HTMLDialogElement): void {
  const body = root.querySelector<HTMLElement>(':scope > .ce-dialog-body');
  if (!body) return;
  const cue = h('button', { type: 'button', class: 'ce-scroll-cue-btn', 'aria-label': 'Geser Ke Bawah, Masih Ada Isi Di Bawah' }, icon('chevronDown', { size: 16 }), 'Geser Ke Bawah');
  const wrap = h('div', { class: 'ce-scroll-cue', hidden: true, 'aria-live': 'polite' }, cue);
  // Di luar area yang digeser dan tepat di atas tombol aksi bawah, supaya posisinya tetap walau isi punya ruang kosong di bawah.
  const foot = root.querySelector<HTMLElement>(':scope > .ce-dialog-foot');
  root.append(wrap);
  // Order Manual keeps its total and PROSES ORDER stuck to the bottom of the scrolling part: the cue stays above that too.
  const stuck = body.querySelector<HTMLElement>('.ce-om-side');
  const stuckHeight = (): number => (stuck && getComputedStyle(stuck).bottom !== 'auto' ? stuck.offsetHeight : 0);
  const update = (): void => { wrap.style.bottom = (foot ? foot.offsetHeight : 0) + stuckHeight() + 'px'; const hide = body.scrollHeight - body.scrollTop - body.clientHeight <= 24; if (wrap.hidden !== hide) wrap.hidden = hide; };
  cue.addEventListener('click', () => body.scrollBy({ top: Math.max(160, body.clientHeight * 0.7), behavior: 'smooth' }));
  body.addEventListener('scroll', update, { passive: true });
  if (typeof ResizeObserver !== 'undefined') { const watch = new ResizeObserver(update); watch.observe(body); for (const child of Array.from(body.children)) watch.observe(child); if (foot) watch.observe(foot); if (stuck) watch.observe(stuck); }
  if (typeof MutationObserver !== 'undefined') new MutationObserver(update).observe(body, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden'] });
  update();
}

export function confirmDialog(title: string, message: string, confirmLabel: string, destructive = false): Promise<boolean> {
  return new Promise((resolve) => {
    let decided = false;
    const settle = (value: boolean) => { if (!decided) { decided = true; resolve(value); } };
    const dialog = openDialog({
      title,
      body: h('p', null, message),
      footer: [
        button('Batal', { onClick: () => { settle(false); dialog.close(); } }),
        button(confirmLabel, { variant: destructive ? 'danger' : 'primary', onClick: () => { settle(true); dialog.close(); } }),
      ],
      onClose: () => settle(false),
    });
  });
}

// ---- Forms ------------------------------------------------------------------------------

export type FieldOptions = {
  name: string; label: string; type?: string; required?: boolean; hint?: string; placeholder?: string; autocomplete?: string; inputmode?: string;
  maxlength?: number; minlength?: number; min?: number | string; max?: number | string; pattern?: string; multiline?: boolean; value?: string; accept?: string;
  options?: readonly { value: string; label: string }[];
  /** Renders `options` as a row of tap-friendly buttons instead of a dropdown. Best for 5 or fewer choices. */
  buttons?: boolean;
  /** Capitalizes the first letter of every word on blur, so free-text entries stay consistent without the user having to do it themselves. */
  capitalize?: boolean;
  /** Number fields only: force Rp500 steps (true) or steps of 1 (false); by default decided from the label. `stepper: false` keeps a plain box. */
  money?: boolean;
  stepper?: boolean;
  /** One-tap choices shown under the box so the driver taps instead of types (Cak Ed, 9 Des 2026). Typing stays possible.
   * 'append' adds the phrase to what is there (tap again to take it out); 'set' replaces the value (one answer only). */
  quick?: readonly (string | { label: string; value: string })[];
  quickMode?: 'append' | 'set';
  /** A rule the user must read before typing (a password format): shown on a phone too instead of behind the "i" button. */
  hintKeep?: boolean;
};

/** Applies title-case on blur only (not on every keystroke) so the cursor never jumps mid-typing. */
export function capitalizeWords(value: string): string {
  // Link tetap seperti aslinya supaya bisa dibuka.
  return value.replace(/\S+/g, (word) => (/^https?:\/\//.test(word) ? word : word.charAt(0).toUpperCase() + word.slice(1)));
}

function capitalizeOnBlur(input: HTMLInputElement | HTMLTextAreaElement): void {
  input.addEventListener('blur', () => {
    const capped = capitalizeWords(input.value);
    if (capped !== input.value) input.value = capped;
  });
}
export type Field = { root: HTMLElement; input: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement; name: string; value(): string; setError(message: string | null): void };

/** Owner, 2 Nov 2026: password boxes get an eye button to check what was typed (not for write-only tokens, which opt out with autocomplete="off"). */
function withRevealToggle(input: Field['input'], options: FieldOptions): HTMLElement {
  if (options.type !== 'password' || options.autocomplete === 'off' || !(input instanceof HTMLInputElement)) return input;
  const toggle = h('button', { type: 'button', class: 'ce-password-toggle', 'aria-label': 'Tampilkan ' + options.label, 'aria-pressed': 'false' }, icon('eye', { size: 20 }));
  toggle.addEventListener('click', () => {
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    toggle.setAttribute('aria-pressed', String(show));
    toggle.setAttribute('aria-label', (show ? 'Sembunyikan ' : 'Tampilkan ') + options.label);
    toggle.replaceChildren(icon(show ? 'eye-off' : 'eye', { size: 20 }));
  });
  return h('div', { class: 'ce-password-wrap' }, input, toggle);
}

/** Number boxes get the − / + pill (Cak Ed, 8 Des 2026); coordinates, which need decimals, keep a plain box. */
function withNumberStepper(node: HTMLElement, input: Field['input'], options: FieldOptions): HTMLElement {
  if (!(input instanceof HTMLInputElement) || input.type !== 'number' || options.stepper === false) return node;
  if (/^(lat|lng|lon)/i.test(options.name) || /latitude|longitude|lintang|bujur/i.test(options.label)) return node;
  return numberStepper(input, { money: options.money ?? looksLikeMoney(options.label) });
}

const QUICK_SEPARATOR = ', ';

/** Row of tap chips under a text/number box; see FieldOptions.quick. The chip that matches the current value stays purple. */
export function quickChips(input: Field['input'], rawChoices: readonly (string | { label: string; value: string })[], mode: 'append' | 'set', maxlength?: number): HTMLElement {
  const items = rawChoices.map((item) => (typeof item === 'string' ? { label: item, value: item } : item));
  const choices = items.map((item) => item.value);
  const parts = (): string[] => input.value.split(QUICK_SEPARATOR.trim()).map((part) => part.trim()).filter(Boolean);
  const isOn = (choice: string): boolean => (mode === 'set' ? input.value.trim() === choice : parts().includes(choice));
  const chips = items.map(({ label, value: choice }) => h('button', { type: 'button', class: 'ce-quick-chip', 'aria-pressed': 'false', onClick: () => {
    if (mode === 'set') input.value = isOn(choice) && !(input instanceof HTMLInputElement && input.type === 'number') ? '' : choice;
    else if (isOn(choice)) input.value = parts().filter((part) => part !== choice).join(QUICK_SEPARATOR);
    else {
      const next = [...parts(), choice].join(QUICK_SEPARATOR);
      if (maxlength !== undefined && next.length > maxlength) return;
      input.value = next;
    }
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  } }, mode === 'append' ? '+ ' + label : label));
  const paint = (): void => chips.forEach((chip, index) => chip.setAttribute('aria-pressed', String(isOn(choices[index]!))));
  input.addEventListener('input', paint);
  input.addEventListener('change', paint);
  queueMicrotask(paint);
  // Suggestions, not required choices (Cak Ed, 13 Des 2026): a muted "Saran" label, dashed chips, and a soft (never solid purple) state once used.
  return h('div', { class: 'ce-quick-chips', role: 'group', 'aria-label': 'Saran Cepat' }, h('span', { class: 'ce-quick-label' }, 'Saran:'), chips);
}

const SHORT_HINT = 30;

/** The "i" beside a label: opens and closes the explanation under the field (phones and the phone-wide portals only, by CSS). */
function tipButton(label: string, hintId: string, field: () => HTMLElement): HTMLButtonElement {
  const node = h('button', { type: 'button', class: 'ce-tip', 'aria-label': 'Keterangan ' + label, 'aria-expanded': 'false', 'aria-controls': hintId,
    onClick: () => { node.setAttribute('aria-expanded', String(field().classList.toggle('is-tip-open'))); } }, h('span', { 'aria-hidden': 'true' }, 'i'));
  return node;
}

export function field(options: FieldOptions): Field {
  const id = 'f-' + options.name + '-' + Math.random().toString(36).slice(2, 7);
  const hintId = id + '-hint';
  const errorId = id + '-error';
  let input: Field['input'];
  let buttonGroup: HTMLElement | null = null;
  if (options.options && options.buttons) {
    input = h('select', { id, name: options.name, required: options.required, hidden: true });
    input.append(h('option', { value: '' }, options.placeholder ?? 'Pilih…'));
    for (const item of options.options) input.append(h('option', { value: item.value }, item.label));
    const select = input;
    const choose = (value: string) => {
      select.value = value;
      select.dispatchEvent(new Event('change', { bubbles: true }));
      select.dispatchEvent(new Event('input', { bubbles: true }));
      paintButtons();
    };
    const paintButtons = () => { for (const node of Array.from(buttonGroup!.children)) node.setAttribute('aria-pressed', String((node as HTMLElement).dataset.value === select.value)); };
    buttonGroup = h('div', { class: 'ce-tabs', role: 'group', id }, options.options.map((item) =>
      h('button', { type: 'button', class: 'ce-tab', 'data-value': item.value, 'aria-pressed': 'false', onClick: () => choose(item.value) }, item.label)));
    select.addEventListener('change', paintButtons);
    select.addEventListener('input', paintButtons);
  } else if (options.options) {
    input = h('select', { id, name: options.name, required: options.required });
    input.append(h('option', { value: '' }, options.placeholder ?? 'Pilih…'));
    for (const item of options.options) input.append(h('option', { value: item.value }, item.label));
  } else if (options.multiline) {
    input = h('textarea', { id, name: options.name, rows: 3, required: options.required, maxlength: options.maxlength, placeholder: options.placeholder });
  } else {
    input = h('input', {
      id, name: options.name, type: options.type ?? 'text', required: options.required, maxlength: options.maxlength, minlength: options.minlength, min: options.min, max: options.max,
      pattern: options.pattern, placeholder: options.placeholder, autocomplete: options.autocomplete, inputmode: options.inputmode, accept: options.accept,
    });
  }
  if (options.value !== undefined) input.value = options.value;
  if (buttonGroup) for (const node of Array.from(buttonGroup.children)) node.setAttribute('aria-pressed', String((node as HTMLElement).dataset.value === input.value));
  if (options.capitalize && (input instanceof HTMLInputElement || input instanceof HTMLTextAreaElement)) capitalizeOnBlur(input);
  const describedBy = [options.hint ? hintId : '', errorId].filter(Boolean).join(' ');
  input.setAttribute('aria-describedby', describedBy);
  const error = h('small', { id: errorId, class: 'ce-field-error' });
  // Phones show the hint only after a tap on "i" beside the label, so a form stays short (Cak Ed, 22 Des 2026). A short
  // hint ("Opsional.", "Kelipatan Rp1.000.") is no longer than the button's own line, so it stays.
  const folded = !!options.hint && options.hint.length > SHORT_HINT && !options.hintKeep;
  const root: HTMLElement = h(
    'div',
    { class: 'ce-field' + (folded ? ' has-tip' : '') },
    h('label', { for: id }, options.label, options.required ? h('span', { class: 'ce-required' }, ' *') : null),
    folded ? tipButton(options.label, hintId, () => root) : null,
    buttonGroup ?? withNumberStepper(withRevealToggle(input, options), input, options),
    buttonGroup ? input : null,
    options.quick && options.quick.length > 0 && !buttonGroup ? quickChips(input, options.quick, options.quickMode ?? 'append', options.maxlength) : null,
    options.hint ? h('small', { id: hintId, class: 'ce-hint' }, options.hint) : null,
    error,
  );
  return {
    root, input, name: options.name,
    value: () => input.value.trim(),
    setError(message) {
      error.textContent = message ?? '';
      if (message) input.setAttribute('aria-invalid', 'true'); else input.removeAttribute('aria-invalid');
      // Kolom bermasalah di tempat yang sedang dilipat harus terlihat.
      if (message) input.closest('details.ce-place')?.setAttribute('open', '');
    },
  };
}

const ISSUE_TEXT: Record<string, string> = {
  invalid_type: 'Isian Belum Lengkap Atau Tidak Sesuai.', too_small: 'Isian Terlalu Pendek Atau Terlalu Kecil.', too_big: 'Isian Terlalu Panjang Atau Terlalu Besar.',
  invalid_string: 'Format Isian Tidak Sesuai.', invalid_enum_value: 'Pilihan Tidak Valid.', unrecognized_keys: 'Isian Tidak Dikenali.',
};

/** Puts server validation messages under the matching field and returns whether any field matched. */
export function showIssues(fields: readonly Field[], error: ApiError, resolve?: (path: string) => Field | undefined): boolean {
  for (const item of fields) item.setError(null);
  let first: Field | null = null;
  for (const issue of error.issues) {
    const match = fields.find((item) => item.name === issue.field) ?? resolve?.(issue.field);
    if (!match) continue;
    match.setError(ISSUE_TEXT[issue.code] ?? 'Periksa Kembali Isian Ini.');
    first ??= match;
  }
  if (first) { first.input.scrollIntoView?.({ block: 'center', behavior: 'smooth' }); first.input.focus({ preventScroll: true }); }
  return first !== null;
}

export function clearIssues(fields: readonly Field[]): void { for (const item of fields) item.setError(null); }

// ---- Layout pieces ----------------------------------------------------------------------

export function card(title: Child, body: Child, options: { action?: Child; footer?: Child; className?: string; collapsible?: boolean; open?: boolean } = {}): HTMLElement {
  if (options.collapsible) {
    return h(
      'details', { class: 'ce-fold ce-fold-card ' + (options.className ?? ''), open: options.open },
      h('summary', null, title),
      h('div', { class: 'ce-card-body' }, body),
      options.footer ? h('footer', { class: 'ce-card-foot' }, options.footer) : null,
    );
  }
  return h(
    'section', { class: 'ce-card ' + (options.className ?? '') },
    title || options.action ? h('header', { class: 'ce-card-head' }, h('h3', null, title), options.action ?? null) : null,
    h('div', { class: 'ce-card-body' }, body),
    options.footer ? h('footer', { class: 'ce-card-foot' }, options.footer) : null,
  );
}

/** Page heading with its one primary action on the right. Keeps the action at its natural width instead of stretching. */
export function pageHead(title: string, description: string, action?: Child): HTMLElement {
  return h('div', { class: 'ce-page-head ce-page-top' }, h('div', null, h('h1', { class: 'ce-page-title' }, title), h('p', { class: 'ce-muted ce-desc-hide' }, description)), action ?? null);
}

/**
 * Top of a sub page: a back arrow, the title beside it, and at most one thing at the right (a button, a status). `sub` is a
 * second line under the title. One look for every page a phone opens from another page (Cak Ed, 22 Des 2026).
 */
export function backHead(title: string, onBack: () => void, options: { extra?: Child; sub?: Child } = {}): HTMLElement {
  const back = button(icon('back', { size: 22 }), { variant: 'ghost', label: 'Kembali', onClick: onBack });
  back.classList.add('ce-back');
  return h('div', { class: 'ce-back-head' }, back, h('div', { class: 'ce-back-title' }, h('h1', { class: 'ce-page-title' }, title), options.sub ? h('div', { class: 'ce-back-sub' }, options.sub) : null), options.extra ?? null);
}

/** Top of a hub section. The hub already shows the section's name as the page title, so only the description and the action are left (Cak Ed, 22 Des 2026). */
export function hubHead(description: string, action?: Child): HTMLElement {
  return h('div', { class: 'ce-page-head ce-hub-head' + (action ? '' : ' ce-desc-hide') }, h('p', { class: 'ce-muted ce-desc-hide' }, description), action ?? null);
}

/** Heading of a second block inside a page or hub section. */
export function sectionHead(title: string, description: string, action?: Child): HTMLElement {
  return h('div', { class: 'ce-page-head' }, h('div', null, h('h2', { class: 'ce-section-title' }, title), h('p', { class: 'ce-muted ce-desc-hide' }, description)), action ?? null);
}

/** Tab label with the number of records behind it, e.g. "Interview (3)" (Cak Ed, 4 Nov 2026). Left plain until the count is known. */
export function countLabel(label: string, count: number | undefined): string {
  return count === undefined ? label : label + ' (' + count.toLocaleString('id-ID') + ')';
}

/** Count for one tab value, or undefined while the server has not reported counts yet. */
export function tabCount(counts: Record<string, number>, key: string): number | undefined {
  return Object.keys(counts).length ? counts[key] ?? 0 : undefined;
}

/** "Total Driver: 12" line shown above a list; `set` fills it once the server reports the total. */
export function listTotal(noun: string): { root: HTMLElement; set: (total: number | undefined) => void } {
  const root = h('p', { class: 'ce-hint ce-list-total ce-keep', hidden: true });
  return { root, set: (total) => { root.hidden = total === undefined; if (total !== undefined) root.textContent = 'Total ' + noun + ': ' + total.toLocaleString('id-ID'); } };
}

/**
 * What a column does in the two-line row of a narrow table (a phone, the driver portal, a half-width card):
 * `hide` leaves it out, `value` is the figure at the right (default: the first column with a rupiah amount), and
 * `lead` stands in front of the title (a ranking number). The full table on a wide screen shows every column.
 * `wide` columns are left out on a laptop, where the table would otherwise not fit; another cell must then carry the
 * same values with `wideNote`.
 */
export type TableColumn = { label: string; num?: boolean; action?: boolean; title?: boolean; wide?: boolean; phone?: 'hide' | 'value' | 'lead' };

/** The values of the `wide` columns as small lines under another cell, shown only while those columns are left out. */
export const wideNote = (...lines: readonly string[]): HTMLElement[] => lines.map((line) => h('span', { class: 'ce-wide-note', 'data-text': line }));

const tidy = (text: string): string => text.replace(/\s+/g, ' ').trim();
const INTERACTIVE = 'button, a[href], input, select, textarea, summary, [role="button"]';
const OWN_LINE = 'small, div, p, li, br, .ce-badge';

/** A cell read as text, one entry per visual line, so what is stacked on a wide screen never runs together ("Cepat8 Order"). */
function linesOf(cell: Child): string[] {
  const lines: string[] = [];
  let run = '';
  const flush = (): void => { const text = tidy(run); if (text) lines.push(text); run = ''; };
  const read = (child: Child): void => {
    if (child === null || child === undefined || child === false) return;
    if (typeof child === 'string' || typeof child === 'number') { run += String(child); return; }
    if (child instanceof Element) {
      const apart = child.matches(OWN_LINE);
      if (apart) flush();
      for (const node of Array.from(child.childNodes)) read(node);
      if (apart) flush();
      return;
    }
    if (child instanceof Node) { run += child.textContent ?? ''; return; }
    for (const item of child) read(item);
  };
  read(cell);
  flush();
  return lines;
}
const textOf = (cell: Child): string => linesOf(cell).join(' · ');

/** The badges of a cell that holds nothing else (a status column); null when the cell also carries text or has no badge. */
function badgesOf(cell: Child): HTMLElement[] | null {
  if (!(cell instanceof Element)) return null;
  const found = cell.matches('.ce-badge') ? [cell as HTMLElement] : Array.from(cell.querySelectorAll<HTMLElement>('.ce-badge'));
  if (!found.length) return null;
  const solid = (value: string | null): string => (value ?? '').replace(/\s+/g, '');
  return solid(cell.textContent) === found.map((item) => solid(item.textContent)).join('') ? found : null;
}

/**
 * One record per row, with the Aksi column last. Where the table is narrower than its columns need (a phone, the driver
 * portal on any screen, a half-width card) each row becomes a card: the first column (`title`) is the heading and every
 * other cell shows its column label through data-label.
 *
 * Cak Ed, 22 Des 2026: a row on a phone may not be taller than two lines. Unless `full` is set, the row is the title
 * and the action on line one, and on line two the first status badge, up to three other values, and the row's figure at
 * the right, which is never cut off. Without an action column the figure stands beside the title. A table that has no
 * title column, or holds buttons/links in a non-title cell, keeps the full card. `actionsBelow` gives a row with three
 * or more buttons a line of its own for them.
 */
/** An order, driver or invoice code and a phone number: read as one word, so never broken over lines. */
const CODE_TEXT = /^(?:[A-Z]{2,4}-\d{4,6}-\d{3,5}|\+?\d{9,15})$/;

export function dataTable(columns: readonly TableColumn[], rows: readonly (readonly Child[])[], options: { full?: boolean; actionsBelow?: boolean } = {}): HTMLElement {
  const titleAt = columns.findIndex((column) => column.title);
  const leadAt = columns.findIndex((column) => column.phone === 'lead');
  const hasAction = columns.some((column) => column.action);
  const figures = columns.flatMap((column, index) => (column.title || column.action || column.phone === 'hide' || index === leadAt ? [] : [index]));
  const chosen = figures.find((index) => columns[index]!.phone === 'value') ?? figures.find((index) => columns[index]!.num && rows.some((cells) => /Rp\s?\d/.test(textOf(cells[index])))) ?? -1;
  const safe = (cells: readonly Child[]): boolean => cells.every((cell, index) => {
    const column = columns[index];
    return !column || column.title || column.action || !(cell instanceof Element) || (!cell.matches(INTERACTIVE) && !cell.querySelector(INTERACTIVE));
  });
  const compact = !options.full && titleAt >= 0 && rows.every(safe);
  const cellClass = (column: TableColumn, index: number, cell?: Child): string => [cell !== undefined && CODE_TEXT.test(textOf(cell)) ? 'is-code' : '', column.num ? 'is-num' : '', column.action ? 'is-action' : '', column.title ? 'is-title' : '', column.wide ? 'is-wide' : '', compact && index === leadAt ? 'is-lead' : ''].filter(Boolean).join(' ');
  /** The figure of the row: the cell's own look (colour, sign) kept, and a bare count named by its column. */
  const figure = (cells: readonly Child[]): HTMLTableCellElement | null => {
    if (chosen < 0) return null;
    const cell = cells[chosen];
    const text = textOf(cell);
    if (!text || text === '—' || text === '-') return null;
    const [first = text] = linesOf(cell);
    const shown = cell instanceof Element && linesOf(cell).length === 1 ? cell.cloneNode(true) : /^\d[\d.,]*$/.test(first) ? first + ' ' + columns[chosen]!.label : first;
    return h('td', { class: 'ce-data-value' }, shown);
  };
  const summary = (cells: readonly Child[]): HTMLTableCellElement => {
    let badge: HTMLElement | null = null;
    const parts: string[] = [];
    const titleCell = cells[titleAt];
    if (titleCell instanceof Element) for (const small of Array.from(titleCell.querySelectorAll('small'))) { const text = tidy(small.textContent ?? ''); if (text) parts.push(text); }
    for (const index of figures) {
      const badges = badgesOf(cells[index]);
      if (badges) { badge ??= badges[0]!.cloneNode(true) as HTMLElement; continue; }
      if (index === chosen) continue;
      const text = textOf(cells[index]);
      if (!text || text === '—' || text === '-' || parts.length >= 3) continue;
      parts.push(columns[index]!.num ? columns[index]!.label + ' ' + text : text);
    }
    return h('td', { class: 'ce-data-meta' }, badge, h('span', { class: 'ce-data-meta-text' }, parts.join(' · ')));
  };
  const flags = [compact ? 'ce-data-compact' : '', compact && leadAt >= 0 ? 'has-lead' : '', hasAction ? '' : 'is-plain', options.actionsBelow ? 'has-actions-below' : ''].filter(Boolean).join(' ');
  return h('div', { class: 'ce-data-box' }, h('div', { class: 'ce-data-wrap' }, h('table', { class: 'ce-data' + (flags ? ' ' + flags : '') },
    h('thead', null, h('tr', null, columns.map((column, index) => h('th', { scope: 'col', class: cellClass(column, index) }, column.label)))),
    h('tbody', null, rows.map((cells) => {
      const tds: HTMLTableCellElement[] = cells.map((cell, index) => h('td', { class: cellClass(columns[index]!, index, cell), 'data-label': columns[index]!.label }, cell));
      // Last in the row (the grid CSS places them) so a text search finds the real cell before this duplicate.
      if (compact) { tds.push(summary(cells)); const value = figure(cells); if (value) tds.push(value); }
      return h('tr', null, tds);
    })),
  )));
}

export function keyValues(rows: readonly (readonly [string, Child])[]): HTMLElement {
  return h('dl', { class: 'ce-kv' }, rows.map(([label, value]) => h('div', null, h('dt', null, label), h('dd', null, value))));
}

export function stat(label: string, value: Child, hint?: string): HTMLElement {
  return h('div', { class: 'ce-stat' }, h('span', { class: 'ce-stat-label' }, label), h('strong', { class: 'ce-stat-value' }, value), hint ? h('small', null, hint) : null);
}

export function progressBar(percent: number, label: string): HTMLElement {
  const value = Math.max(0, Math.min(100, Math.round(percent)));
  // The CSP forbids style attributes, so the width goes through the CSSOM.
  const bar = h('span');
  bar.style.width = value + '%';
  return h('div', { class: 'ce-progress', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': value, 'aria-label': label }, bar);
}

/** The PIN is asked, and the action repeated, before an error ever reaches a view (see api.ts), so this refusal only shows when the PIN did not help. */
export function friendlyError(error: ApiError): string {
  return error.code === 'ELEVATION_REQUIRED' ? 'PIN Verifikasi Belum Diterima. Aksi Ini Belum Dijalankan, Coba Lagi.' : error.message;
}

/** A modal form: server validation lands under the right field, success closes and reports. */
/** `intro` states a consequence and is always shown; `about` explains the form and is left out on a phone (Cak Ed, 21 Des 2026). */
export function formDialog(options: { title: string; fields: readonly Field[]; submitLabel: string; intro?: string; about?: string; onSubmit: () => Promise<void>; successMessage: string; draftKey?: string; variant?: 'modal' | 'drawer'; extra?: Child; onClose?: () => void }): DialogHandle {
  const submit = button(options.submitLabel, { variant: 'primary', type: 'submit', icon: 'check' });
  const summary = h('div', { class: 'ce-inline-notice', role: 'alert', hidden: true });
  const form = h('form', { class: 'ce-form', novalidate: true }, options.intro ? h('p', { class: 'ce-muted ce-keep' }, options.intro) : null, options.about ? h('p', { class: 'ce-muted ce-desc-hide' }, options.about) : null, summary, options.fields.map((item) => item.root), options.extra ?? null, h('div', { class: 'ce-dialog-foot' }, submit));
  const dialog = openDialog({ title: options.title, body: form, variant: options.variant ?? 'modal', ...(options.draftKey ? { draftKey: options.draftKey } : {}), ...(options.onClose ? { onClose: options.onClose } : {}) });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    clearIssues(options.fields);
    summary.hidden = true;
    void withBusy(submit, async () => {
      await options.onSubmit();
      toast(options.successMessage, 'success');
      dialog.close();
    }, (error) => {
      if (showIssues(options.fields, error)) return;
      summary.hidden = false;
      summary.textContent = friendlyError(error);
    });
  });
  options.fields[0]?.input.focus();
  return dialog;
}
