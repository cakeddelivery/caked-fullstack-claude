import { get, post } from '../ui/api.js';
import { toast, withBusy } from '../ui/components.js';
import { ensureDevice } from '../ui/device-permissions.js';
import { rupiah } from '../ui/format.js';
import { warmGps, type Position } from '../ui/gps.js';
import { openAttendanceDialog, type Geofence } from './attendance-dialog.js';

export const ON_BID_MESSAGE = 'Status ON BID Aktif. Semoga Dalam Setiap Sentimeter Bergeraknya Roda, Ada Rezeki Yang Barokah Untuk Kita Semua. Semangat Ya Buat Hari Ini, Bismillah!!!';

export type BidState = {
  driver: { bid_status: 'OFF_BID' | 'ON_BID' | 'BREAK'; balance: number };
  min_on_bid_balance: number;
  attendance: { checked_in: boolean };
  geofence: Geofence;
};

/**
 * The only way to ON BID in the driver app, for Beranda's switch and for the "ON BID Diperlukan" popup of Order Baru: minimum saldo, the camera
 * and a position from the phone's GPS (Cak Ed, 22 Des 2026: no ON BID while it is off), then the attendance camera when the driver
 * has not checked in today. The server checks saldo, attendance and position again. `onDone` runs once the driver is ON BID.
 */
export async function turnOnBid(state: BidState, trigger: HTMLButtonElement | null, onDone: () => void, onAttendanceMissing?: () => void): Promise<void> {
  if (state.driver.balance < state.min_on_bid_balance) {
    toast('Saldo Anda ' + rupiah(state.driver.balance) + ' — Saldo Minimal ON BID ' + rupiah(state.min_on_bid_balance) + '. Top-up Dulu Sampai Diverifikasi.', 'error');
    return;
  }
  const position = await withBusy(trigger, () => ensureDevice({ title: 'Siapkan HP Untuk ON BID', camera: true }));
  if (!position) return;
  const setOn = (at: Position): void => {
    void withBusy(trigger, async () => {
      await post('driver/status', { bid_status: 'ON_BID', ...at });
      toast(ON_BID_MESSAGE, 'success');
      onDone();
    }, (error) => {
      toast(error.message, 'error');
      if (error.code === 'ATTENDANCE_REQUIRED') onAttendanceMissing?.();
    });
  };
  if (state.driver.bid_status === 'OFF_BID' && !state.attendance.checked_in) { openAttendanceDialog({ type: 'CHECK_IN', geofence: state.geofence, position, onDone: (at) => setOn(at ?? position) }); return; }
  setOn(position);
}

/** The same from a screen that does not hold the driver's status yet. */
export async function switchOnBid(trigger: HTMLButtonElement | null, onDone: () => void): Promise<void> {
  // Looks for the phone's position while the driver's status is being fetched.
  warmGps();
  // Driver hits unstable connections most often (AGENTS.md notes Driver's limited offline mode) — this read used to
  // run unguarded, so a failure left the toggle stuck with no toast and no re-enabled button at all.
  const result = await withBusy(trigger, () => get<BidState>('driver/home'));
  if (!result) return;
  if (result.data.driver.bid_status === 'ON_BID') { onDone(); return; }
  await turnOnBid(result.data, trigger, onDone);
}
