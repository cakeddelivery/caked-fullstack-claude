import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { BAR_QUEUES, MENU_QUEUES, latestWaiting, offBarCount, onWaiting, publishWaiting, waitingFor, waitingIn } from '../src/web/ui/waiting.js';

const counts = { driver_applications: 2, interviews_today: 1, driver_changes: 3, driver_leaves: 1, deposits: 4, claims: 5, refunds: 6, voucher_approvals: 1 };
const shell = readFileSync(new URL('../src/web/shell/admin.ts', import.meta.url), 'utf8');
const queues = readFileSync(new URL('../src/modules/dashboard/queues.ts', import.meta.url), 'utf8');

describe('Counts of what waits for a decision, next to the menus', () => {
  beforeEach(() => { publishWaiting({}); });

  it('puts each count on the menu that opens that queue', () => {
    expect(waitingFor('/driver/verifikasi', counts)).toBe(2);
    expect(waitingFor('/driver/perubahan', counts)).toBe(3);
    expect(waitingFor('/keuangan?tab=claims', counts)).toBe(5);
    expect(waitingFor('/laporan?tab=omset', counts)).toBe(0);
  });

  it('counts a queue this account does not decide as nothing', () => {
    expect(waitingFor('/pendaftaran-staf', counts)).toBe(0);
  });

  it('gives a group the sum of its own menus', () => {
    expect(waitingIn(['/driver', '/driver/verifikasi', '/driver/perubahan', '/driver/izin'], counts)).toBe(6);
  });

  it('shows on the phone menu button only what the bottom bar does not show already', () => {
    const menus = ['/driver/verifikasi', '/driver/perubahan', '/driver/izin', '/keuangan?tab=deposits', '/keuangan?tab=claims', '/keuangan?tab=refunds', '/voucher'];
    // Owner: Driver and Verifikasi sit on the bar with their own number.
    expect(offBarCount(menus, ['/dashboard', '/order', '/driver', '/keuangan'], counts)).toBe(3 + 1 + 1);
    // Admin OPS has neither tab, so everything waiting is announced on the menu button.
    expect(offBarCount(menus, ['/dashboard', '/order', '/absensi', '/live'], counts)).toBe(2 + 3 + 1 + 4 + 5 + 6 + 1);
  });

  it('names only queues the server counts, and only menus that exist', () => {
    const known = [...queues.matchAll(/\{ key: '([a-z_]+)'/g)].map((match) => match[1]);
    const used = [...Object.values(MENU_QUEUES), ...Object.values(BAR_QUEUES)].flat();
    expect(used.filter((key) => !known.includes(key))).toEqual([]);
    // Every queue has a menu that shows it; today's interviews are a dot on the Interview tab.
    expect(known.filter((key) => key !== 'interviews_today' && !Object.values(MENU_QUEUES).flat().includes(key!))).toEqual([]);
    for (const path of Object.keys(MENU_QUEUES)) {
      const tab = path.split('?tab=')[1];
      expect(shell, path).toContain(tab ? "'" + tab + "'" : "path: '" + path + "'");
    }
  });

  it('hands every new count to the screens that show it, until they leave the page', () => {
    const host = { isConnected: true };
    const seen: number[] = [];
    publishWaiting({ deposits: 1 });
    onWaiting(host, (now) => { seen.push(now.deposits ?? 0); });
    publishWaiting({ deposits: 2 });
    host.isConnected = false;
    publishWaiting({ deposits: 3 });
    host.isConnected = true;
    publishWaiting({ deposits: 4 });
    expect(seen).toEqual([2]);
    expect(latestWaiting()).toEqual({ deposits: 4 });
  });
});
