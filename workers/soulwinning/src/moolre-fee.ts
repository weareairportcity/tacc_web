/**
 * Moolre's collection fee, from moolre.com/pricing and its calculator (read 30 Nov 2026):
 *   Moolre fee  = 1% of the amount, at least GHS 0.50, at most GHS 10
 *   Network fee = 1% of the amount, at most GHS 20 (the page says 0.5-1%; its calculator uses 1%)
 * One rate for MTN, Telecel and AirtelTigo. The payer covers it, grossed up so the church
 * receives at least the instalment even when Moolre takes its fee out of the amount charged.
 * Whole pesewas, each part rounded up. A pure copy of src/lib/camp/money.ts (a test keeps them equal).
 */
const feeOn = (charged: number) => Math.min(1000, Math.max(50, Math.ceil(charged / 100))) + Math.min(2000, Math.ceil(charged / 100));

/** The fee to add to an instalment of this many pesewas: the smallest total whose after-fee amount still covers it. */
export function moolreFeeFor(amountPesewas: number): number {
  if (amountPesewas <= 0) return 0;
  let lo = amountPesewas;
  let hi = amountPesewas * 2 + 100;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (mid - feeOn(mid) >= amountPesewas) hi = mid;
    else lo = mid + 1;
  }
  return lo - amountPesewas;
}
