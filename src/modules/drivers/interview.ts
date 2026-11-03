import { and, eq, gt, isNotNull, isNull, lte } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { driverApplications } from '../../db/schema.js';
import { writeAudit } from '../../shared/audit.js';
import { AppError } from '../../shared/errors.js';
import { enqueueMessage } from '../notifications/outbox.js';
import { renderMessage } from '../notifications/templates.js';
import { businessName, interviewConfirmLink, queueAdminNotice, applicationLink } from '../notifications/triggers.js';

export const INTERVIEW_ANSWER_LABEL = { ATTENDING: 'Hadir', DECLINED: 'Tidak Bisa Hadir', RESCHEDULE: 'Minta Jadwal Lain' } as const;
export type InterviewAnswer = keyof typeof INTERVIEW_ANSWER_LABEL;

const jakarta = (date: Date, options: Intl.DateTimeFormatOptions): string => new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', ...options }).format(date);
export const scheduleParts = (at: Date) => ({
  hari: jakarta(at, { weekday: 'long' }), tanggal: jakarta(at, { day: 'numeric', month: 'long', year: 'numeric' }),
  jam: jakarta(at, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).replace(':', '.'),
});

/** The applicant's own invitation, reached by the random token in the WhatsApp link. */
export function createInterviewConfirmation(db: Database) {
  return {
    async view(token: string) {
      const [row] = await db.select().from(driverApplications).where(and(eq(driverApplications.interviewToken, token), eq(driverApplications.status, 'INTERVIEW')));
      if (!row || !row.interviewAt) throw new AppError(404, 'NOT_FOUND', 'Undangan interview tidak ditemukan atau sudah tidak berlaku.');
      return {
        full_name: row.fullName, interview_at: row.interviewAt, location: row.interviewLocation, business_name: await businessName(db),
        response: row.interviewResponse, response_note: row.interviewResponseNote, responded_at: row.interviewRespondedAt, can_answer: row.interviewAt.getTime() > Date.now(),
      };
    },

    async respond(token: string, input: { response: InterviewAnswer; note?: string | undefined }, requestId: string) {
      return db.transaction(async (tx) => {
        const [row] = await tx.select().from(driverApplications).where(and(eq(driverApplications.interviewToken, token), eq(driverApplications.status, 'INTERVIEW'))).for('update');
        if (!row || !row.interviewAt) throw new AppError(404, 'NOT_FOUND', 'Undangan interview tidak ditemukan atau sudah tidak berlaku.');
        if (row.interviewAt.getTime() <= Date.now()) throw new AppError(422, 'INTERVIEW_PASSED', 'Jadwal interview sudah lewat. Hubungi admin untuk jadwal baru.');
        const note = input.note?.trim() || null;
        if (input.response === 'RESCHEDULE' && !note) throw new AppError(422, 'VALIDATION_ERROR', 'Tulis alasan atau usulan jam yang Anda inginkan.');
        const now = new Date();
        await tx.update(driverApplications).set({ interviewResponse: input.response, interviewResponseNote: note, interviewRespondedAt: now }).where(eq(driverApplications.id, row.id));
        await writeAudit(tx, { correlationId: requestId, actorId: null, action: 'driver_application.interview_answered', entityType: 'driver_application', entityId: row.id, before: { response: row.interviewResponse }, after: { response: input.response } });
        await queueAdminNotice(tx, {
          permission: 'drivers.applications.review', template: 'ADMIN_INTERVIEW_RESPONSE', pushTitle: 'Konfirmasi Interview', pushBody: row.fullName + ': ' + INTERVIEW_ANSWER_LABEL[input.response] + '.',
          path: '/driver/verifikasi', link: applicationLink(row.id), dedupeKey: 'admin-interview-answer:' + row.id + ':' + now.getTime(), entityType: 'driver_application', entityId: row.id,
          values: { nama: row.fullName, jawaban: INTERVIEW_ANSWER_LABEL[input.response], catatan: note ? ' (' + note + ')' : '' },
        });
        return { response: input.response, response_note: note, responded_at: now };
      });
    },
  };
}

/** Sends the H-1 reminder to every invited applicant who has not answered yet. Idempotent: each invitation is reminded once. */
export async function runInterviewReminders(db: Database, now = new Date()): Promise<number> {
  const [hour] = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jakarta', hour: '2-digit', hourCycle: 'h23' }).format(now).split(':').map(Number);
  if (hour! < 7 || hour! >= 20) return 0;
  const due = await db.select().from(driverApplications).where(and(
    eq(driverApplications.status, 'INTERVIEW'), isNull(driverApplications.interviewResponse), isNull(driverApplications.interviewReminderSentAt), isNotNull(driverApplications.interviewToken),
    gt(driverApplications.interviewAt, now), lte(driverApplications.interviewAt, new Date(now.getTime() + 24 * 3_600_000)), lte(driverApplications.interviewInvitedAt, new Date(now.getTime() - 3 * 3_600_000)),
  ));
  let sent = 0;
  for (const row of due) {
    await db.transaction(async (tx) => {
      const [claimed] = await tx.update(driverApplications).set({ interviewReminderSentAt: now }).where(and(eq(driverApplications.id, row.id), isNull(driverApplications.interviewReminderSentAt), isNull(driverApplications.interviewResponse))).returning({ id: driverApplications.id });
      if (!claimed || !row.interviewAt) return;
      const body = await renderMessage(tx, 'DRIVER_INTERVIEW_REMINDER', { nama: row.fullName, usaha: await businessName(tx), lokasi: row.interviewLocation ?? '—', link: interviewConfirmLink(row.interviewToken!), ...scheduleParts(row.interviewAt) });
      await enqueueMessage(tx, { kind: 'DRIVER_INTERVIEW_REMINDER', recipient: row.whatsappNumber, body, dedupeKey: 'driver-interview-reminder:' + row.id + ':' + row.interviewAt.getTime(), entityType: 'driver_application', entityId: row.id, ttlHours: 24 });
      sent += 1;
    });
  }
  return sent;
}

export function startInterviewReminderScheduler(db: Database, log: { error: (message: string) => void }): () => void {
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try { await runInterviewReminders(db); } catch (error) { log.error('Interview reminder failed: ' + (error instanceof Error ? error.message : 'unknown')); } finally { busy = false; }
  };
  const timer = setInterval(() => void tick(), 5 * 60_000);
  timer.unref();
  return () => clearInterval(timer);
}
