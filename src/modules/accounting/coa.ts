/**
 * Daftar Akun (Chart of Accounts), audit A3 / PR 4 (Owner, 12 Nov 2026). Fixed list: the journal is generated from the
 * app's own records (see journal.ts), so every account here is one the app can actually post to. Numbering follows the
 * common pattern 1 Aset, 2 Kewajiban, 3 Ekuitas, 4 Pendapatan, 6 Beban usaha, 7 Pendapatan lain, 9 Belum diklasifikasi.
 */
export type AccountType = 'ASSET' | 'LIABILITY' | 'EQUITY' | 'INCOME' | 'EXPENSE';

export const COA = [
  { code: '1-1100', name: 'Kas Rekening Saldo', type: 'ASSET' },
  { code: '1-1200', name: 'Kas Rekening Penampung (Klaim TF)', type: 'ASSET' },
  { code: '1-1400', name: 'Piutang Merchant (Biaya Admin)', type: 'ASSET' },
  { code: '1-1500', name: 'Piutang Kasbon Karyawan', type: 'ASSET' },
  { code: '1-1600', name: 'Piutang Kasbon Driver', type: 'ASSET' },
  { code: '2-1100', name: 'Utang Saldo Driver', type: 'LIABILITY' },
  { code: '2-1200', name: 'Utang Klaim TF', type: 'LIABILITY' },
  { code: '2-1400', name: 'Utang BPJS Driver', type: 'LIABILITY' },
  { code: '2-1500', name: 'Utang Gaji', type: 'LIABILITY' },
  { code: '2-1700', name: 'Utang Pajak (PPh Final)', type: 'LIABILITY' },
  { code: '3-1000', name: 'Modal Disetor (Termasuk Saldo Awal)', type: 'EQUITY' },
  { code: '3-3000', name: 'Prive (Ambil Pribadi Owner)', type: 'EQUITY' },
  { code: '4-1000', name: 'Pendapatan Komisi Order', type: 'INCOME' },
  { code: '4-1100', name: 'Pendapatan Iuran Driver', type: 'INCOME' },
  { code: '4-1200', name: 'Pendapatan Biaya Admin Merchant', type: 'INCOME' },
  { code: '4-1300', name: 'Pendapatan Denda Driver', type: 'INCOME' },
  { code: '4-1400', name: 'Pendapatan Iklan Banner', type: 'INCOME' },
  { code: '4-1500', name: 'Pendapatan Biaya Admin Tarik/Setor', type: 'INCOME' },
  { code: '4-1900', name: 'Koreksi Potongan (Dikembalikan Ke Driver)', type: 'INCOME' },
  { code: '6-1100', name: 'Beban Gaji', type: 'EXPENSE' },
  { code: '6-1200', name: 'Beban BPJSTK Staf', type: 'EXPENSE' },
  { code: '6-1400', name: 'Beban Reward Driver', type: 'EXPENSE' },
  { code: '6-1500', name: 'Beban Fee Collector Data', type: 'EXPENSE' },
  { code: '6-1600', name: 'Kerugian Driver Tidak Ada Kabar', type: 'EXPENSE' },
  { code: '6-1700', name: 'Beban Bonus / Kompensasi Driver', type: 'EXPENSE' },
  { code: '6-1800', name: 'Beban Santunan Driver', type: 'EXPENSE' },
  { code: '6-1900', name: 'Beban Promosi Ongkir', type: 'EXPENSE' },
  { code: '6-2100', name: 'Beban Sewa', type: 'EXPENSE' },
  { code: '6-2200', name: 'Beban Listrik & Air', type: 'EXPENSE' },
  { code: '6-2300', name: 'Beban Internet', type: 'EXPENSE' },
  { code: '6-2400', name: 'Beban Server & Aplikasi', type: 'EXPENSE' },
  { code: '6-2500', name: 'Beban Marketing', type: 'EXPENSE' },
  { code: '6-2600', name: 'Beban Perlengkapan', type: 'EXPENSE' },
  { code: '6-2700', name: 'Beban Transportasi', type: 'EXPENSE' },
  { code: '6-9100', name: 'Beban Bank', type: 'EXPENSE' },
  { code: '6-9200', name: 'Beban Pajak', type: 'EXPENSE' },
  { code: '6-9900', name: 'Beban Lain-lain', type: 'EXPENSE' },
  { code: '7-1100', name: 'Pendapatan Bunga Bank', type: 'INCOME' },
  { code: '7-1900', name: 'Pendapatan Lain-lain', type: 'INCOME' },
  { code: '9-1000', name: 'Penyesuaian Saldo Driver (Salah Catat / Belum Berjenis)', type: 'EQUITY' },
  { code: '9-1100', name: 'Koreksi Selisih Rekening (Salah Catat / Belum Berjenis)', type: 'EQUITY' },
] as const satisfies readonly { code: string; name: string; type: AccountType }[];

