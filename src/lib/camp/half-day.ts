import { dayName } from "./arrival";
import { formatCedis } from "./money";

/**
 * Arriving on the camp's half-price day (Saturday) costs half the room. The
 * database works the price out (migration 0047); these are the words and the
 * one rule it can't hold: someone who took the half price and turns up early.
 */

export const halfDayHint = (halfDay: string) =>
  halfDay ? `Arriving on ${dayName(halfDay)} is half price. Come any earlier and you pay the full price.` : "";

/** Still to pay if they came before the half-price day: 0 for anyone who has paid the full price. */
export function earlyBalance(halfDay: string, p: { arrival_day?: string; full_price_pesewas?: number | null; paid_pesewas: number }) {
  if (!halfDay || p.arrival_day !== halfDay) return 0;
  return Math.max(0, (p.full_price_pesewas ?? 0) - p.paid_pesewas);
}

export const earlyRefusal = (fullName: string, halfDay: string, balance: number) =>
  `${fullName} took the half price for ${dayName(halfDay)} but is here early. The full price applies: ${formatCedis(balance)} still to pay before check-in.`;

/** Checked in early on the half price: why they now owe (they're in, with no room until it's paid). */
export const earlyNote = (fullName: string, halfDay: string) =>
  `${fullName.split(" ")[0]} took the half price for ${dayName(halfDay)} but came early, so the full price applies.`;
