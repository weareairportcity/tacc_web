import { describe, expect, it } from "vitest";
import { refundsClosed } from "@/lib/camp/refund-window";

describe("refund window", () => {
  const camp = { starts_on: "2026-12-10" };
  it("is open before camp starts", () => expect(refundsClosed(camp, new Date("2026-12-09T23:59:00Z"))).toBe(false));
  it("closes on the first day of camp (Ghana time)", () => expect(refundsClosed(camp, new Date("2026-12-10T00:00:00Z"))).toBe(true));
  it("stays closed after", () => expect(refundsClosed(camp, new Date("2026-12-12T09:00:00Z"))).toBe(true));
});
