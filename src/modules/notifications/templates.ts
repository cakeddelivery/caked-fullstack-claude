import type { FastifyInstance, FastifyRequest } from 'fastify';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import type { Database, Transaction } from '../../db/client.js';
import { messageTemplates } from '../../db/schema.js';
import { writeAudit } from '../../shared/audit.js';
import { AppError } from '../../shared/errors.js';
import type { Principal } from '../auth/service.js';
import { authorize } from '../rbac/policy.js';

type Store = Database | Transaction;
type Authenticate = (request: FastifyRequest) => Promise<Principal>;

/**
 * Every automatic WhatsApp message the app sends, to a customer or a driver, and its default text (Owner, 6 & 7 Okt 2026).
 * The Owner can edit the text; the placeholders in braces are filled in when the message is queued. Unknown placeholders
 * are refused on save, so a template can never be broken into sending something the code does not expect.
 */
export const MESSAGE_TEMPLATES = {
  ORDER_ASSIGNED: {
    label: 'Pesanan diproses driver (ke pelanggan, berisi link invoice)',
    placeholders: ['nama', 'kode_order', 'driver', 'link', 'usaha'] as const,
    body: 'Halo {nama}, pesanan {kode_order} sedang diproses oleh driver {driver}.\nDriver akan menghubungi Anda lewat fitur Pesan di invoice/aplikasi. Mohon dibalas ya. Jika belum ada balasan, driver akan menghubungi Anda lewat WhatsApp.\nLihat invoice dan pantau pesanan Anda di:\n{link}\nTerima kasih telah memakai {usaha}.',
  },
  DRIVER_INTERVIEW_INVITE: {
    label: 'Undangan interview (ke pendaftar driver)',
    placeholders: ['nama', 'hari', 'tanggal', 'jam', 'lokasi', 'usaha', 'link'] as const,
    body: 'Halo {nama}, pendaftaran Anda sebagai driver {usaha} sudah kami periksa. Kami mengundang Anda interview pada {hari}, {tanggal} pukul {jam} WIB di {lokasi}. Mohon hadir tepat waktu dan membawa KTP, SIM, dan STNK asli.\nKonfirmasi kehadiran Anda (Hadir / Tidak Bisa / Minta Jadwal Lain) di:\n{link}',
  },
  DRIVER_INTERVIEW_REMINDER: {
    label: 'Pengingat interview H-1 (ke pendaftar driver yang belum konfirmasi)',
    placeholders: ['nama', 'hari', 'tanggal', 'jam', 'lokasi', 'usaha', 'link'] as const,
    body: 'Halo {nama}, pengingat dari {usaha}: interview driver Anda besok, {hari}, {tanggal} pukul {jam} WIB di {lokasi}. Kami belum menerima konfirmasi kehadiran Anda. Mohon konfirmasi di:\n{link}',
  },
  ADMIN_INTERVIEW_RESPONSE: {
    label: 'Pendaftar menjawab undangan interview (ke admin)',
    placeholders: ['nama', 'jawaban', 'catatan', 'link', 'usaha'] as const,
    body: '{nama} menjawab undangan interview: {jawaban}{catatan}.\nBuka pengajuan: {link}\n— {usaha}',
  },
  DRIVER_APPROVED: {
    label: 'Pendaftaran disetujui (ke driver baru, berisi username, password awal, dan cara ganti password)',
    placeholders: ['nama', 'username', 'password', 'link', 'usaha'] as const,
    body: 'Halo {nama}, selamat! Pendaftaran Anda sebagai driver {usaha} sudah DISETUJUI.\n\nData login portal driver:\nLink: {link}\nUsername (Nama Stay): {username}\nPassword: {password}\n\nCara ganti password:\n1. Login di {link}\n2. Buka menu Profil, lalu Pengaturan, lalu Kata Sandi\n3. Verifikasi ulang dengan password di atas\n4. Isi Kata Sandi Saat Ini dengan password di atas, lalu isi Kata Sandi Baru (minimal 8 karakter, huruf dan angka) dan simpan\n\nPENTING: setelah berhasil login, WAJIB segera ganti password demi keamanan data Anda. Jangan bagikan password ke siapa pun.',
  },
  STAFF_APPROVED: {
    label: 'Pendaftaran staf disetujui (ke staf baru, berisi link login, email, dan password awal)',
    placeholders: ['nama', 'jabatan', 'email', 'password', 'link', 'usaha'] as const,
    body: 'Halo {nama}, selamat! Pendaftaran Anda sebagai {jabatan} {usaha} sudah DISETUJUI.\n\nData login:\nLink: {link}\nEmail: {email}\nPassword awal: {password}\n\nSaat pertama masuk, Anda wajib memasang password baru (minimal 8 karakter, huruf dan angka). Jangan bagikan password ke siapa pun.\n— {usaha}',
  },
  INVOICE_SHARE: {
    label: 'Kirim invoice (dari driver atau admin lewat tombol WhatsApp, ke pelanggan)',
    placeholders: ['nama', 'kode_order', 'link', 'usaha'] as const,
    body: 'Halo {nama}, berikut invoice pesanan Anda di Cak Ed ({kode_order}): {link}',
  },
  DEPOSIT_APPROVED: {
    label: 'Top-up disetujui (ke driver)',
    placeholders: ['nama', 'nomor', 'nominal', 'saldo', 'link', 'usaha'] as const,
    body: 'Halo {nama}, top-up {nomor} sebesar {nominal} sudah diverifikasi. Saldo Anda sekarang {saldo}.\nLihat detail: {link}\n— {usaha}',
  },
  DEPOSIT_REJECTED: {
    label: 'Top-up ditolak (ke driver)',
    placeholders: ['nama', 'nomor', 'catatan', 'link', 'usaha'] as const,
    body: 'Halo {nama}, top-up {nomor} ditolak{catatan}. Ajukan ulang dengan bukti transfer yang jelas.\nLihat detail: {link}\n— {usaha}',
  },
  CLAIM_PAID: {
    label: 'Klaim transfer dibayar (ke driver)',
    placeholders: ['nama', 'nomor', 'nominal', 'link', 'usaha'] as const,
    body: 'Halo {nama}, klaim transfer {nomor} sebesar {nominal} sudah dibayarkan ke rekening Anda. Cek bukti pembayaran di aplikasi.\nLihat detail: {link}\n— {usaha}',
  },
  CLAIM_REJECTED: {
    label: 'Klaim transfer ditolak (ke driver)',
    placeholders: ['nama', 'nomor', 'catatan', 'link', 'usaha'] as const,
    body: 'Halo {nama}, klaim transfer {nomor} ditolak{catatan}. Ordernya kembali bisa diklaim setelah diperbaiki.\nLihat detail: {link}\n— {usaha}',
  },
  REFUND_APPROVED: {
    label: 'Refund saldo resign disetujui (ke driver)',
    placeholders: ['nama', 'nomor', 'nominal', 'link', 'usaha'] as const,
    body: 'Halo {nama}, pengajuan resign dan refund saldo {nomor} sebesar {nominal} sudah disetujui dan ditransfer ke rekening Anda. Akun Anda sekarang nonaktif. Terima kasih atas kerja sama Anda selama ini di {usaha}.\nLihat detail: {link}',
  },
  REFUND_REJECTED: {
    label: 'Refund saldo resign ditolak (ke driver)',
    placeholders: ['nama', 'nomor', 'catatan', 'link', 'usaha'] as const,
    body: 'Halo {nama}, pengajuan resign dan refund saldo {nomor} ditolak{catatan}. Akun Anda tetap aktif.\nLihat detail: {link}\n— {usaha}',
  },
  DRIVER_DOCUMENT_EXPIRING: {
    label: 'SIM atau STNK hampir atau sudah kedaluwarsa (ke driver)',
    placeholders: ['nama', 'dokumen', 'tanggal', 'sisa', 'link', 'usaha'] as const,
    body: 'Halo {nama}, {dokumen} Anda {sisa} (masa berlaku sampai {tanggal}). Mohon segera perbarui: buka Profil lalu ajukan perubahan data dan unggah foto serta masa berlaku yang baru.\nBuka: {link}\n— {usaha}',
  },
  DRIVER_SCHEDULED_PICKUP: {
    label: 'Pengingat jadwal jemput order terjadwal (ke driver)',
    placeholders: ['nama', 'kode_order', 'jam', 'alamat', 'link', 'usaha'] as const,
    body: 'Halo {nama}, order {kode_order} dijadwalkan dijemput jam {jam} WIB di {alamat}. Siap-siap berangkat.\nBuka: {link}\n— {usaha}',
  },
  DRIVER_ORDER_OFFER: {
    label: 'Penawaran order dari dispatch (ke driver tanpa notifikasi aplikasi)',
    placeholders: ['nama', 'kode_order', 'rute', 'ongkir', 'link', 'usaha'] as const,
    body: 'Halo {nama}, ada order masuk {kode_order}: {rute}. Ongkir {ongkir}. Segera buka aplikasi untuk menerima sebelum waktunya habis.\nBuka: {link}\n— {usaha}',
  },
  ADMIN_ORDER_NEEDS_DRIVER: {
    label: 'Order belum diambil driver setelah ditawarkan (ke admin)',
    placeholders: ['kode_order', 'alamat', 'jumlah', 'link', 'usaha'] as const,
    body: 'Order {kode_order} (jemput: {alamat}) belum diambil driver setelah ditawarkan ke {jumlah} driver. Mohon tugaskan driver.\nBuka: {link}\n— {usaha}',
  },
  ADMIN_SCHEDULED_ORDER_UNASSIGNED: {
    label: 'Order terjadwal sebentar lagi tetapi belum ada driver (ke admin)',
    placeholders: ['kode_order', 'jam', 'alamat', 'link', 'usaha'] as const,
    body: 'Order terjadwal {kode_order} dijemput jam {jam} WIB di {alamat} tetapi belum ada driver. Mohon tunjuk driver.\nBuka: {link}\n— {usaha}',
  },
  ADMIN_DRIVER_DOCUMENTS_EXPIRING: {
    label: 'Ringkasan SIM/STNK driver yang segera atau sudah kedaluwarsa (ke admin)',
    placeholders: ['jumlah', 'daftar', 'link', 'usaha'] as const,
    body: '{jumlah} dokumen driver perlu diperbarui:\n{daftar}\nLihat Papan Risiko: {link}\n— {usaha}',
  },
  ADMIN_NEW_DRIVER_APPLICATION: {
    label: 'Pendaftaran driver baru (ke admin, berisi link pengajuan)',
    placeholders: ['nama', 'wilayah', 'link', 'usaha'] as const,
    body: 'Pendaftaran driver baru dari {nama} ({wilayah}) menunggu diperiksa.\nBuka pengajuan: {link}\n— {usaha}',
  },
  MONTHLY_REWARD_WON: {
    label: 'Pemenang reward bulanan (ke driver pemenang saja, berisi link klaim hadiah)',
    placeholders: ['nama', 'kategori', 'bulan', 'nilai', 'hadiah', 'batas', 'link', 'usaha'] as const,
    body: 'Selamat {nama}! 🎉 Anda juara {kategori} bulan {bulan} dengan {nilai}. Hadiah Anda {hadiah}.\nKlaim hadiah (pilih transfer ke rekening atau tambah ke saldo) paling lambat {batas}:\n{link}\n— {usaha}',
  },
  ADMIN_MONTHLY_REWARD_CLAIM: {
    label: 'Pemenang reward bulanan sudah klaim hadiah (ke Admin Finance, berisi link verifikasi)',
    placeholders: ['nama', 'kategori', 'bulan', 'hadiah', 'metode', 'link', 'usaha'] as const,
    body: '{nama} mengklaim hadiah {kategori} bulan {bulan} sebesar {hadiah} ({metode}). Menunggu verifikasi.\nBuka: {link}\n— {usaha}',
  },
  ADMIN_NEW_DEPOSIT: {
    label: 'Pengajuan top-up driver (ke admin, berisi link pengajuan)',
    placeholders: ['nama', 'nomor', 'nominal', 'link', 'usaha'] as const,
    body: 'Pengajuan top-up {nomor} dari {nama} sebesar {nominal} menunggu verifikasi.\nBuka pengajuan: {link}\n— {usaha}',
  },
  ADMIN_NEW_CLAIM: {
    label: 'Pengajuan klaim TF driver (ke admin, berisi link pengajuan)',
    placeholders: ['nama', 'nomor', 'nominal', 'link', 'usaha'] as const,
    body: 'Pengajuan klaim TF {nomor} dari {nama} sebesar {nominal} menunggu verifikasi.\nBuka pengajuan: {link}\n— {usaha}',
  },
  ADMIN_NEW_REFUND: {
    label: 'Pengajuan refund driver (ke admin, berisi link pengajuan)',
    placeholders: ['nama', 'nomor', 'nominal', 'link', 'usaha'] as const,
    body: 'Pengajuan resign dan refund saldo {nomor} dari {nama} sebesar {nominal} menunggu verifikasi.\nBuka pengajuan: {link}\n— {usaha}',
  },
  ADMIN_DRIVER_OFF_7: {
    label: 'Driver 7 hari OFF BID berturut-turut, potongan dihentikan (ke admin)',
    placeholders: ['nama', 'nominal', 'link', 'usaha'] as const,
    body: 'Driver {nama} sudah 7 hari OFF BID berturut-turut. Potongan harian dihentikan; saldo saat ini {nominal}. Saldo minus wajib dilunasi sebelum driver Resign atau Aktif kembali. Mohon tindak lanjuti.\nBuka data driver: {link}\n— {usaha}',
  },
  ADMIN_NEW_SUPPORT: {
    label: 'Keluhan pelanggan baru dari invoice (ke admin, berisi link bantuan)',
    placeholders: ['nama', 'nomor', 'kode_order', 'kategori', 'link', 'usaha'] as const,
    body: 'Keluhan baru {nomor} dari {nama} untuk order {kode_order} ({kategori}) menunggu dibalas.\nBuka keluhan: {link}\n— {usaha}',
  },
  ADMIN_ROUTE_CHECK: {
    label: 'Order dengan lebih dari 1 region NO LAMKOT (ke Ops Admin, untuk cek rute driver)',
    placeholders: ['nama', 'kode_order', 'jumlah', 'link', 'usaha'] as const,
    body: 'Order {kode_order} punya {jumlah} region NO LAMKOT. Mohon cek urutan dan Rute yang ditetapkan {nama}.\nBuka order: {link}\n— {usaha}',
  },
  ADMIN_RAIN_REQUEST: {
    label: 'Driver mengajukan charge hujan manual dengan foto (ke Ops Admin, untuk disetujui)',
    placeholders: ['nama', 'kode_order', 'link', 'usaha'] as const,
    body: '{nama} mengajukan charge hujan untuk order {kode_order} karena data cuaca tidak mendeteksi hujan. Mohon cek foto dan titik koordinatnya.\nBuka order: {link}\n— {usaha}',
  },
  ADMIN_RAIN_ANOMALY: {
    label: 'Order anomali: driver mengubah charge hujan dengan foto (ke HRD, Ops Admin, Owner, untuk dicek)',
    placeholders: ['nama', 'kode_order', 'arah', 'identifikasi', 'link', 'usaha'] as const,
    body: 'ORDER ANOMALI: {nama} {arah} charge hujan pada order {kode_order}. Cuaca menurut data: {identifikasi}. Mohon cek foto bukti dan ubah charge hujan bila perlu.\nBuka order: {link}\n— {usaha}',
  },
  ADMIN_CASH_TRANSFER: {
    label: 'Tarik/Setor Tunai dikelola Admin: perlu transfer dari rekening Cak Ed (ke Admin Keuangan, Owner)',
    placeholders: ['nama', 'kode_order', 'keterangan', 'link', 'usaha'] as const,
    body: 'Order {kode_order} ({nama}): {keterangan}\nSetelah transfer, unggah buktinya di detail order: {link}\n— {usaha}',
  },
  ADMIN_SAME_SPOT: {
    label: 'Order anomali: dua progress berurutan di lokasi yang sama (ke HRD, Ops Admin, Owner, untuk dicek)',
    placeholders: ['nama', 'kode_order', 'progress_sebelum', 'progress_sesudah', 'link', 'usaha'] as const,
    body: 'ORDER ANOMALI: {nama} menekan {progress_sebelum} dan {progress_sesudah} di lokasi yang sama pada order {kode_order}. Mohon cek lokasi tiap progress di detail order.\nBuka order: {link}\n— {usaha}',
  },
  ORDER_OUTLET_PRICE_RISE: {
    label: 'Ongkir naik setelah driver menetapkan outlet pilihan (ke pelanggan, berisi link invoice)',
    placeholders: ['nama', 'kode_order', 'outlet', 'dari', 'menjadi', 'keterangan', 'link', 'usaha'] as const,
    body: 'Halo {nama}, driver sudah menemukan outlet {outlet} untuk pesanan {kode_order}. Karena lokasi outlet, ongkir berubah dari {dari} menjadi {menjadi}. {keterangan}\nLihat invoice terbaru di:\n{link}\n— {usaha}',
  },
  ORDER_OUTLET_SECOND_CHANGE: {
    label: 'Driver sudah dua kali ganti outlet: edukasi biaya ganti outlet ketiga dan biaya batal (ke pelanggan, berisi link invoice)',
    placeholders: ['nama', 'kode_order', 'outlet', 'biaya_ganti', 'biaya_batal', 'link', 'usaha'] as const,
    body: 'Halo {nama}, driver sudah dua kali mengganti outlet untuk pesanan {kode_order} dan kini menuju {outlet}. Bila outlet ini juga tutup atau kehabisan dan Anda memilih lanjut ke outlet ketiga dan seterusnya, ada biaya {biaya_ganti} per tempat yang ditanggung pelanggan. Bila Anda memilih membatalkan pesanan, berlaku biaya pembatalan {biaya_batal}. Silakan balas driver kami atau buka invoice:\n{link}\n— {usaha}',
  },
  DRIVER_OUTLET_CONTACT: {
    label: 'Kata-kata tombol Hubungi Pelanggan di detail order saat outlet kedua tutup (dibuka driver lewat WhatsApp pribadinya)',
    placeholders: ['nama', 'kode_order', 'outlet', 'biaya_ganti', 'biaya_batal', 'usaha'] as const,
    body: 'Halo {nama}, saya driver {usaha} untuk pesanan {kode_order}. Outlet {outlet} juga belum bisa melayani. Pilihan Anda: (1) lanjut ke outlet lain, mulai outlet ketiga ada biaya {biaya_ganti} per tempat, atau (2) batalkan pesanan dengan biaya pembatalan {biaya_batal}. Mohon konfirmasi pilihan Anda ya.',
  },
  ADMIN_OUTLET_APPROVAL: {
    label: 'Outlet pilihan driver menaikkan ongkir di atas batas, menunggu persetujuan (ke Ops Admin, HRD, Owner)',
    placeholders: ['kode_order', 'outlet', 'region', 'selisih', 'link', 'usaha'] as const,
    body: 'Order {kode_order}: driver menetapkan outlet {outlet} ({region}) dan ongkir naik {selisih}. Driver belum bisa melanjutkan sebelum Anda menyetujui atau menolak.\nBuka order: {link}\n— {usaha}',
  },
  ADMIN_OUTLET_SEARCH_LATE: {
    label: 'Order anomali: driver mencari outlet lebih dari 60 menit (ke Ops Admin, HRD, Owner)',
    placeholders: ['nama', 'kode_order', 'menit', 'link', 'usaha'] as const,
    body: 'ORDER ANOMALI: {nama} sudah {menit} menit mencari outlet untuk order {kode_order} dan belum menetapkannya. Mohon hubungi driver atau cek lokasinya di detail order.\nBuka order: {link}\n— {usaha}',
  },
  SUPPORT_REPLY: {
    label: 'Balasan keluhan (ke pelanggan, berisi link invoice)',
    placeholders: ['nama', 'nomor', 'kode_order', 'link', 'usaha'] as const,
    body: 'Halo {nama}, tim {usaha} sudah membalas keluhan {nomor} untuk order {kode_order}.\nBaca balasan di:\n{link}',
  },
} as const;

