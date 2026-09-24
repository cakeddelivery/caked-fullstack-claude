import { get, post } from './api.js';

function urlBase64ToUint8Array(base64: string): Uint8Array {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4);
  const safe = (base64 + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(safe);
  const bytes = new Uint8Array(raw.length);
  for (let index = 0; index < raw.length; index += 1) bytes[index] = raw.charCodeAt(index);
  return bytes;
}

export function pushSupported(): boolean {
  return 'serviceWorker' in navigator && 'PushManager' in window && typeof Notification !== 'undefined';
}

/** `Notification.permission` mirrored so the UI can show "Aktif" / "Ditolak" / "Belum diaktifkan" without asking again. */
export function pushPermission(): NotificationPermission | 'unsupported' {
  return pushSupported() ? Notification.permission : 'unsupported';
}

/**
 * Registers `swPath`, asks permission, subscribes with the server's VAPID key, and posts the subscription to `subscribeUrl`.
 * Returns false (never throws) whenever push isn't usable here — unsupported browser, permission denied, or the Owner
 * has not configured VAPID keys yet — so the caller can fall back to "notifications stay on WhatsApp" without a crash.
 */
export async function enablePush(swPath: string, subscribeUrl: string, options: { anonymous?: boolean } = {}): Promise<boolean> {
  if (!pushSupported()) return false;
  try {
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') return false;
    const { data } = await get<{ public_key: string }>('public/push/vapid-key', { anonymous: true });
    const registration = await navigator.serviceWorker.register(swPath);
    await navigator.serviceWorker.ready;
    // TS's DOM lib types Uint8Array generically over ArrayBufferLike (which includes SharedArrayBuffer); this cast is safe since
    // urlBase64ToUint8Array always backs its result with a plain, non-shared ArrayBuffer.
    const applicationServerKey = urlBase64ToUint8Array(data.public_key) as unknown as BufferSource;
    const subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey });
    const json = subscription.toJSON() as { endpoint?: string; keys?: { p256dh?: string; auth?: string } };
    if (!json.endpoint || !json.keys?.p256dh || !json.keys.auth) return false;
    await post(subscribeUrl, { endpoint: json.endpoint, keys: { p256dh: json.keys.p256dh, auth: json.keys.auth } }, options.anonymous ? { anonymous: true } : {});
    return true;
  } catch {
    return false;
  }
}
