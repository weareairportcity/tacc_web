import { CampError } from "./types";

/**
 * Cedis typed by a person ("600", "600.5", "1,200.00") to integer pesewas.
 * Parsed as a string, never through a float, so 0.1 + 0.2 problems can't creep in.
 */
export function cedisToPesewas(input: string): number {
  const cleaned = input.trim().replace(/^GHS\s*/i, "").replace(/^₵\s*/, "").replace(/,/g, "");
  const match = cleaned.match(/^(\d{1,7})(?:\.(\d{1,2}))?$/);
  if (!match) throw new CampError(`"${input}" is not an amount in cedis, e.g. 600 or 600.50.`);
  return Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
}

/** 60000 → "GHS 600.00". ASCII grouping so the server and the browser never disagree. */
export function formatCedis(pesewas: number): string {
  const cedis = String(Math.floor(pesewas / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `GHS ${cedis}.${String(Math.abs(pesewas) % 100).padStart(2, "0")}`;
}

/** 60000 → "600.00", for an edit field. */
export function pesewasToCedisInput(pesewas: number): string {
  return `${Math.floor(pesewas / 100)}.${String(pesewas % 100).padStart(2, "0")}`;
}

/**
 * expressPay's fee, passed on so the church receives the full instalment.
 * Must match feeFor in workers/soulwinning/src/camp.ts, which charges it.
 */
export function feeFor(amountPesewas: number, feeBps: number): number {
  if (feeBps <= 0) return 0;
  return Math.ceil((amountPesewas * 10000) / (10000 - feeBps)) - amountPesewas;
}

export type PayMethod = "card" | "momo";

/**
 * Moolre's collection fee, from moolre.com/pricing and its calculator (read 30 Nov 2026):
 *   Moolre fee  = 1% of the amount, at least GHS 0.50, at most GHS 10
 *   Network fee = 1% of the amount, at most GHS 20 (the page says 0.5-1%; its calculator uses 1%)
 * One rate for MTN, Telecel and AirtelTigo. The payer covers it, grossed up so the church
 * receives at least the instalment even when Moolre takes its fee out of the amount charged.
 * Whole pesewas, each part rounded up. Mirrored in workers/soulwinning/src/moolre-fee.ts.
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

/**
 * The fee rate for how the payer says they'll pay. Must match rateFor in
 * workers/soulwinning/src/camp.ts.
 */
export function rateFor(method: PayMethod, camp: { fee_bps: number; momo_fee_bps: number }): number {
  return method === "momo" ? camp.momo_fee_bps : camp.fee_bps;
}
