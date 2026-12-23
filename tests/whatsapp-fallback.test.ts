import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { MessageError, type MessageSender } from '../src/adapters/messaging.js';
import { disabledPushSender } from '../src/adapters/push.js';
import { createDatabase } from '../src/db/client.js';
import { notificationOutbox, pushSubscriptions, users } from '../src/db/schema.js';
import { enqueueMessage, runOutboxOnce } from '../src/modules/notifications/outbox.js';
import { createArea, createDriver, expireWaitingMessages, prepareDatabase, requireTestDatabase } from './helpers.js';

const databaseUrl = requireTestDatabase();
const broken: MessageSender = { enabled: true, async sendText() { throw new MessageError('INVALID_TARGET', 'device disconnected'); } };

describe.skipIf(!databaseUrl)('Jalur cadangan saat WhatsApp gagal', () => {
  const resources = createDatabase(databaseUrl!);
  const db = resources.db;
  let withPush: { userId: string }; let withoutPush: { userId: string };
  const phoneOf = async (userId: string) => (await db.select({ phone: users.whatsappNumber }).from(users).where(eq(users.id, userId)))[0]!.phone;
  const rows = (key: string) => db.select().from(notificationOutbox).where(eq(notificationOutbox.dedupeKey, key));
  const fail = async (kind: string, to: string, key: string) => {
    await enqueueMessage(db, { kind, recipient: to, body: 'Saldo Anda menipis.\nMohon top-up.', dedupeKey: key });
    await runOutboxOnce(db, broken, disabledPushSender, { now: new Date(Date.now() + 1000), limit: 500 });
    return (await rows(key))[0]!;
  };

  beforeAll(async () => {
    await prepareDatabase(db);
    await expireWaitingMessages(db);
    // Other test files leave queued messages behind; start from an empty queue so one pass reaches the messages below.
    await db.delete(notificationOutbox);
    const areaId = await createArea(db, 'FBK');
    withPush = await createDriver(db, areaId, {});
    withoutPush = await createDriver(db, areaId, {});
    await db.insert(pushSubscriptions).values({ ownerType: 'USER', ownerId: withPush.userId, endpoint: 'https://push.example/' + withPush.userId, p256dh: 'x', auth: 'y' });
  });
  afterAll(async () => { await resources.client.end(); });

  it('sends the same news as a push when WhatsApp fails for good and the account has push', async () => {
    const message = await fail('LOW_BALANCE', await phoneOf(withPush.userId), 'fbk:a:' + Date.now());
    expect(message.status).toBe('FAILED');
    const [copy] = await rows('wa-fallback:' + message.id);
    expect(copy).toMatchObject({ channel: 'PUSH', recipient: 'user:' + withPush.userId, status: 'PENDING' });
    expect(JSON.parse(copy!.body)).toMatchObject({ title: 'Pesan WhatsApp Tidak Terkirim', body: 'Saldo Anda menipis. Mohon top-up.' });
  });

  it('does nothing for an account without push, a number that is not an account, or a code and security notice', async () => {
    const noPush = await fail('LOW_BALANCE', await phoneOf(withoutPush.userId), 'fbk:b:' + Date.now());
    expect(await rows('wa-fallback:' + noPush.id)).toHaveLength(0);
    const stranger = await fail('LOW_BALANCE', '+6281299990001', 'fbk:c:' + Date.now());
    expect(await rows('wa-fallback:' + stranger.id)).toHaveLength(0);
    const secret = await fail('STEP_UP_PIN_LOCKED', await phoneOf(withPush.userId), 'fbk:d:' + Date.now());
    expect(await rows('wa-fallback:' + secret.id)).toHaveLength(0);
  });
});
