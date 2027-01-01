import { randomBytes, timingSafeEqual } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { checkFonnteDevice, type DeviceCheck } from '../../adapters/messaging.js';
import type { Config } from '../../config/env.js';
import type { Database } from '../../db/client.js';
import { appSettings } from '../../db/schema.js';
import { writeAudit } from '../../shared/audit.js';
import { AppError } from '../../shared/errors.js';
import { hashToken, normalizeWhatsapp, openValue, sealValue } from '../../shared/security.js';
import { authorize } from '../rbac/policy.js';
import type { MessagingSettings } from '../settings/messaging.js';
import type { Principal } from './service.js';

const KEY = 'whatsapp_login';
/** Kept apart from the settings row: the webhook writes it all day and must never overwrite a change the Owner is saving. */
const SEEN_KEY = 'whatsapp_login_seen';
const PURPOSE_TOKEN = 'whatsapp-login-token';
const PURPOSE_SECRET = 'whatsapp-login-webhook';
const CACHE_MS = 10_000;
const DEVICE_CACHE_MS = 30_000;
/** A sign-in page never waits longer than this for Fonnte's answer; the check itself goes on in the background. */
const DEVICE_WAIT_MS = 1_500;
/** Fonnte not answering is often a hiccup, so the last good answer counts for a while before the button goes away. */
const DEVICE_GRACE_MS = 5 * 60_000;
const SEEN_EVERY_MS = 60_000;
const PHONE = /^\+[1-9]\d{7,14}$/;

type Stored = { enabled: boolean; token_sealed: string | null; number: string; secret_sealed: string; configured_at: string };
type Seen = { at: string; from: string };
type DeviceState = 'CONNECTED' | 'DISCONNECTED' | 'TOKEN_REJECTED' | 'UNREACHABLE';
type DeviceReading = { at: number; state: DeviceState; number: string | null; lastGoodAt: number };

/** +628123456789 as 0812•••789: enough to recognise one's own number, not enough to collect customers' numbers. */
export const maskPhone = (phone: string): string => {
  const local = phone.replace(/^\+62/, '0');
  return local.slice(0, 4) + '•••' + local.slice(-3);
};
const numberOf = (raw: string | null): string | null => {
  const number = raw ? normalizeWhatsapp(raw) : '';
  return PHONE.test(number) ? number : null;
};

/**
 * Owner settings of the reversed WhatsApp sign-in (Cak Ed, 1 Jan 2027): the person sends a code to our number instead of us
 * sending one to them. Holds the receiving number, the secret in the webhook address and the on/off switch (off by default).
 */
