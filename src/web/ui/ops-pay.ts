import { h } from './dom.js';
import { dateOnly, rupiah } from './format.js';

/** The Admin OPS parts of a month's pay (Cak Ed, 23 Des 2026), as the recap and the slips show them. */
export type OpsPayDay = { date: string; late_minutes: number; absent: boolean; late_deduction: number; overtime_blocks: number; overtime_amount: number; orders: number; order_incentive: number };
export type OpsPayParts = { late_deduction?: number; overtime_amount?: number; order_incentive_amount?: number; day_details?: OpsPayDay[] };

export function opsPayLines(row: OpsPayParts): string[] {
  return [
    row.order_incentive_amount ? 'Insentif Order ' + rupiah(row.order_incentive_amount) : null,
    row.overtime_amount ? 'Lembur ' + rupiah(row.overtime_amount) : null,
    row.late_deduction ? 'Potong Telat ' + rupiah(row.late_deduction) : null,
  ].filter((line): line is string => line !== null);
}

/** One line per day that differs from a plain paid day. */
export function opsDayLines(days: readonly OpsPayDay[] | undefined): string[] {
  return (days ?? []).map((day) => dateOnly(day.date) + ': ' + [
    day.absent ? 'Telat ' + day.late_minutes + ' Menit, Tidak Digaji' : day.late_deduction ? 'Telat ' + day.late_minutes + ' Menit (-' + rupiah(day.late_deduction) + ')' : null,
    day.overtime_blocks ? 'Lembur ' + day.overtime_blocks * 30 + ' Menit (+' + rupiah(day.overtime_amount) + ')' : null,
    day.order_incentive ? day.orders + ' Order (+' + rupiah(day.order_incentive) + ')' : null,
  ].filter(Boolean).join(', '));
}

/** The month's parts, with the day-by-day detail folded away so a busy month does not stretch the table. */
export function opsPayBlock(row: OpsPayParts): HTMLElement | null {
  const lines = opsPayLines(row);
  const days = opsDayLines(row.day_details);
  if (!lines.length && !days.length) return null;
  const small = (line: string): HTMLElement => h('small', { class: 'ce-hint ce-block' }, line);
  return h('div', null, lines.map(small), days.length ? h('details', null, h('summary', null, h('small', { class: 'ce-hint' }, 'Rincian ' + days.length + ' Hari')), days.map(small)) : null);
}
