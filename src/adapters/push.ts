import webpush from 'web-push';

export type PushTarget = { endpoint: string; p256dh: string; auth: string };
/** `tag` groups notifications of one conversation or order: a newer one replaces the older one on the phone but still rings. */
export type PushPayload = { title: string; body: string; url?: string | null; tag?: string | null };

/** The subscription is gone (404/410) — the caller must revoke the push_subscriptions row, not retry. */
export class PushGone extends Error {}

/** Outgoing Web Push notifications. One interface (mirrors MessageSender in messaging.ts) so tests can substitute a fake sender. */
export interface PushSender {
  readonly enabled: boolean;
  send(target: PushTarget, payload: PushPayload): Promise<void>;
}

export const disabledPushSender: PushSender = {
  enabled: false,
  async send() { throw new PushGone('Push belum dikonfigurasi.'); },
};

/** Real Web Push (RFC 8291 encryption + VAPID JWT), configured from the Owner's VAPID keys. */
export function createWebPushSender(config: { publicKey: string; privateKey: string; subject: string }): PushSender {
  webpush.setVapidDetails(config.subject, config.publicKey, config.privateKey);
  return {
    enabled: true,
    async send(target, payload) {
      try {
        await webpush.sendNotification({ endpoint: target.endpoint, keys: { p256dh: target.p256dh, auth: target.auth } }, JSON.stringify(payload));
      } catch (error) {
        const statusCode = (error as { statusCode?: unknown }).statusCode;
        if (statusCode === 404 || statusCode === 410) throw new PushGone('Subscription sudah tidak valid.');
        throw error;
      }
    },
  };
}