export type TemplateCode = keyof typeof MESSAGE_TEMPLATES;

/** The text to send: the Owner's saved version when there is one, else the default; placeholders are filled from `values`. */
export async function renderMessage(store: Store, code: TemplateCode, values: Record<string, string>): Promise<string> {
  const [row] = await store.select({ body: messageTemplates.body }).from(messageTemplates).where(eq(messageTemplates.code, code));
  const body: string = row?.body ?? MESSAGE_TEMPLATES[code].body;
  return body.replace(/\{(\w+)\}/g, (_match, key: string) => values[key] ?? '');
}

/** Lists the templates with their saved text. Owner only; the same route handles the save. */
export function registerTemplateRoutes(app: FastifyInstance, db: Database, authenticate: Authenticate): void {
  const envelope = (request: FastifyRequest, data: unknown) => ({ data, meta: { request_id: request.id } });

  app.get('/api/v1/admin/message-templates', async (request) => {
    const principal = await authenticate(request);
    await authorize(db, principal.userId, principal.sessionId, 'owner.users.manage');
    const rows = await db.select().from(messageTemplates);
    const saved = new Map(rows.map((row) => [row.code, row]));
    return envelope(request, Object.entries(MESSAGE_TEMPLATES).map(([code, def]) => ({
      code, label: def.label, placeholders: def.placeholders, body: saved.get(code)?.body ?? def.body, is_custom: saved.has(code),
    })));
  });

  app.put('/api/v1/admin/message-templates/:code', async (request) => {
    const principal = await authenticate(request);
    const { code } = z.object({ code: z.enum(Object.keys(MESSAGE_TEMPLATES) as [TemplateCode, ...TemplateCode[]]) }).parse(request.params);
    const input = z.object({ body: z.string().trim().min(10, 'Teks pesan minimal 10 karakter.').max(1000) }).strict().parse(request.body);
    const def = MESSAGE_TEMPLATES[code];
    const unknown = [...input.body.matchAll(/\{(\w+)\}/g)].map((match) => match[1]!).filter((key) => !(def.placeholders as readonly string[]).includes(key));
    if (unknown.length) throw new AppError(422, 'VALIDATION_ERROR', 'Placeholder tidak dikenal: ' + unknown.map((key) => '{' + key + '}').join(', ') + '.');
    return db.transaction(async (tx) => {
      await authorize(tx, principal.userId, principal.sessionId, 'owner.users.manage');
      const [before] = await tx.select().from(messageTemplates).where(eq(messageTemplates.code, code));
      const now = new Date();
      await tx.insert(messageTemplates).values({ code, body: input.body, updatedAt: now, updatedBy: principal.userId })
        .onConflictDoUpdate({ target: messageTemplates.code, set: { body: input.body, updatedAt: now, updatedBy: principal.userId } });
      await writeAudit(tx, { correlationId: request.id, actorId: principal.userId, action: 'message_template.updated', entityType: 'message_template', entityId: null, before: { code, body: before?.body ?? def.body }, after: { code, body: input.body } });
      return envelope(request, { code, body: input.body, is_custom: true });
    });
  });
}
