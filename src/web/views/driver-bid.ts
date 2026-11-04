import { get, post } from '../ui/api.js';
import { toast, withBusy } from '../ui/components.js';
import { openAttendanceDialog, type Geofence } from './attendance-dialog.js';

/** Mirrors LOW_BALANCE_BLOCK in src/modules/finance/ledger.ts; the server enforces it too. */
const LOW_BALANCE_BLOCK = 7_000;
export const ON_BID_MESSAGE = 'Status ON BID Aktif. Semangat Hari Ini, Setiap Antaran Adalah Langkah Menuju Rezeki Yang Barokah!';

type BidState = {
  driver: { bid_status: 'OFF_BID' | 'ON_BID' | 'BREAK'; balance: number };
  attendance: { checked_in: boolean };
  geofence: Geofence;
};

/**
 * Turns ON BID the same way Beranda's switch does: while OFF BID and not yet checked in today, the attendance camera
 * opens first and ON BID follows it. `onDone` runs once the driver is ON BID.
 */
export async function switchOnBid(trigger: HTMLButtonElement | null, onDone: () => void): Promise<void> {
  // Driver hits unstable connections most often (AGENTS.md notes Driver's limited offline mode) — this read used to
  // run unguarded, so a failure left the toggle stuck with no toast and no re-enabled button at all.
  const result = await withBusy(trigger, () => get<BidState>('driver/home'));
  if (!result) return;
  const { data } = result;
  if (data.driver.bid_status === 'ON_BID') { onDone(); return; }
  if (data.driver.balance <= LOW_BALANCE_BLOCK) {
    toast('Saldo Anda Rp' + data.driver.balance.toLocaleString('id-ID') + ' — ON BID Nonaktif Sampai Top-up Diverifikasi.', 'error');
    return;
  }
  const setOn = () => {
    void withBusy(trigger, async () => {
      await post('driver/status', { bid_status: 'ON_BID' });
      toast(ON_BID_MESSAGE, 'success');
      onDone();
    }, (error) => {
      toast(error.message, 'error');
    });
  };
  if (data.driver.bid_status === 'OFF_BID' && !data.attendance.checked_in) {
    openAttendanceDialog({ type: 'CHECK_IN', geofence: data.geofence, onDone: setOn });
    return;
  }
  setOn();
}
