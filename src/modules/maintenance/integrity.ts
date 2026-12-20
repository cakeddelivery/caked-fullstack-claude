import type { Database } from '../../db/client.js';
import { businessDate } from '../../shared/time.js';
import { journalEntries, trialBalance, type JournalEntry } from '../accounting/journal.js';
import { findBalanceMismatches } from './balance-audit.js';

export type IntegrityIssue = {
  kind: 'JOURNAL_ENTRY_UNBALANCED' | 'TRIAL_BALANCE_UNBALANCED' | 'BALANCE_SHEET_UNBALANCED' | 'DRIVER_SUM' | 'DRIVER_LAST_ENTRY' | 'MERCHANT_LAST_SETTLEMENT';
  label: string;
  detail: string;
};

const rupiah = (value: number) => 'Rp' + value.toLocaleString('id-ID');

/** Pure: every journal entry must carry equal debit and credit, and no line may be negative. */
export function unbalancedEntries(entries: JournalEntry[]): IntegrityIssue[] {
  const issues: IntegrityIssue[] = [];
  for (const entry of entries) {
    const debit = entry.lines.reduce((sum, line) => sum + line.debit, 0);
    const credit = entry.lines.reduce((sum, line) => sum + line.credit, 0);
    const negative = entry.lines.some((line) => line.debit < 0 || line.credit < 0);
    if (debit !== credit || negative) issues.push({ kind: 'JOURNAL_ENTRY_UNBALANCED', label: entry.date + ' ' + entry.source, detail: entry.description + ': debit ' + rupiah(debit) + ', kredit ' + rupiah(credit) + (negative ? ' (ada baris negatif)' : '') });
  }
  return issues;
}

const KIND_LABEL: Record<IntegrityIssue['kind'], string> = {
  JOURNAL_ENTRY_UNBALANCED: 'Jurnal tidak seimbang',
  TRIAL_BALANCE_UNBALANCED: 'Neraca Saldo tidak seimbang',
  BALANCE_SHEET_UNBALANCED: 'Neraca tidak seimbang',
  DRIVER_SUM: 'Saldo driver tidak sama dengan jumlah mutasi',
  DRIVER_LAST_ENTRY: 'Saldo driver tidak sama dengan saldo mutasi terakhir',
  MERCHANT_LAST_SETTLEMENT: 'Saldo merchant tidak sama dengan catatan terakhir',
};

/**
 * Read-only data integrity check (persiapan rilis 1 Jan 2027): the books must balance end to end and every stored saldo must equal its own ledger.
 * Used by the nightly job (WhatsApp to the Owner) and by scripts/check-integrity.ts during the rehearsals and on release day.
 */
export async function findIntegrityIssues(db: Database, now = new Date()): Promise<IntegrityIssue[]> {
  const today = businessDate(now);
  const issues: IntegrityIssue[] = unbalancedEntries(await journalEntries(db, null, today));
  const trial = await trialBalance(db, '2000-01-01', today);
  if (!trial.totals.balanced) issues.push({ kind: 'TRIAL_BALANCE_UNBALANCED', label: 'sampai ' + today, detail: 'debit ' + rupiah(trial.totals.debit) + ', kredit ' + rupiah(trial.totals.credit) });
  if (!trial.balance_sheet.balanced) issues.push({ kind: 'BALANCE_SHEET_UNBALANCED', label: 'sampai ' + today, detail: 'aset ' + rupiah(trial.balance_sheet.assets) + ', kewajiban ' + rupiah(trial.balance_sheet.liabilities) + ', ekuitas ' + rupiah(trial.balance_sheet.equity) });
  for (const row of await findBalanceMismatches(db)) issues.push({ kind: row.kind, label: row.label, detail: 'tersimpan ' + rupiah(row.stored) + ', seharusnya ' + rupiah(row.expected) });
  return issues;
}

export function integrityMessage(issues: IntegrityIssue[]): string {
  const lines = issues.slice(0, 10).map((issue) => '- ' + KIND_LABEL[issue.kind] + ': ' + issue.label + ' (' + issue.detail + ')');
  const more = issues.length > 10 ? ['- dan ' + (issues.length - 10) + ' lainnya'] : [];
  return ['Peringatan pemeriksaan data Cak Ed:', ...lines, ...more, '', 'Mohon dicek di menu Laporan dan Keuangan sebelum ada transaksi berikutnya pada akun tersebut.'].join('\n');
}
