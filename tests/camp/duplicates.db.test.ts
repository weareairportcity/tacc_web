import { describe, expect, it } from "vitest";
import { dismissDuplicates, listDuplicates } from "@/lib/camp/duplicates";
import { register } from "@/lib/camp/registrations";
import { ACTOR, attendee, openCamp } from "./helpers";

describe("duplicates", () => {
  it("stops flagging people a coordinator marked as different", async () => {
    const { camp, roomTypeId } = await openCamp();
    const a = await register(camp, attendee(roomTypeId, { full_name: "Esi Mensah", phone: "0244111111" }));
    const b = await register(camp, attendee(roomTypeId, { full_name: "Esi Mensah", phone: "0244222222" }));
    const ids = [a, b].map((r) => (typeof r === "string" ? r : (r as { id: string }).id));
    expect((await listDuplicates(camp.id)).length).toBe(1);
    await dismissDuplicates(ACTOR, camp.id, ids);
    await dismissDuplicates(ACTOR, camp.id, ids);
    expect(await listDuplicates(camp.id)).toEqual([]);
  });
});
