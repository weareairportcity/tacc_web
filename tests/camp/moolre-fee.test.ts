import { describe, expect, it } from "vitest";
import { moolreFeeFor } from "@/lib/camp/money";

// What Moolre adds to the prompt (moolre.com/pricing): 1% min 0.50 cap 10, plus network 1% cap 20.
describe("Moolre fee estimate", () => {
  it("matches the live GHS 1.00 payment: fee 0.50 + network 0.01", () => {
    expect(moolreFeeFor(100)).toBe(51);
  });

  it("matches the published calculator: GHS 1,000 → 10 + 10", () => {
    expect(moolreFeeFor(100000)).toBe(2000);
  });

  it("is 2% for camp-sized payments, and capped at GHS 30", () => {
    expect(moolreFeeFor(20000)).toBe(400);
    expect(moolreFeeFor(60000)).toBe(1200);
    expect(moolreFeeFor(5_000_000)).toBe(3000);
    expect(moolreFeeFor(0)).toBe(0);
  });
});
