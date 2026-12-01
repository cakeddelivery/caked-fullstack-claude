/**
 * Form drafts and the "leave without saving?" guard (Owner request, 28 Sep 2026): whatever a driver or admin has typed
 * must survive an accidental tap outside a dialog, switching to another app, or the browser discarding the tab.
 * Drafts live in localStorage under a fixed prefix, expire after 12 hours, and never hold files or passwords.
 */
const PREFIX = 'ce-draft:';
const TTL_MS = 12 * 60 * 60 * 1000;

type Stored = { at: number; open: boolean; values: Record<string, string>; ttl?: number };

function read(key: string): Stored | null {
  try {
    const raw = window.localStorage.getItem(PREFIX + key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Stored;
    if (Date.now() - parsed.at > (parsed.ttl ?? TTL_MS)) { window.localStorage.removeItem(PREFIX + key); return null; }
    return parsed;
  } catch { return null; }
}
function write(key: string, value: Stored): void {
  try { window.localStorage.setItem(PREFIX + key, JSON.stringify(value)); } catch { /* storage full or blocked: the draft is a convenience only */ }
}

export function clearDraft(key: string): void {
  try { window.localStorage.removeItem(PREFIX + key); } catch { /* ignore */ }
}
export function loadDraft(key: string): Record<string, string> | null { return read(key)?.values ?? null; }
/** `ttlMs` overrides the 12-hour default (registration forms keep 3 days). */
export function saveDraft(key: string, values: Record<string, string>, open = false, ttlMs?: number): void { write(key, { at: Date.now(), open, values, ...(ttlMs ? { ttl: ttlMs } : {}) }); }
/** True when a dialog was still open the last time it saved, i.e. the page was reloaded or killed mid-edit. */
export function wasOpen(key: string): boolean { return read(key)?.open === true; }

type Control = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
const controls = (root: ParentNode): Control[] => Array.from(root.querySelectorAll<Control>('input[name], textarea[name], select[name]'))
  .filter((node) => !(node instanceof HTMLInputElement && (node.type === 'file' || node.type === 'password' || node.type === 'hidden')));

/** Values of every named control, keyed by name (checkboxes/radios use "1" / ""). */
export function collectValues(root: ParentNode): Record<string, string> {
  const values: Record<string, string> = {};
  for (const node of controls(root)) values[node.name] = node instanceof HTMLInputElement && (node.type === 'checkbox' || node.type === 'radio') ? (node.checked ? '1' : '') : node.value;
  return values;
}

/** Writes saved values back and fires input/change so button groups, quotes and hints repaint like a real edit. */
export function applyValues(root: ParentNode, values: Record<string, string>): boolean {
  let restored = false;
  for (const node of controls(root)) {
    const saved = values[node.name];
    if (saved === undefined || saved === node.value) continue;
    if (node instanceof HTMLInputElement && (node.type === 'checkbox' || node.type === 'radio')) node.checked = saved === '1';
    else node.value = saved;
    node.dispatchEvent(new Event('input', { bubbles: true }));
    node.dispatchEvent(new Event('change', { bubbles: true }));
    restored = true;
  }
  return restored;
}

export const isDirty = (root: ParentNode, baseline: Record<string, string>): boolean => {
  const now = collectValues(root);
  if (Object.keys(now).some((name) => (now[name] ?? '') !== (baseline[name] ?? ''))) return true;
  return Array.from(root.querySelectorAll<HTMLInputElement>('input[type="file"]')).some((input) => (input.files?.length ?? 0) > 0);
};
