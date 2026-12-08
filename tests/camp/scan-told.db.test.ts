import { beforeEach, describe, expect, it, vi } from "vitest";
import { query } from "@/lib/cf";
import { markScan, undoScan } from "@/lib/camp/checkin";
import { createRooms } from "@/lib/camp/rooms";
import { tellScan } from "@/lib/camp/scan-told";
import { ACTOR, checkInOpens, openCamp, paidUp } from "./helpers";

// Texts are caught here: nothing leaves the test.
const sms = vi.hoisted(() => ({ sent: [] as string[] }));
vi.mock("@/lib/mnotify", async (original) => ({
  ...(await original<typeof import("@/lib/mnotify")>()),
  sendSMS: vi.fn(async (_to: string, text: string) => (sms.sent.push(text), true)),
}));

const told = (id: string) => query<{ n: number }>("app", "SELECT COUNT(*) AS n FROM camp_room_sms WHERE registration_id = ?", [id]).then((r) => r[0].n);

describe("telling someone after a scan", () => {
  beforeEach(() => {
    sms.sent.length = 0;
  });

  it("says nothing when they check in, then tells them once when the phone moves on", async () => {
    const { camp, roomTypeId } = await openCamp();
    await checkInOpens(camp.id);
    await createRooms(ACTOR, camp.id, [{ room_type_id: roomTypeId, label: "D1-449", gender: "male", capacity: 4, floor: 1 }]);
    const p = await paidUp(camp, roomTypeId, { full_name: "Kofi Told Test", gender: "male" });
    await markScan(ACTOR, camp.id, p.id, "checkin");
    expect(sms.sent).toEqual([]);

    expect(await tellScan(camp.id, p.id, "checkin")).toBe("text");
    expect(sms.sent).toEqual(["Hi Kofi, you're checked in and your room is ready. Open Commune on your home page to see your room and roommates. - The Airport City Church"]);
    expect(await told(p.id)).toBe(1);
    expect(await tellScan(camp.id, p.id, "checkin")).toBeNull();
    expect(sms.sent).toHaveLength(1);

    await markScan(ACTOR, camp.id, p.id, "shirt");
    expect(await tellScan(camp.id, p.id, "shirt")).toBe("text");
    expect(sms.sent[1]).toMatch(/^Hi Kofi, you've collected your T-shirt/);
  });

  it("sends nothing for a scan that was undone, or for another camp or scope", async () => {
    const { camp, roomTypeId } = await openCamp();
    await checkInOpens(camp.id);
    const p = await paidUp(camp, roomTypeId, { full_name: "Ama Undone Test", gender: "female" });
    await markScan(ACTOR, camp.id, p.id, "checkin");
    await undoScan(ACTOR, camp.id, p.id, "checkin");
    expect(await tellScan(camp.id, p.id, "checkin")).toBeNull();
    await markScan(ACTOR, camp.id, p.id, "checkin");
    expect(await tellScan("00000000-0000-0000-0000-000000000000", p.id, "checkin")).toBeNull();
    expect(await tellScan(camp.id, p.id, "checkin", { kind: "fellowship", value: "Nowhere" })).toBeNull();
    expect(sms.sent).toEqual([]);
    // No room could be given: the words don't promise one.
    await tellScan(camp.id, p.id, "checkin");
    expect(sms.sent).toEqual(["Hi Ama, you're checked in. A coordinator will give you your room. - The Airport City Church"]);
  });
});
