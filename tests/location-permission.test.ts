import { describe, expect, it } from 'vitest';
import { diagnoseLocation, roughPointWarning } from '../src/shared/office-check.js';

const office = { latitude: -7.1194, longitude: 112.4094, radius_m: 50 };
const at = (latitude: number, accuracy_m = 15) => ({ latitude, longitude: 112.4094, accuracy_m });

describe('Izin Lokasi (Cak Ed, 27 Des 2026)', () => {
  it('names what stands between the admin and Absen', () => {
    const check = (input: Partial<Parameters<typeof diagnoseLocation>[0]>) => diagnoseLocation({ permission: 'granted', position: null, fault: null, office, ...input });
    expect(check({ permission: 'denied', fault: 'DENIED' }).verdict).toContain('Izin Lokasi');
    expect(check({ fault: 'TIMEOUT' }).verdict).toContain('GPS');
    expect(check({ position: at(-7.1194, 400) })).toMatchObject({ ready: false, distance: 0 });
    const far = check({ position: at(-7.12196) });
    expect(far.ready).toBe(false);
    expect(far.distance).toBeGreaterThan(280);
    expect(far.steps.at(-1)).toContain('Owner');
    expect(check({ position: at(-7.11942) })).toMatchObject({ ready: true, verdict: 'Siap absen.', steps: [] });
    expect(check({ position: at(-7.2), office: null }).ready).toBe(true);
  });

  it('warns the Owner before a rough point is saved', () => {
    expect(roughPointWarning(null)).toBeNull();
    expect(roughPointWarning(18)).toBeNull();
    expect(roughPointWarning(250)).toContain('±250 m');
  });
});
