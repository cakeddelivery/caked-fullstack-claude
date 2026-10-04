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
  const { data } = await get<BidState>('driver/home');
  if (data.driver.bid_status === 'ON_BID') { onDone(); return; }
  const setOn = () => {
    void withBusy(trigger, async () => {
      await post('driver/status', { bid_status: 'ON_BID' });
      toast('Status ON BID aktif. Siap menerima order.', 'success');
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