export type AccountCode = (typeof COA)[number]['code'];
export const accountOf = (code: AccountCode) => COA.find((row) => row.code === code)!;

/**
 * Kategori Pengeluaran terkunci (audit A3): Finance picks one of these instead of typing free text, so "Gaji" and "gaji "
 * can no longer become two rows, and each category posts to one fixed account.
 */
export const EXPENSE_CATEGORIES = [
  { name: 'Gaji', account: '6-1100' },
  { name: 'BPJSTK Staf', account: '6-1200' },
  { name: 'Setoran BPJS Driver', account: '2-1400' },
  { name: 'Sewa', account: '6-2100' },
  { name: 'Listrik & Air', account: '6-2200' },
  { name: 'Internet', account: '6-2300' },
  { name: 'Server & Aplikasi', account: '6-2400' },
  { name: 'Marketing', account: '6-2500' },
  { name: 'Perlengkapan', account: '6-2600' },
  { name: 'Transportasi', account: '6-2700' },
  { name: 'Biaya Bank', account: '6-9100' },
  { name: 'Setoran Pajak', account: '2-1700' },
  { name: 'Santunan Driver', account: '6-1800' },
  { name: 'Lainnya', account: '6-9900' },
] as const satisfies readonly { name: string; account: AccountCode }[];

const squash = (value: string) => value.trim().toLowerCase().replace(/\s+/g, ' ');

/** The locked category for typed text (case and spacing ignored), or null when it is not one of the list. */
export const canonicalExpenseCategory = (value: string): string | null => EXPENSE_CATEGORIES.find((row) => squash(row.name) === squash(value))?.name ?? null;

/** Account for any stored category, including free text typed before the list was locked. */
export function expenseAccountFor(category: string): AccountCode {
  const exact = EXPENSE_CATEGORIES.find((row) => squash(row.name) === squash(category));
  if (exact) return exact.account;
  const text = squash(category);
  if (text.includes('bpjs')) return text.includes('staf') ? '6-1200' : '2-1400'; // Setoran BPJS driver pays the debt, it is not an expense.
  if (text.includes('santunan')) return '6-1800';
  if (text.includes('hadiah bulanan')) return '6-1400'; // Hadiah bulanan driver yang dibayar transfer (kategori buatan rewards/monthly.ts) = Beban Reward, bukan Beban Lain-lain.
  if (text.includes('gaji')) return '6-1100';
  if (text.includes('sewa')) return '6-2100';
  if (text.includes('listrik') || text.includes('air')) return '6-2200';
  if (text.includes('internet') || text.includes('wifi')) return '6-2300';
  if (text.includes('server') || text.includes('hosting') || text.includes('domain') || text.includes('whatsapp') || text.includes('aplikasi')) return '6-2400';
  if (text.includes('marketing') || text.includes('iklan') || text.includes('promo')) return '6-2500';
  if (text.includes('perlengkapan') || text.includes('atk')) return '6-2600';
  if (text.includes('bensin') || text.includes('transport')) return '6-2700';
  if (text.includes('bank')) return '6-9100';
  if (text.includes('pajak')) return '2-1700'; // Setoran pajak pays Utang Pajak; the expense itself is accrued monthly (Beban Pajak).
  return '6-9900';
}
