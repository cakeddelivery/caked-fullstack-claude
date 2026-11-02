import { get, post } from '../ui/api.js';
import { toast, withBusy } from '../ui/components.js';
import { openAttendanceDialog, type Geofence } from './attendance-dialog.js';

type BidState = {
  driver: { bid_status: 'OFF_BID' | 'ON_BID' | 'BREAK' };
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
  const setOn = () => {
    void withBusy(trigger, async () => {
      await post('driver/status', { bid_status: 'ON_BID' });
      toast('Status ON BID Aktif. Siap Menerima Order.', 'success');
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