export function createWaLoginSettings(db: Database, config: Config, messaging: Pick<MessagingSettings, 'otpConfig'>, options: { fetcher?: typeof fetch } = {}) {
  let cache: { at: number; stored: Stored | null; seen: Seen | null } | null = null;
  let device: DeviceReading | null = null;
  let checking: Promise<void> | null = null;
  let seenWrittenAt = 0;

  async function load(): Promise<{ stored: Stored | null; seen: Seen | null }> {
    if (cache && Date.now() - cache.at < CACHE_MS) return cache;
    const rows = await db.select().from(appSettings).where(sql`${appSettings.key} in (${KEY}, ${SEEN_KEY})`);
    const valueOf = (key: string) => rows.find((row) => row.key === key)?.value;
    cache = { at: Date.now(), stored: (valueOf(KEY) as Stored | undefined) ?? null, seen: (valueOf(SEEN_KEY) as Seen | undefined) ?? null };
    return cache;
  }
  const forget = () => { cache = null; device = null; seenWrittenAt = 0; };

  async function tokenOf(stored: Pick<Stored, 'token_sealed'>): Promise<string | null> {
    if (stored.token_sealed) return openValue(stored.token_sealed, config.tokenSecret, PURPOSE_TOKEN);
    return (await messaging.otpConfig()).fonnteToken ?? null;
  }

  async function readDevice(stored: Stored): Promise<void> {
    const before = device;
    let state: DeviceState = 'UNREACHABLE';
    let number: string | null = before?.number ?? null;
    try {
      const token = await tokenOf(stored);
      if (!token) state = 'TOKEN_REJECTED';
      else {
        const answer = await checkFonnteDevice(token, options);
        state = !answer.valid ? 'TOKEN_REJECTED' : answer.connected ? 'CONNECTED' : 'DISCONNECTED';
        number = numberOf(answer.number);
      }
    } catch { /* stays UNREACHABLE */ }
    const now = Date.now();
    device = { at: now, state, number, lastGoodAt: state === 'CONNECTED' ? now : state === 'UNREACHABLE' ? before?.lastGoodAt ?? 0 : 0 };
  }

  /** The last known state, refreshed in the background; only the very first reader waits, and only briefly. */
  async function deviceReading(stored: Stored, wait = DEVICE_WAIT_MS): Promise<DeviceReading | null> {
    if (!device || Date.now() - device.at >= DEVICE_CACHE_MS) {
      checking ??= readDevice(stored).finally(() => { checking = null; });
      if (!device) {
        let timer: NodeJS.Timeout | undefined;
        await Promise.race([checking, new Promise<void>((resolve) => { timer = setTimeout(resolve, wait); })]);
        clearTimeout(timer);
      }
    }
    return device;
  }

  const received = (stored: Stored, seen: Seen | null): boolean => Boolean(seen && Date.parse(seen.at) >= Date.parse(stored.configured_at));

  /**
   * People tapped the button, sent nothing that arrived, and nothing else arrived either: Fonnte may still call the device
   * connected while WhatsApp holds the number back. Counts only the last half hour, so the button comes back by itself.
   */
  async function silent(seen: Seen | null): Promise<boolean> {
    const [row] = await db.execute<{ lost: number; places: number; since: string | null }>(sql`
      select count(*)::int as lost, count(distinct ip_hash)::int as places, min(issued_at) as since from wa_login_challenges
      where issued_at > now() - interval '30 minutes' and expires_at < now() and opened_at is not null and verified_at is null and issue is null`);
    if (!row?.since || row.lost < 4 || row.places < 3) return false;
    return !seen || Date.parse(seen.at) < new Date(row.since).getTime();
  }

  const admin = (principal: Principal, elevated: boolean) => authorize(db, principal.userId, principal.sessionId, 'masterdata.manage', elevated);

  async function save(stored: Stored, actorId: string): Promise<void> {
    await db.insert(appSettings).values({ key: KEY, value: stored, updatedBy: actorId }).onConflictDoUpdate({ target: appSettings.key, set: { value: stored, updatedBy: actorId, updatedAt: new Date() } });
    forget();
  }
  const webhookUrl = (stored: Stored): string => {
    const secret = openValue(stored.secret_sealed, config.tokenSecret, PURPOSE_SECRET);
    if (!secret) throw new AppError(409, 'INVALID_STATE', 'Kunci webhook tidak terbaca. Buat kunci baru.');
    return config.allowedOrigin.replace(/\/+$/, '') + '/api/v1/webhooks/fonnte/' + secret;
  };
  const newSecret = () => sealValue(randomBytes(32).toString('base64url'), config.tokenSecret, PURPOSE_SECRET);

  /** Admins and drivers who would have no way in once their WhatsApp code is gone: no password and no email for Google. */
  async function withoutOtherWay(): Promise<{ total: number; names: string[] }> {
    const rows = await db.execute<{ name: string }>(sql`
      select distinct u.id, u.display_name as name from users u
      join user_roles ur on ur.user_id = u.id and ur.status = 'ACTIVE' and ur.revoked_at is null and ur.deleted_at is null
      join roles r on r.id = ur.role_id and r.code in ('OWNER', 'OPS_ADMIN', 'HRD', 'FINANCE_ADMIN', 'DRIVER')
      left join drivers d on d.user_id = u.id and d.deleted_at is null
      where u.deleted_at is null and u.status = 'ACTIVE' and u.email is null and (d.id is null or d.status in ('ACTIVE', 'TRAINING'))
        and not exists (select 1 from user_passwords p where p.user_id = u.id) order by name`);
    return { total: rows.length, names: rows.slice(0, 20).map((row) => row.name) };
  }

  async function view() {
    const { stored, seen } = await load();
    const reading = stored ? await deviceReading(stored, 8_000) : null;
    return {
      configured: Boolean(stored), enabled: stored?.enabled ?? false, number: stored?.number ?? null, own_device: Boolean(stored?.token_sealed),
      device_state: reading?.state ?? null, received_at: stored && received(stored, seen) ? seen!.at : null, received_from: stored && received(stored, seen) ? seen!.from : null,
      shown: stored ? await available() : false, without_other_way: await withoutOtherWay(),
    };
  }

  /** Whether the button may be shown right now: switched on, the webhook has proven itself, and the number can receive. */
  async function available(): Promise<boolean> {
    const { stored, seen } = await load();
    if (!stored?.enabled || !received(stored, seen)) return false;
    const reading = await deviceReading(stored);
    // No answer yet is not bad news: the webhook worked before, and the next page load knows more.
    if (reading && reading.state !== 'CONNECTED' && !(reading.state === 'UNREACHABLE' && Date.now() - reading.lastGoodAt < DEVICE_GRACE_MS)) return false;
    if (reading?.number && reading.number !== stored.number) return false;
    return !(await silent(seen));
  }

  return {
    available,
    /** The switch itself, whatever the number's health: with it on, WhatsApp codes are no longer sent to anyone. */
    async enabled(): Promise<boolean> { return (await load()).stored?.enabled ?? false; },
    async receiver(): Promise<string | null> { return (await load()).stored?.number ?? null; },

    async webhookSecretMatches(given: string): Promise<boolean> {
      const { stored } = await load();
      const secret = stored ? openValue(stored.secret_sealed, config.tokenSecret, PURPOSE_SECRET) : null;
      if (!secret) return false;
      return timingSafeEqual(Buffer.from(hashToken(given, config.tokenSecret)), Buffer.from(hashToken(secret, config.tokenSecret)));
    },
    /** Notes that a genuine message came in (time and masked sender only, never the text). */
    async markReceived(sender: string | null): Promise<void> {
      const { stored, seen } = await load();
      if (!stored) return;
      if (received(stored, seen) && Date.now() - seenWrittenAt < SEEN_EVERY_MS) return;
      seenWrittenAt = Date.now();
      const value: Seen = { at: new Date().toISOString(), from: sender ? maskPhone(sender) : 'Nomor Tidak Terbaca' };
      await db.insert(appSettings).values({ key: SEEN_KEY, value }).onConflictDoUpdate({ target: appSettings.key, set: { value, updatedAt: new Date() } });
      if (cache) cache = { ...cache, seen: value };
    },

    async status(principal: Principal) { await admin(principal, false); return view(); },

    /** Picks the receiving number (its own Fonnte device, or the main one with `token: null`) and answers with the webhook address to paste in Fonnte. */
    async connect(principal: Principal, input: { token?: string | null | undefined }, requestId: string) {
      const actor = await admin(principal, true);
      const { stored: before } = await load();
      const tokenSealed = input.token === undefined ? before?.token_sealed ?? null : input.token === null ? null : sealValue(input.token, config.tokenSecret, PURPOSE_TOKEN);
      const token = await tokenOf({ token_sealed: tokenSealed });
      if (!token) throw new AppError(422, 'NOT_CONFIGURED', 'Token Fonnte belum ada. Isi token perangkat penerima.');
      let answer: DeviceCheck;
      try { answer = await checkFonnteDevice(token, options); }
      catch (error) { throw new AppError(502, 'PROVIDER_ERROR', error instanceof Error ? error.message : 'Fonnte tidak dapat dihubungi.'); }
      if (!answer.valid) throw new AppError(422, 'TOKEN_REJECTED', answer.message);
      const number = numberOf(answer.number);
      if (!number) throw new AppError(422, 'NUMBER_UNKNOWN', 'Fonnte tidak menyebutkan nomor perangkat ini.');
      const same = before?.number === number;
      const stored: Stored = {
        // Another number has to prove itself again before anyone depends on it.
        enabled: same ? before.enabled : false, token_sealed: tokenSealed, number, secret_sealed: before?.secret_sealed ?? newSecret(), configured_at: same ? before.configured_at : new Date().toISOString(),
      };
      await save(stored, actor.user.id);
      await writeAudit(db, { correlationId: requestId, actorId: actor.user.id, action: 'settings.whatsapp_login.connected', entityType: 'app_setting', entityId: null, before: { number: before?.number ?? null }, after: { number, own_device: Boolean(tokenSealed) } });
      return { ...(await view()), webhook_url: webhookUrl(stored) };
    },

    /** A new secret: the old webhook address stops working at once, and the button stays hidden until the new one has received a message. */
    async rotate(principal: Principal, requestId: string) {
      const actor = await admin(principal, true);
      const { stored: before } = await load();
      if (!before) throw new AppError(409, 'INVALID_STATE', 'Hubungkan nomor penerima lebih dulu.');
      const stored: Stored = { ...before, secret_sealed: newSecret(), configured_at: new Date().toISOString() };
      await save(stored, actor.user.id);
      await writeAudit(db, { correlationId: requestId, actorId: actor.user.id, action: 'settings.whatsapp_login.secret_rotated', entityType: 'app_setting', entityId: null });
      return { ...(await view()), webhook_url: webhookUrl(stored) };
    },

    async setEnabled(principal: Principal, enabled: boolean, requestId: string) {
      const actor = await admin(principal, true);
      forget();
      const { stored, seen } = await load();
      if (!stored) throw new AppError(409, 'INVALID_STATE', 'Hubungkan nomor penerima lebih dulu.');
      if (enabled && !received(stored, seen)) throw new AppError(409, 'WEBHOOK_UNPROVEN', 'Belum ada pesan masuk yang diterima. Pasang alamat webhook di Fonnte, lalu kirim satu pesan ke nomor penerima.');
      if (enabled) {
        const reading = await deviceReading(stored, 15_000);
        if (reading?.state !== 'CONNECTED') throw new AppError(409, 'DEVICE_NOT_CONNECTED', 'Nomor penerima belum terhubung di Fonnte.');
      }
      await save({ ...stored, enabled }, actor.user.id);
      await writeAudit(db, { correlationId: requestId, actorId: actor.user.id, action: 'settings.whatsapp_login.switched', entityType: 'app_setting', entityId: null, before: { enabled: stored.enabled }, after: { enabled } });
      return view();
    },
  };
}
export type WaLoginSettings = ReturnType<typeof createWaLoginSettings>;
