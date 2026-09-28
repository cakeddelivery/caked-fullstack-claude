import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { createDatabase } from '../src/db/client.js';
import { prepareDatabase, requireTestDatabase, testConfig, uniquePhone } from './helpers.js';
import { buildApp } from '../src/app.js';

const databaseUrl = requireTestDatabase();

describe.skipIf(!databaseUrl)('WhatsApp OTP frozen (PostgreSQL integration)', () => {
  const resources = createDatabase(databaseUrl!);
  let frozen: Awaited<ReturnType<typeof buildApp>>;
  let open: Awaited<ReturnType<typeof buildApp>>;
  let counter = 0;
  const ip = () => `10.60.${Math.floor(++counter / 250)}.${counter % 250}`;
  beforeAll(async () => {
    await prepareDatabase(resources.db);
    frozen = await buildApp({ ...testConfig(databaseUrl!, '/tmp/wa-frozen', 3091), whatsappOtpEnabled: false });
    open = await buildApp(testConfig(databaseUrl!, '/tmp/wa-open', 3090));
  });
  afterAll(async () => { await frozen.close(); await open.close(); await resources.client.end(); });

  it('refuses to request or verify a WhatsApp code and to convert a guest, with a clear message', async () => {
    const request = await frozen.inject({ method: 'POST', url: '/api/v1/auth/otp/request', payload: { whatsapp_number: uniquePhone(), purpose: 'LOGIN' }, remoteAddress: ip() });
    expect(request.statusCode).toBe(503);
    expect(request.json().error.code).toBe('WHATSAPP_OTP_FROZEN');
    const verify = await frozen.inject({ method: 'POST', url: '/api/v1/auth/otp/verify', payload: { challenge_id: randomUUID(), otp: '123456', device: { name: 'x', platform: 'test' } }, remoteAddress: ip() });
    expect(verify.statusCode).toBe(503);
    expect(verify.json().error.code).toBe('WHATSAPP_OTP_FROZEN');
    const convert = await frozen.inject({ method: 'POST', url: '/api/v1/auth/guest/convert', payload: {}, remoteAddress: ip() });
    expect(convert.statusCode).toBe(503);
  });

  it('reports the freeze in capabilities and leaves guest checkout and email OTP routes untouched', async () => {
    expect((await frozen.inject({ url: '/api/v1/auth/capabilities', remoteAddress: ip() })).json().data.whatsapp_otp).toBe(false);
    expect((await open.inject({ url: '/api/v1/auth/capabilities', remoteAddress: ip() })).json().data.whatsapp_otp).toBe(true);
    const guest = await frozen.inject({ method: 'POST', url: '/api/v1/auth/guest', payload: { whatsapp_number: uniquePhone(), name: 'Pelanggan Tamu' }, remoteAddress: ip() });
    expect(guest.statusCode).toBe(201);
    expect(guest.json().data.session.access_token).toBeTruthy();
  });
});
