/** One row of order_events, as far as the progress view needs it. */
export type ProgressEventRow = { event_type: string; from_status?: string | null; to_status: string | null };

/** Only events that moved the order to a new step count as progress. Rain, route, charge and correction events carry the current status
 * as to_status and would otherwise be read as an extra step (e.g. a 2nd "Pesanan Diambil" before the 2nd outlet was reached). */
export const isProgressEvent = (event: ProgressEventRow): boolean =>
  event.event_type === 'order.progress' || ((event.from_status ?? null) !== event.to_status && event.event_type !== 'order.pickup_added');
