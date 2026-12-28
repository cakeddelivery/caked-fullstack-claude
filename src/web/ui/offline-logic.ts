/** Pure rules of the Driver offline queue, kept free of browser APIs so they can be tested on their own. */
export type QueuedKind = 'driver-progress' | 'driver-order-create' | 'driver-order-cancel' | 'driver-add-place' | 'driver-payment' | 'driver-fee-payer' | 'driver-pickup-details';

/** An order created offline has no server id yet: later actions on it point at `{ref:<localRef>}` until the create succeeds. */
export const REF_PATTERN = /\{ref:([^}]+)\}/;
export const refToken = (ref: string): string => '{ref:' + ref + '}';

/** Actions on the same order are sent in order and stop together: when one needs review, the later ones wait behind it. */
export function groupKey(item: { path: string; ref?: string | undefined }): string | null {
  if (item.ref) return refToken(item.ref);
  const match = /^driver\/orders\/([^/]+)\//.exec(item.path);
  return match ? match[1]! : null;
}

export const orderPathOf = (orderId: string): string => 'driver/orders/' + orderId;

/** Substitutes the real order id for a local reference; returns null while that order has not been created on the server. */
export function resolvePath(path: string, refs: ReadonlyMap<string, string>): string | null {
  const match = REF_PATTERN.exec(path);
  if (!match) return path;
  const id = refs.get(match[1]!);
  return id ? path.replace(REF_PATTERN, id) : null;
}

/**
 * A progress step kept on the phone reaches the server later, back to back with the others: it carries `queued`, so the server skips the gap rule and
 * records the region without asking the driver, who is no longer looking (audit 22 Des 2026: the steps of an order created offline missed it).
 * `waited_seconds` is how long it waited since it was pressed (at most a day), for the charge tunggu.
 */
export const lateBody = (kind: QueuedKind, body: unknown, queuedAt?: number, now = Date.now()): unknown => (kind === 'driver-progress'
  ? { ...(body as Record<string, unknown>), queued: true, ...(queuedAt === undefined ? {} : { waited_seconds: Math.min(86_400, Math.max(0, Math.round((now - queuedAt) / 1000))) }) }
  : body);

export const isTransientStatus = (status: number): boolean => status >= 500 || status === 429 || status === 408;

/**
 * The step a driver can take next. While steps are waiting offline for an order, the next one follows the last of them
 * (same step lists the online screen uses); otherwise it is whatever the server last said.
 */
export function effectiveNext(steps: readonly string[], serverNext: string | null, lastQueued: string | null): string | null {
  if (!lastQueued) return serverNext;
  const index = steps.indexOf(lastQueued);
  if (index < 0) return null;
  return steps[index + 1] ?? null;
}
