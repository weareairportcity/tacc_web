import { describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }), headers: async () => new Headers() }));

const { query } = await import("@/lib/cf");
const { arrivalCounts, arrivalPage, findArrivals, foodDays, foodHistory, foodOn, getArrival, markScan, scanRoster, syncScans, undoScan } = await import("@/lib/camp/checkin");
const { newLeaderCode } = await import("@/lib/camp/leaders");
const { createRoomType, createRooms } = await import("@/lib/camp/rooms");
const { register } = await import("@/lib/camp/registrations");
const { tellScan } = await import("@/lib/camp/scan-told");
const { ACTOR, attendee, checkInOpens, openCamp, paidUp } = await import("./helpers");

// Food: the same pass, once a person a day, for anyone in the camp. Someone
// not checked in yet is checked in by a coordinator (or their room type's key
// distributor); a leader's scan feeds them and says where to send them.

const LEADER = "leader:fellowship:Kofi Boateng";
const leaderScope = { kind: "fellowship" as const, value: "Qadash" };
const meals = (id: string) => query<{ day: string; given_by: string }>("app", "SELECT day, given_by FROM camp_meals WHERE registration_id = ? ORDER BY day", [id]);
const history = (id: string) => query<{ action: string; actor: string }>("app", "SELECT action, actor FROM camp_audit_log WHERE entity_id = ? AND action LIKE 'registration.%' ORDER BY id", [id]);

async function setUp() {
  const { camp, roomTypeId: hostel } = await openCamp();
  const other = await createRoomType(ACTOR, camp.id, { name: "Two in a room", price_pesewas: 120000, capacity: 2 });
  await createRooms(ACTOR, camp.id, [
    { room_type_id: hostel, label: "D2-470", gender: "female", capacity: 4 },
    { room_type_id: hostel, label: "D1-450", gender: "male", capacity: 4 },
    { room_type_id: other, label: "E2-551", gender: "female", capacity: 2 },
  ]);
  await newLeaderCode(ACTOR, "keys", hostel, "Aba Johnson");
  await newLeaderCode(ACTOR, "keys", other, "Esi Owusu");
  return { camp, hostel, other };
}

