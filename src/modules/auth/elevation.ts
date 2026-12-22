import { eq } from 'drizzle-orm';
import type { Transaction } from '../../db/client.js';
import { sessions } from '../../db/schema.js';
import { writeAudit } from '../../shared/audit.js';
import { AppError } from '../../shared/errors.js';

/**
 * How long one "Verifikasi Tambahan" counts, from the moment it is entered (Cak Ed, 22 Des 2026: "12 jam, cukup sekali
 * sehari"). It is deliberately independent of `sessions.expires_at`: that is the 30-minute access token, which the
 * portal renews all day long, and tying the two made a PIN lapse after anything between seconds and half an hour.
 * Signing out or revoking the session still ends it at once, because a dead session is refused before this is looked at.
 */
export const STEP_UP_WINDOW_MS = 12 * 60 * 60_000;

/**
 * Changes that could hand the account to someone else (login email, password, Google link, the PIN itself) need a
 * verification from the last few minutes. The working-day window above is for daily work; without this rule a phone
 * left unlocked in the afternoon could be taken over on the strength of the PIN its owner entered in the morning.
 */
export const ACCOUNT_CHANGE_WINDOW_MS = 10 * 60_000;

type SessionRow = typeof sessions.$inferSelect;

export const elevationRequired = () => new AppError(403, 'ELEVATION_REQUIRED', 'Verifikasi tambahan yang masih berlaku diperlukan.');

/** Until when this session may change the account's own sign-in data; null when it was never verified. */
export function accountChangeUntil(session: Pick<SessionRow, 'verificationLevel' | 'elevatedUntil'>): Date | null {
  if (session.verificationLevel !== 'ELEVATED' || !session.elevatedUntil) return null;
  return new Date(session.elevatedUntil.getTime() - STEP_UP_WINDOW_MS + ACCOUNT_CHANGE_WINDOW_MS);
}

/** Refuses with ELEVATION_REQUIRED unless the caller verified within the last few minutes. */
export function requireRecentVerification(context: { verificationLevel: string; session: SessionRow }): void {
  const until = accountChangeUntil(context.session);
  if (context.verificationLevel !== 'ELEVATED' || !until || until <= new Date()) throw elevationRequired();
}

/** The one place a session becomes ELEVATED, whichever way the person proved themselves. */
export async function markElevated(tx: Transaction, session: SessionRow, requestId: string, method: 'GOOGLE' | 'PIN' | 'PASSWORD' | 'EMAIL_CODE') {
  const elevatedUntil = new Date(Date.now() + STEP_UP_WINDOW_MS);
  const elevated = { verificationLevel: 'ELEVATED' as const, elevatedUntil };
  await tx.update(sessions).set(elevated).where(eq(sessions.id, session.id));
  await writeAudit(tx, {
    correlationId: requestId, actorId: session.userId, action: 'auth.step_up.verified', entityType: 'session', entityId: session.id,
    before: { verification_level: session.verificationLevel, elevated_until: session.elevatedUntil }, after: { verification_level: 'ELEVATED', elevated_until: elevatedUntil, method },
  });
  return { verification_level: elevated.verificationLevel, elevated_until: elevatedUntil, account_change_until: accountChangeUntil(elevated) };
}
