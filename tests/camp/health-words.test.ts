import { expect, it } from "vitest";
import { saysNothing } from "@/lib/camp/health-words";
it("reads typed answers like None or N/A as no conditions, and real ones as conditions", () => {
  for (const s of ["None", "N/A", "n/a.", "NA", "Nil", "nothing", "No please", "No conditions", "no known medical conditions", "None.", "Not applicable", "no"]) expect(saysNothing(s), s).toBe(true);
  for (const s of ["Ulcer", "no allergies but asthma", "Asthma, inhaler", "allergic to corn", "low iron"]) expect(saysNothing(s), s).toBe(false);
});
