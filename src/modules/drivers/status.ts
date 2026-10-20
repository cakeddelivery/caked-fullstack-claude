/** A driver in Training works like an Active one: top-up, ON BID, attendance and orders (Owner, 20 Okt 2026). The status only labels where they are in onboarding. */
export const OPERATIONAL_DRIVER_STATUSES = ['ACTIVE', 'TRAINING'] as const;
export const isOperationalDriver = (status: string): boolean => (OPERATIONAL_DRIVER_STATUSES as readonly string[]).includes(status);
