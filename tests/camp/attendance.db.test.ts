import { describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }), headers: async () => new Headers() }));

const { query } = await import("@/lib/cf");
const { arrivalCounts, arrivalPage, attendanceByFellowship, markScan, presentOwing, scanRoster, undoScan } = await import("@/lib/camp/checkin");
const { newLeaderCode } = await import("@/lib/camp/leaders");
const { createRooms } = await import("@/lib/camp/rooms");
const { register } = await import("@/lib/camp/registrations");
const { tellScan } = await import("@/lib/camp/scan-told");
const { ACTOR, attendee, checkInOpens, openCamp, paidUp } = await import("./helpers");

// Attendance: a leader marks their own people present (the food team, anyone).
// It gives no room and doesn't check them in; only check-in does.

const LEADER = "leader:fellowship:Kofi Boateng";
const leaderScope = { kind: "fellowship" as const, value: "Qadash" };
const FOOD = "leader:food:Efua Food";

describe("attendance", () => {
  it("marks people present once, with no room, for a leader's own people; food follows; undo is the marker's", async () => {
    const { camp, roomTypeId } = await openCamp();
    await createRooms(ACTOR, camp.id, [{ room_type_id: roomTypeId, label: "D2-470", gender: "female", capacity: 4 }]);
    await newLeaderCode(ACTOR, "keys", roomTypeId, "Aba Johnson");
    const ama = await paidUp(camp, roomTypeId, { full_name: "Ama Mensah", fellowship: "Qadash" });
    const owing = (await register(camp, attendee(roomTypeId, { full_name: "Owes Money", fellowship: "Qadash" }))).id;
    const elsewhere = await paidUp(camp, roomTypeId, { full_name: "Esi Elsewhere", fellowship: "Theios" });

    await expect(markScan(LEADER, camp.id, ama.id, "attendance", leaderScope)).rejects.toThrow("Attendance opens the night before camp");
    await checkInOpens(camp.id);

    const r = await markScan(LEADER, camp.id, ama.id, "attendance", leaderScope);
    expect(r).toMatchObject({ already: false, room: null, keyable: false, keyGiven: false });
    expect(r.warning).toBe("Not checked in yet. Send Ama to the key distributors (Aba Johnson) to check in and get their room.");
    expect(r.person.attended_by).toBe(LEADER);
    // Not checked in, and no room.
    expect(r.person.checked_in_at).toBeNull();
    expect(r.person.room_label).toBeNull();
    // Nobody is told.
    expect(await tellScan(camp.id, ama.id, "attendance")).toBeNull();
    // Once. Scanned again: flagged, counted and kept in History.
    const twice = await markScan(FOOD, camp.id, ama.id, "attendance");
    expect(twice).toMatchObject({ already: true, warning: "Scanned twice: this pass was already marked present." });
    expect(twice.person.attended_repeats).toBe(1);
    expect(twice.person.attended_by).toBe(LEADER);
    // Only their own people.
    await expect(markScan(LEADER, camp.id, elsewhere.id, "attendance", leaderScope)).rejects.toThrow("isn't in Qadash");
    // The food team marks anyone.
    expect((await markScan(FOOD, camp.id, elsewhere.id, "attendance")).already).toBe(false);

    // Counts and lists: present, still not here (checked in).
    const counts = await arrivalCounts(camp.id, leaderScope);
    expect(counts).toMatchObject({ present: 1, here: 0 });
    expect((await arrivalPage(camp.id, "attendance", "here", leaderScope)).map((p) => p.id)).toEqual([ama.id]);
    expect((await arrivalPage(camp.id, "checkin", "notYet")).find((p) => p.id === ama.id)?.attended_at).toBeTruthy();
    expect((await scanRoster(camp.id, leaderScope)).find((p) => p.id === ama.id)?.attended_at).toBeTruthy();

    // Someone still owing, marked present, gets food from a leader: present is enough.
    await markScan(LEADER, camp.id, owing, "attendance", leaderScope);
    expect((await markScan(LEADER, camp.id, owing, "food", leaderScope)).already).toBe(false);
    // Coordinators rank fellowships by the share arrived.
    const ranks = await attendanceByFellowship(camp.id);
    // Both all here: more people first.
    expect(ranks.map((f) => [f.fellowship, f.present, f.total])).toEqual([["Qadash", 2, 2], ["Theios", 1, 1]]);
    // The Attendance page lists who's here and still owes.
    expect((await presentOwing(camp.id, leaderScope)).map((p) => p.full_name)).toEqual(["Owes Money"]);

    // Only whoever marked them (or a coordinator) takes it back.
    await expect(undoScan(FOOD, camp.id, ama.id, "attendance", { kind: "all" }, null, false)).rejects.toThrow("Only whoever marked them");
    await undoScan(LEADER, camp.id, ama.id, "attendance", leaderScope, null, false);
    expect((await arrivalCounts(camp.id, leaderScope)).present).toBe(1); // Owes Money still

    // A key distributor's check-in gives the room; checked in counts as present.
    const checked = await markScan(ACTOR, camp.id, ama.id, "checkin");
    expect(checked.person.room_label).toBe("D2-470");
    expect((await markScan(LEADER, camp.id, ama.id, "attendance", leaderScope)).already).toBe(true);
    const log = await query<{ action: string }>("app", "SELECT action FROM camp_audit_log WHERE entity_id = ? AND action LIKE 'registration.attendance%' ORDER BY id", [ama.id]);
    expect(log.map((l) => l.action)).toEqual(["registration.attendance", "registration.attendance_again", "registration.attendance_undo"]);
  });
});
