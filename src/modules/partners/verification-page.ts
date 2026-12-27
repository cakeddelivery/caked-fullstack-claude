// The page a QR signature on a Mitra RS claim report opens (Cak Ed, 27 Des 2026). Plain server HTML: no script, no login.
type Verified = {
  company: string; partner: string; from: string; to: string; invoice_number: string; order_count: number; total: number;
  role: 'FINANCE_ADMIN' | 'OWNER'; signer: string; signed_at: Date; issued_by: string; changed: boolean;
};

const escape = (value: string): string => value.replace(/[&<>"']/g, (char) => '&#' + char.charCodeAt(0) + ';');
const day = (value: string): string => value.split('-').reverse().join('/');
const ROLE = { FINANCE_ADMIN: 'Admin Keuangan', OWNER: 'Owner' } as const;

export function verificationPage(found: Verified | null): string {
  const row = (label: string, value: string): string => '<div><dt>' + label + '</dt><dd>' + escape(value) + '</dd></div>';
  const body = !found
    ? '<span class="ce-badge ce-tone-danger">Tidak Terdaftar</span><h1>Tanda Tangan Tidak Ditemukan</h1><p>Kode ini tidak ada di sistem. Jangan anggap dokumennya sah.</p>'
    : '<span class="ce-badge ce-tone-success">Dokumen Terdaftar</span><h1>' + escape(found.company) + '</h1><p>Klaim Biaya Ongkir</p><dl class="ce-kv">'
      + row('Atas Nama', found.signer) + row('Sebagai', ROLE[found.role])
      + row('Diterbitkan', new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', dateStyle: 'medium', timeStyle: 'short' }).format(found.signed_at) + ' WIB')
      + row('Diunduh Oleh', found.issued_by)
      + row('Mitra', found.partner) + row('Periode', day(found.from) + ' - ' + day(found.to)) + (found.invoice_number ? row('No. Invoice', found.invoice_number) : '')
      + row('Jumlah Transaksi', String(found.order_count)) + row('Total', 'Rp ' + found.total.toLocaleString('id-ID')) + '</dl>'
      + '<p>Tanda tangan QR dibuat otomatis oleh aplikasi saat laporan diunduh.</p>'
      + (found.changed ? '<p class="ce-inline-notice">Data order berubah setelah dokumen diterbitkan. Cocokkan jumlah transaksi dan total di kertas dengan yang tertulis di sini.</p>' : '<p>Cocokkan jumlah transaksi dan total di kertas dengan yang tertulis di sini.</p>');
  return '<!doctype html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">'
    + '<title>Verifikasi Tanda Tangan</title><link rel="stylesheet" href="/assets/tokens.css"><link rel="stylesheet" href="/assets/ui.css"></head>'
    + '<body class="ce-verify"><main class="ce-card ce-stack">' + body + '</main></body></html>';
}
