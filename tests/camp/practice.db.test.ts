import { describe, expect, it } from "vitest";
import { query } from "@/lib/cf";
import { getCamp } from "@/lib/camp/camps";
import { practicePasses } from "@/lib/camp/practice";
import { register } from "@/lib/camp/registrations";
import { attendee, openCamp } from "./helpers";

describe("practice passes", () => {
  it("only come from a draft camp, and only for made-up numbers", async () => {
    const { camp, roomTypeId } = await openCamp();
    const real = await register(camp, attendee(roomTypeId, { full_name: "Real Person" }));
    const madeUp = await register(camp, attendee(roomTypeId, { full_name: "Made Up", phone: `0000${String(Date.now()).slice(-6)}` }));
    await query("app", "UPDATE camp_registrations SET status = 'cancelled' WHERE id IN (?, ?)", [real.id, madeUp.id]);
    const who = { id: "x", name: "Tester", room_type_id: roomTypeId, room_type_name: "Hostel", gender: null };

    // Published camp: nothing, whoever is in it.
    expect(await practicePasses(camp, who)).toEqual([]);

    await query("app", "UPDATE camps SET status = 'draft' WHERE id = ?", [camp.id]);
    const passes = await practicePasses((await getCamp(camp.id))!, who);
    const ids = passes.flatMap((p) => (p.person ? [p.person.id] : []));
    expect(ids).toEqual([madeUp.id]);
    expect(passes.find((p) => p.key === "cancelled")!.expect).toContain("Made Up's registration is cancelled");
  });
});
