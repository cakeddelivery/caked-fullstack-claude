import { describe, expect, it } from 'vitest';
import { panelChatAlreadyIn, panelPhoneKey, panelPhoneOnly, panelTodayVisible } from '../src/shared/panel-order.js';
import { adminOrderListQuery, adminOrderSchema } from '../src/modules/orders/contracts.js';

const baseOrder = {
  service_code: 'ED_FOOD', customer_name: 'Budi', customer_whatsapp: '081234567890',
  pickup: { address: 'Warung Bu Sari Lamongan' },
  destination: { address: 'Jl. Sunan Drajat No. 10', region_name: 'Lamongan Kota' },
  payment_method: 'CASH_COD',
} as const;

describe('panel order helpers (Cak Ed, 30 Des 2026)', () => {
  it('accepts only a real Indonesian mobile as a phone-only drag', () => {
    expect(panelPhoneOnly('0812 3456 7890')).toBe('081234567890');
    expect(panelPhoneOnly('+62 812-3456-7890')).toBe('081234567890');
    expect(panelPhoneOnly('123456789')).toBeNull();
    expect(panelPhoneOnly('081234567890 order nasi')).toBeNull();
  });

  it('treats 08…, +628… and 8… as the same customer', () => {
    expect(panelPhoneKey('081234567890')).toBe(panelPhoneKey('+62 812-3456-7890'));
    expect(panelPhoneKey('81234567890')).toBe(panelPhoneKey('081234567890'));
  });

  it('detects a chat dragged or pasted twice', () => {
    expect(panelChatAlreadyIn('Pesan nasi goreng 2\nAlamat Lamongan', '  pesan   nasi goreng 2 ')).toBe(true);
    expect(panelChatAlreadyIn('Pesan nasi goreng 2', 'Pesan mie goreng 1')).toBe(false);
  });

  it('shows today, bookings ahead, and unfinished earlier orders only', () => {
    const today = '2026-12-30';
    expect(panelTodayVisible({ status: 'COMPLETED', created_at: '2026-12-30T02:00:00Z' }, today)).toBe(true);
    expect(panelTodayVisible({ status: 'COMPLETED', created_at: '2026-12-29T02:00:00Z' }, today)).toBe(false);
    expect(panelTodayVisible({ status: 'WAITING_ADMIN', created_at: '2026-12-29T02:00:00Z' }, today)).toBe(true);
    expect(panelTodayVisible({ status: 'ASSIGNED', created_at: '2026-12-28T02:00:00Z', scheduled_pickup_at: '2027-01-02T02:00:00Z' }, today)).toBe(true);
    expect(panelTodayVisible({ status: 'CANCELLED', created_at: '2026-12-28T02:00:00Z', scheduled_pickup_at: '2027-01-02T02:00:00Z' }, today)).toBe(false);
  });
});

describe('panel assignment contract', () => {
  it('manual assignment needs a driver, auction forbids one', () => {
    expect(adminOrderSchema.safeParse({ ...baseOrder, assignment_mode: 'MANUAL', entry_source: 'PANEL' }).success).toBe(false);
    expect(adminOrderSchema.safeParse({ ...baseOrder, assignment_mode: 'MANUAL', entry_source: 'PANEL', driver_id: '00000000-0000-4000-8000-000000000001' }).success).toBe(true);
    expect(adminOrderSchema.safeParse({ ...baseOrder, assignment_mode: 'AUCTION_GACOR', entry_source: 'PANEL' }).success).toBe(true);
    expect(adminOrderSchema.safeParse({ ...baseOrder, assignment_mode: 'AUCTION_GACOR', driver_id: '00000000-0000-4000-8000-000000000001' }).success).toBe(false);
  });

  it('panel status scope parses', () => {
    expect(adminOrderListQuery.parse({ scope: 'PANEL_TODAY', status: 'WAITING_ADMIN' }).scope).toBe('PANEL_TODAY');
  });
});
