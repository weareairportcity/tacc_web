/**
 * Attendees can ask for money back only until camp starts. From the first
 * day (Ghana time, the same as UTC) a cancel no longer asks for a refund and
 * asking for one is refused: they speak to a coordinator instead.
 */
export const REFUNDS_CLOSED_WORDS = "The time to withdraw and ask for a refund has passed. Please speak to a coordinator.";

export function refundsClosed(camp: { starts_on: string }, now = new Date()) {
  return now.toISOString().slice(0, 10) >= String(camp.starts_on).slice(0, 10);
}