describe("food", () => {
  it("is once a day; a coordinator's scan checks in whoever hasn't, and the counts and lists follow", async () => {
    const { camp, hostel } = await setUp();
    const ama = await paidUp(camp, hostel, { full_name: "Ama Mensah" });
    const owing = (await register(camp, attendee(hostel, { full_name: "Owes Money" }))).id;

    // Not before the night before camp.
    await expect(markScan(ACTOR, camp.id, ama.id, "food")).rejects.toThrow("Food scanning opens the night before camp");
    await checkInOpens(camp.id);

    const first = await markScan(ACTOR, camp.id, ama.id, "food");
    expect(first).toMatchObject({ already: false, checkedIn: true, warning: null });
    expect(first.person.checked_in_at).not.toBeNull();
    expect(first.person.room_label).toBe("D2-470");
    expect(first.person.fed_by).toBe(ACTOR);
    // First into the room: no key on a coordinator scan without a team owner.
    expect(await meals(ama.id)).toEqual([{ day: new Date().toISOString().slice(0, 10), given_by: ACTOR }]);

    // Twice the same day: no.
    const again = await markScan(LEADER, camp.id, ama.id, "food", leaderScope);
    expect(again).toMatchObject({ already: true });
    expect(again.person.fed_by).toBe(ACTOR);
    expect(await meals(ama.id)).toHaveLength(1);

    // Not paid in full and not checked in, on a phone that can't check them in: no food, and what they owe.
    await expect(markScan(LEADER, camp.id, owing, "food", leaderScope)).rejects.toThrow(/No food yet: Owes still has GHS 600(\.00)? outstanding/);

    // Counts and lists.
    expect((await arrivalCounts(camp.id)).fed).toBe(1);
    expect((await arrivalCounts(camp.id)).here).toBe(1);
    expect((await arrivalCounts(camp.id, leaderScope)).fed).toBe(1);
    expect((await arrivalPage(camp.id, "food", "here")).map((p) => p.id)).toEqual([ama.id]);
    expect((await arrivalPage(camp.id, "food", "notYet")).map((p) => p.id)).toEqual([owing]);

    // History, and nobody is texted for food.
    expect(await history(ama.id)).toEqual(
      expect.arrayContaining([
        { action: "registration.check_in", actor: ACTOR },
        { action: "registration.meal", actor: ACTOR },
      ]),
    );
    expect(await tellScan(camp.id, ama.id, "food")).toBeNull();

    // Undo: a leader can't take back someone else's; a coordinator can. The check-in stays.
    await expect(undoScan(LEADER, camp.id, ama.id, "food", leaderScope)).rejects.toThrow("Only whoever scanned it");
    await undoScan(ACTOR, camp.id, ama.id, "food");
    expect(await meals(ama.id)).toEqual([]);
    expect((await arrivalCounts(camp.id)).fed).toBe(0);
    expect((await getArrival(ama.id))!.checked_in_at).not.toBeNull();
    // And they can be fed again today.
    expect(await markScan(ACTOR, camp.id, ama.id, "food")).toMatchObject({ already: false, checkedIn: false });

    // A coordinator's scan checks in someone still owing (no room), and checked in is enough for food.
    const owed = await markScan(ACTOR, camp.id, owing, "food");
    expect(owed).toMatchObject({ already: false, checkedIn: true });
    expect(owed.person.checked_in_at).not.toBeNull();
    expect(owed.person.room_label).toBeNull();
  });

  it("a leader feeds anyone, checks nobody in, and is told where to send them", async () => {
    const { camp, hostel, other } = await setUp();
    await checkInOpens(camp.id);
    const stranger = await paidUp(camp, other, { full_name: "Efua Stranger", fellowship: "Theios" });

    // Not one of the leader's people, and not checked in: fed, with a warning naming the distributor.
    const r = await markScan(LEADER, camp.id, stranger.id, "food", leaderScope);
    expect(r).toMatchObject({ already: false, checkedIn: false });
    expect(r.warning).toBe("Efua hasn't checked in yet. Send them to the key distributors (Esi Owusu) to check in.");
    expect(r.person.checked_in_at).toBeNull();
    // Seen as a leader sees them.
    expect(r.person.health_notes).toBe("");

    // Found by name for food, though not in the leader's fellowship.
    expect((await findArrivals(camp.id, "Efua", leaderScope)).length).toBe(0);
    expect((await findArrivals(camp.id, "Efua", leaderScope, true)).map((p) => p.id)).toEqual([stranger.id]);

    // The leader's own scan can be taken back by them.
    await undoScan(LEADER, camp.id, stranger.id, "food", leaderScope);
    expect(await meals(stranger.id)).toEqual([]);
    void hostel;
  });

  it("a key distributor checks in their own room type, and points the others to theirs", async () => {
    const { camp, hostel, other } = await setUp();
    await checkInOpens(camp.id);
    const mine = await paidUp(camp, hostel, { full_name: "Kwame Mine", gender: "male" });
    const theirs = await paidUp(camp, other, { full_name: "Akos Theirs" });
    const aba = { kind: "room_type" as const, value: hostel, gender: null, holder: "Aba Johnson" };
    const ABA = "leader:keys:Aba Johnson";

    const own = await markScan(ABA, camp.id, mine.id, "food", aba, null, "leader:aba");
    expect(own).toMatchObject({ already: false, checkedIn: true });
    expect(own.person.room_label).toBe("D1-450");
    // First in the room, on a distributor's phone: they hold the key.
    expect(own.keyGiven).toBe(true);

    const other1 = await markScan(ABA, camp.id, theirs.id, "food", aba);
    expect(other1).toMatchObject({ already: false, checkedIn: false });
    expect(other1.warning).toBe("Not checked in yet. Akos Theirs is in Two in a room. Direct them to Esi Owusu.");
    expect((await getArrival(theirs.id))!.checked_in_at).toBeNull();

    // The phone's copy of the list is the whole camp, marking who this phone checks in.
    const roster = await scanRoster(camp.id, aba);
    expect(roster.find((p) => p.id === mine.id)).toMatchObject({ mine: 1 });
    expect(roster.find((p) => p.id === theirs.id)).toMatchObject({ mine: 0 });
    expect(roster.find((p) => p.id === theirs.id)!.fed_at).not.toBeNull();
  });

  it("scans kept with no signal count for the day they happened", async () => {
    const { camp, hostel } = await setUp();
    await checkInOpens(camp.id);
    const ama = await paidUp(camp, hostel, { full_name: "Ama Late" });
    const yesterday = new Date(Date.now() - 86_400_000).toISOString();
    const synced = await syncScans(ACTOR, camp.id, [
      { key: "a", id: ama.id, mode: "food", at: yesterday },
      { key: "b", id: ama.id, mode: "food", at: yesterday },
    ]);
    expect(synced.map((s) => s.ok && s.already)).toEqual([false, true]);
    // Yesterday's doesn't stop today's.
    expect(await markScan(ACTOR, camp.id, ama.id, "food")).toMatchObject({ already: false });
    expect((await meals(ama.id)).map((m) => m.day)).toEqual([yesterday.slice(0, 10), new Date().toISOString().slice(0, 10)]);

    // A tab for each day, and each day's list.
    const [y, t] = [yesterday.slice(0, 10), new Date().toISOString().slice(0, 10)];
    expect(await foodDays(camp.id)).toEqual([y, t]);
    expect((await foodOn(camp.id, y)).map((p) => [p.id, p.fed_at])).toEqual([[ama.id, yesterday]]);
    expect((await foodOn(camp.id, t)).map((p) => p.id)).toEqual([ama.id]);

    // Yesterday's was a mistake: taken back, and the history keeps both.
    await undoScan(ACTOR, camp.id, ama.id, "food", { kind: "all" }, y);
    expect(await foodOn(camp.id, y)).toEqual([]);
    const h = await foodHistory(camp.id, ama.id);
    expect(h.meals.map((m) => m.day)).toEqual([t]);
    expect(h.events.map((e) => [e.day, e.undone])).toEqual([
      [y, true],
      [t, false],
      [y, false],
    ]);
    expect(await foodDays(camp.id)).toEqual([t]);
  });
});

describe("food switched off in Settings", () => {
  it("refuses every food scan, from anyone, until it's back on", async () => {
    const { camp, hostel } = await setUp();
    await checkInOpens(camp.id);
    const ama = await paidUp(camp, hostel, { full_name: "Ama Mensah" });
    const { setCoordinatorFood } = await import("@/lib/camp/camps");
    await setCoordinatorFood(ACTOR, camp.id, false);
    await expect(markScan(ACTOR, camp.id, ama.id, "food")).rejects.toThrow("Food scanning is off for now");
    await expect(markScan(LEADER, camp.id, ama.id, "food", leaderScope)).rejects.toThrow("Food scanning is off for now");
    await expect(markScan("leader:food:Efua", camp.id, ama.id, "food")).rejects.toThrow("Food scanning is off for now");
    expect(await meals(ama.id)).toHaveLength(0);
    await setCoordinatorFood(ACTOR, camp.id, true);
    expect((await markScan(LEADER, camp.id, ama.id, "food", leaderScope)).already).toBe(false);
  });
});
