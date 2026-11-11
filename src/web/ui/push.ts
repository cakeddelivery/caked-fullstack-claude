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

/** iPhone/iPad: web push exists only for a web app added to the Home Screen and opened from its icon, never in a Safari tab (iOS 16.4+). */
export const isIos = (): boolean => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export const isStandalone = (): boolean => window.matchMedia('(display-mode: standalone)').matches || (navigator as unknown as { standalone?: boolean }).standalone === true;

/** Why notifications cannot be switched on here, in words for the user; null when they can. */
export function pushBlockedReason(): string | null {
  if (pushSupported()) return null;
  if (isIos() && !isStandalone()) return 'Di iPhone/iPad, Notifikasi Hanya Bisa Aktif Setelah Aplikasi Dipasang Ke Layar Utama (Safari › Bagikan › Tambah Ke Layar Utama), Lalu Dibuka Dari Ikon Itu. Butuh iOS 16.4 Atau Lebih Baru.';
  return 'Peramban Ini Tidak Mendukung Notifikasi Push. Pakai Chrome Atau Safari Terbaru.';
}

/**
 * Keeps this device's subscription fresh once notifications are already allowed: browsers rotate push endpoints now and then
 * (and a reinstalled app starts with none), so the current subscription is re-posted to the server on every launch.
 * Never asks for permission and never throws.
 */
export async function syncPush(swPath: string, subscribeUrl: string, options: { anonymous?: boolean } = {}): Promise<boolean> {
  if (!pushSupported() || Notification.permission !== 'granted') return false;
  try {
    const { data } = await get<{ public_key: string }>('public/push/vapid-key', { anonymous: true });
    const registration = await navigator.serviceWorker.register(swPath);
    await navigator.serviceWorker.ready;
    const subscription = (await registration.pushManager.getSubscription())
      ?? await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(data.public_key) as unknown as BufferSource });
    const json = subscription.toJSON() as { endpoint?: string; keys?: { p256dh?: string; auth?: string } };
    if (!json.endpoint || !json.keys?.p256dh || !json.keys.auth) return false;
    await post(subscribeUrl, { endpoint: json.endpoint, keys: { p256dh: json.keys.p256dh, auth: json.keys.auth } }, options.anonymous ? { anonymous: true } : {});
    return true;
  } catch {
    return false;
  }
}
