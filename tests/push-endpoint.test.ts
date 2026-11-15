import { describe, expect, it } from 'vitest';
import { isAllowedPushEndpoint } from '../src/modules/push/service.js';

describe('push endpoint allow-list (SSRF guard)', () => {
  it('accepts the browser vendors push services over https', () => {
    for (const url of ['https://fcm.googleapis.com/fcm/send/abc', 'https://web.push.apple.com/xyz', 'https://updates.push.services.mozilla.com/wpush/v2/abc', 'https://wns2-par02p.notify.windows.com/w/?token=1']) expect(isAllowedPushEndpoint(url)).toBe(true);
  });
  it('rejects internal addresses, plain http, credentials, odd ports and look-alike hosts', () => {
    for (const url of ['http://fcm.googleapis.com/x', 'https://127.0.0.1/x', 'https://localhost/x', 'http://169.254.169.254/latest', 'https://evilfcm.googleapis.com.attacker.test/x', 'https://user@fcm.googleapis.com/x', 'https://fcm.googleapis.com:8443/x', 'https://push.example.test/x', 'not a url']) expect(isAllowedPushEndpoint(url)).toBe(false);
  });
  it('allows .test hosts only when asked (test environment)', () => { expect(isAllowedPushEndpoint('https://push.example.test/x', true)).toBe(true); });
});
