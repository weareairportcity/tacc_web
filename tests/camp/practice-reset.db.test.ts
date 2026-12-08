import { describe, expect, it } from "vitest";
import { query } from "@/lib/cf";
import { arrivalCounts, markScan, undoScan } from "@/lib/camp/checkin";
import { liveVersion, practiceLive } from "@/lib/camp/practice-live";
import { resetPractice, savePracticeStart } from "@/lib/camp/practice-reset";
import { createRooms } from "@/lib/camp/rooms";
import { ACTOR, checkInOpens, openCamp, paidUp } from "./helpers";

const state = (campId: string) =>
  query<{ full_name: string; here: number; room: string | null }>(
    "app",
    `SELECT r.full_name, r.checked_in_at IS NOT NULL AS here, x.label AS room FROM camp_registrations r
     LEFT JOIN camp_room_assignments a ON a.registration_id = r.id LEFT JOIN camp_rooms x ON x.id = a.room_id
     WHERE r.camp_id = ? ORDER BY r.full_name`,
    [campId],
  );

describe("resetting a practice camp", () => {
  it("puts check-ins, beds and the count back, and refuses a real camp", async () => {
    const { camp, roomTypeId } = await openCamp();
    await checkInOpens(camp.id);
    await createRooms(ACTOR, camp.id, [{ room_type_id: roomTypeId, label: "P1-101", gender: "male", capacity: 4, floor: 1 }]);
    const early = await paidUp(camp, roomTypeId, { full_name: "Already Here Test", gender: "male" });
    const due = await paidUp(camp, roomTypeId, { full_name: "Due Today Test", gender: "male" });
    await markScan(ACTOR, camp.id, early.id, "checkin");

    // A real camp (open, or with a real number) can't be saved or reset.
    expect(await savePracticeStart(camp.id)).toBe(false);
    await expect(resetPractice(ACTOR, camp.id)).rejects.toThrow("Only a practice camp");
    await query("app", "UPDATE camps SET status = 'draft' WHERE id = ?", [camp.id]);
    await expect(resetPractice(ACTOR, camp.id)).rejects.toThrow("Only a practice camp");
    await query("app", "UPDATE camp_registrations SET phone = '233000' || substr(phone, 7) WHERE camp_id = ?", [camp.id]);

    expect(await savePracticeStart(camp.id)).toBe(true);
    const start = await state(camp.id);
    await markScan(ACTOR, camp.id, due.id, "checkin");
    await undoScan(ACTOR, camp.id, early.id, "checkin");
    await savePracticeStart(camp.id); // keeps the first one
    expect(await state(camp.id)).not.toEqual(start);

    // The practice screen: who's green, what just happened, and a version that moves with it.
    const who = { id: "x", name: "Dist", room_type_id: roomTypeId, room_type_name: "", gender: null };
    const live = await practiceLive(camp, who);
    const all = [...live.rooms.flatMap((r) => r.people), ...live.noRoom];
    expect(all.map((p) => [p.name, p.here]).sort()).toEqual([["Already Here Test", false], ["Due Today Test", true]]);
    expect(live.events.slice(0, 2).map((e) => e.text)).toEqual(["Already Here Test: check-in undone", "Due Today Test checked in"]);
    expect(live.version).toBe(await liveVersion(camp.id));

    await resetPractice(ACTOR, camp.id);
    expect(await liveVersion(camp.id)).toBeGreaterThan(live.version);
    expect((await practiceLive(camp, who)).events).toEqual([]);
    expect(await state(camp.id)).toEqual(start);
    expect((await arrivalCounts(camp.id)).here).toBe(1);
  });
});
