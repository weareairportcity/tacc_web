import { describe, expect, it } from "vitest";
import { moolreFeeFor as worker } from "../../workers/soulwinning/src/moolre-fee";
import { moolreFeeFor } from "@/lib/camp/money";

// Moolre's published collection fee (moolre.com/pricing): 1% min 0.50 cap 10, plus network 1% cap 20.
const taken = (charged: number) => Math.min(1000, Math.max(50, Math.ceil(charged / 100))) + Math.min(2000, Math.ceil(charged / 100));

describe("Moolre fee", () => {
  it("matches the published calculator", () => {
    // GHS 1,000 → GHS 10 + GHS 10 = 20 (their example), grossed up a little so 1,000 still arrives.
    expect(moolreFeeFor(100000)).toBeGreaterThanOrEqual(2000);
    expect(moolreFeeFor(100000)).toBeLessThan(2100);
    // Small amounts hit the GHS 0.50 minimum on the Moolre part.
    expect(moolreFeeFor(100)).toBeGreaterThanOrEqual(50);
    expect(moolreFeeFor(0)).toBe(0);
  });

  it("is the smallest fee that still leaves the church the full amount", () => {
    for (const amount of [100, 5000, 20000, 33333, 60000, 99999, 100000, 150000, 250000, 1_000_000, 5_000_000]) {
      const fee = moolreFeeFor(amount);
      expect(amount + fee - taken(amount + fee)).toBeGreaterThanOrEqual(amount);
      expect(amount + fee - 1 - taken(amount + fee - 1)).toBeLessThan(amount);
    }
  });

  it("caps at GHS 30 in all for big payments", () => {
    expect(moolreFeeFor(5_000_000)).toBe(3000);
  });

  it("is the same in the Worker", () => {
    for (let a = 100; a < 400_000; a += 777) expect(worker(a)).toBe(moolreFeeFor(a));
  });
});
