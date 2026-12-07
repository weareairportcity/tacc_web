import { describe, expect, it } from "vitest";
import { isTestPhone } from "@/lib/mnotify";

describe("made-up test numbers", () => {
  it("are the 000 numbers only, however they're written", () => {
    for (const p of ["233000100001", "+233 000 100 001", "000100001"]) expect(isTestPhone(p)).toBe(true);
    for (const p of ["233244123456", "0244123456", "233200000000", "0200001234"]) expect(isTestPhone(p)).toBe(false);
  });
});
