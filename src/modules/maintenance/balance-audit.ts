import { sql } from 'drizzle-orm';
import type { Database } from '../../db/client.js';

export type BalanceMismatch = { kind: 'DRIVER_SUM' | 'DRIVER_LAST_ENTRY' | 'MERCHANT_LAST_SETTLEMENT'; id: string; label: string; stored: number; expected: number };

/**
 * Read-only reconciliation (audit kesiapan rilis, 8 Nov 2026): the saldo stored on a driver or merchant must equal what its
 * own ledger says. The code writes both in one transaction, so any difference means a bug or a manual change in the database.
 * Finding it the same night is far cheaper than finding it when a driver complains.
 */
export async function findBalanceMismatches(db: Database): Promise<BalanceMismatch[]> {
  const sums = await db.execute<{ id: string; label: string; stored: number; expected: number }>(sql`
    select d.id, d.driver_code as label, d.balance_amount as stored, coalesce(sum(e.amount), 0)::int as expected
    from drivers d left join driver_balance_entries e on e.driver_id = d.id
    group by d.id, d.driver_code, d.balance_amount
    having d.balance_amount <> coalesce(sum(e.amount), 0)`);
  const last = await db.execute<{ id: string; label: string; stored: number; expected: number }>(sql`
    select d.id, d.driver_code as label, d.balance_amount as stored, l.balance_after as expected
    from drivers d
    join lateral (select balance_after from driver_balance_entries e where e.driver_id = d.id order by e.created_at desc, e.id desc limit 1) l on true
    where d.balance_amount <> l.balance_after`);
  const merchants = await db.execute<{ id: string; label: string; stored: number; expected: number }>(sql`
    select m.id, m.id::text as label, m.balance_amount as stored, l.balance_after as expected
    from merchants m
    join lateral (select balance_after from merchant_settlements s where s.merchant_id = m.id order by s.created_at desc, s.id desc limit 1) l on true
    where m.balance_amount <> l.balance_after`);
  const rows = (kind: BalanceMismatch['kind'], list: Iterable<{ id: string; label: string; stored: number; expected: number }>): BalanceMismatch[] => [...list].map((row) => ({ kind, id: row.id, label: row.label, stored: Number(row.stored), expected: Number(row.expected) }));
  return [...rows('DRIVER_SUM', sums), ...rows('DRIVER_LAST_ENTRY', last), ...rows('MERCHANT_LAST_SETTLEMENT', merchants)];
}

const KIND_LABEL: Record<BalanceMismatch['kind'], string> = {
  DRIVER_SUM: 'Saldo driver tidak sama dengan jumlah mutasi',
  DRIVER_LAST_ENTRY: 'Saldo driver tidak sama dengan saldo mutasi terakhir',
  MERCHANT_LAST_SETTLEMENT: 'Saldo merchant tidak sama dengan catatan terakhir',
};

export function balanceAuditMessage(mismatches: BalanceMismatch[]): string {
  const lines = mismatches.slice(0, 10).map((item) => '- ' + KIND_LABEL[item.kind] + ': ' + item.label + ' (tersimpan Rp' + item.stored.toLocaleString('id-ID') + ', seharusnya Rp' + item.expected.toLocaleString('id-ID') + ')');
  const more = mismatches.length > 10 ? ['- dan ' + (mismatches.length - 10) + ' lainnya'] : [];
  return ['Peringatan pencocokan saldo Cak Ed:', ...lines, ...more, '', 'Mohon dicek di menu Keuangan sebelum ada transaksi berikutnya pada akun tersebut.'].join('\n');
}
