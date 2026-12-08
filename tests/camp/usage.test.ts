import { describe, expect, it } from "vitest";
import { LIMITS, overLimit, periodStart, type Month } from "../../workers/soulwinning/src/usage-limits";

const none = Object.fromEntries(Object.keys(LIMITS).map((k) => [k, 0])) as Month;

describe("Cloudflare usage warnings", () => {
  it("counts from the day the billing month started", () => {
    expect(periodStart(new Date("2026-12-08T00:00:00Z"))).toBe("2026-12-08");
    expect(periodStart(new Date("2027-01-07T23:00:00Z"))).toBe("2026-12-08");
    expect(periodStart(new Date("2027-01-08T00:00:00Z"))).toBe("2027-01-08");
  });
  it("warns at 60%, and again at 90%, for any service", () => {
    expect(overLimit(none)).toEqual([]);
    expect(overLimit({ ...none, r2_storage_bytes: 6_000_000_000, d1_rows_read: 24_000_000_000, worker_requests: 5_999_999 })).toEqual([
      { metric: "d1_rows_read", level: 0.9 },
      { metric: "r2_storage_bytes", level: 0.6 },
    ]);
  });
});
