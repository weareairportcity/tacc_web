import { beforeEach, describe, expect, it, vi } from "vitest";

// The leader cookie without a browser: next/headers' jar replaced by a Map.
const jar = new Map<string, string>();
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined),
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (opts: { name: string } | string) => void jar.delete(typeof opts === "string" ? opts : opts.name),
  }),
  headers: async () => new Headers(),
}));

const { query } = await import("@/lib/cf");
const { currentLeader, leaderAccounts, leaderName, newLeaderCode, signInLeader, switchLeader } = await import("@/lib/camp/leaders");
const { markScan } = await import("@/lib/camp/checkin");
const { scopeFor } = await import("@/lib/camp/reports");
const { assertRole } = await import("@/lib/camp/roles");
const { createRoom, createRoomType, updateRoom } = await import("@/lib/camp/rooms");
const { assignPerson } = await import("@/lib/camp/assignments");
const { giveKey, keyHistory, listKeyDistributors, listKeyRooms, takeKey, syncKeyOps } = await import("@/lib/camp/room-keys");
const { register } = await import("@/lib/camp/registrations");
const { teamOwner } = await import("@/lib/camp/team-app");
const { validateStaff } = await import("@/lib/camp/staff");
const { CampError } = await import("@/lib/camp/types");
const { ACTOR, attendee, checkInOpens, openCamp, paidUp } = await import("./helpers");

beforeEach(() => jar.clear());

const inbox = (owner: string) => query<{ kind: string; title: string; body: string }>("app", "SELECT kind, title, body FROM camp_inbox WHERE owner = ? ORDER BY id", [owner]);

describe("key distributors", () => {
  it("sign in with their own code for one room type, as their own role, and can switch to another account on the phone", async () => {
    const { camp, roomTypeId } = await openCamp();
    await expect(newLeaderCode(ACTOR, "keys", roomTypeId)).rejects.toThrow(CampError); // a name is needed
    const { code, id } = await newLeaderCode(ACTOR, "keys", roomTypeId, "Aba Johnson");
    expect(await signInLeader(code)).toEqual({ kind: "keys", value: roomTypeId });
    const me = (await currentLeader())!;
    expect(me).toMatchObject({ role: "keys", email: "leader:keys:Aba Johnson", codeId: id });
    expect(leaderName(me.email)).toBe("Aba Johnson (key distributor)");
    expect(teamOwner(me)).toBe(`leader:${id}`);
    expect(scopeFor(me)).toEqual({ kind: "room_type", value: roomTypeId, gender: null, holder: "Aba Johnson" });
    // Its own role: not a leader's or coordinator's pages; leaders don't get Scan.
    for (const role of ["leader", "coordinator", "medical", "admin"] as const) expect(() => assertRole(me, [role])).toThrow(CampError);
    expect(assertRole(me, ["coordinator", "keys"])).toBe(me);
    expect(() => validateStaff({ email: "keys@example.com", role: "keys", scope_kind: null, scope_value: null })).toThrow(CampError);

    // A Group Leader who's also a distributor switches between the two.
    const group = await newLeaderCode(ACTOR, "group", "Group 3", "Nana Yaa Amoakohene");
    const keys = await newLeaderCode(ACTOR, "keys", roomTypeId, "Nana Yaa Amoakohene");
    await signInLeader(group.code);
    await signInLeader(keys.code);
    expect((await currentLeader())!.role).toBe("keys");
    expect((await leaderAccounts()).map((a) => a.name)).toEqual(["Nana Yaa Amoakohene (key distributor)", "Nana Yaa Amoakohene (Group 3 leader)", "Aba Johnson (key distributor)"]);
    expect(await switchLeader(group.id)).toBe(true);
    expect((await currentLeader())!.role).toBe("leader");
    void camp;
  });

  it("check in only people of their room type who've paid in full, and say who to send the others to", async () => {
    const { camp, roomTypeId } = await openCamp();
    const other = await createRoomType(ACTOR, camp.id, { name: "Two in a room with AC", price_pesewas: 160000, capacity: 2 });
    await checkInOpens(camp.id);
    await newLeaderCode(ACTOR, "keys", other, "Aba Johnson");
    const scope = { kind: "room_type" as const, value: roomTypeId };
    const mine = await paidUp(camp, roomTypeId, { full_name: "Kofi Mine" });
    const theirs = await paidUp(camp, other, { full_name: "Esi Theirs" });
    const owing = await register(camp, attendee(roomTypeId, { full_name: "Yaw Owing" }));

    expect((await markScan("leader:keys:Ella Kabe", camp.id, mine.id, "checkin", scope)).already).toBe(false);
    await expect(markScan("leader:keys:Ella Kabe", camp.id, theirs.id, "checkin", scope)).rejects.toThrow("Esi Theirs is in Two in a room with AC. Direct them to Aba Johnson.");
    // Still owing: checked in, with no room and no key.
    const owes = await markScan("leader:keys:Ella Kabe", camp.id, owing.id, "checkin", scope, null, "leader:ella");
    expect(owes).toMatchObject({ already: false, keyGiven: false, keyable: false });
    expect(owes.person.room_label).toBeNull();
  });

  it("give the key to the first person checked in to a room, offer it after, and take it back on Undo", async () => {
    const { camp, roomTypeId } = await openCamp();
    await checkInOpens(camp.id);
    const room = await createRoom(ACTOR, camp.id, { label: "F1", room_type_id: roomTypeId, gender: "female", capacity: 4 });
    const old = await createRoom(ACTOR, camp.id, { label: "F2", room_type_id: roomTypeId, gender: "female", capacity: 4 });
    const ama = await paidUp(camp, roomTypeId, { full_name: "Ama First", gender: "female" });
    const esi = await paidUp(camp, roomTypeId, { full_name: "Esi Second", gender: "female" });
    const yaa = await paidUp(camp, roomTypeId, { full_name: "Yaa Before", gender: "female" });
    const efua = await paidUp(camp, roomTypeId, { full_name: "Efua After", gender: "female" });
    await assignPerson(ACTOR, room, ama.id);
    await assignPerson(ACTOR, room, esi.id);
    await assignPerson(ACTOR, old, yaa.id);
    await assignPerson(ACTOR, old, efua.id);
    const { code, id } = await newLeaderCode(ACTOR, "keys", roomTypeId, "Ella Kabe");
    await signInLeader(code);
    const me = (await currentLeader())!;
    const scope = scopeFor(me);
    const owner = teamOwner(me);

    // First in F1: they hold the key, and the scanning phone isn't sent a notification for it.
    const first = await markScan(me.email, camp.id, ama.id, "checkin", scope, null, owner);
    expect(first).toMatchObject({ keyGiven: true, keyable: false, person: { key_bearer_id: ama.id, key_bearer_name: "Ama First" } });
    expect(await inbox(`leader:${id}`)).toEqual([]);
    // Second in F1: the key is already out.
    const second = await markScan(me.email, camp.id, esi.id, "checkin", scope, null, owner);
    expect(second).toMatchObject({ keyGiven: false, keyable: false, person: { key_bearer_name: "Ama First" } });

    // F2: someone checked in before this, with no key recorded. The next one isn't first in, so it's offered, not given.
    await markScan(me.email, camp.id, yaa.id, "checkin", scope);
    const later = await markScan(me.email, camp.id, efua.id, "checkin", scope, null, owner);
    expect(later).toMatchObject({ keyGiven: false, keyable: true });

    // Undo Ama's check-in: the key goes back to the distributors.
    const { undoScan } = await import("@/lib/camp/checkin");
    await undoScan(me.email, camp.id, ama.id, "checkin", scope);
    expect((await listKeyRooms(camp.id, scope)).find((r) => r.label === "F1")!.holder).toBeNull();
    expect((await keyHistory(camp.id, room, scope)).map((h) => [h.action, h.bearer])).toEqual([
      ["take", "Ama First"],
      ["give", "Ama First"],
    ]);
  });

  it("hand a checked-in person their room's key and take it back, with the history and everyone told", async () => {
    const { camp, roomTypeId } = await openCamp();
    const other = await createRoomType(ACTOR, camp.id, { name: "Two in a room with AC", price_pesewas: 160000, capacity: 2 });
    await checkInOpens(camp.id);
    const room = await createRoom(ACTOR, camp.id, { label: "K1", room_type_id: roomTypeId, gender: "female", capacity: 4 });
    const otherRoom = await createRoom(ACTOR, camp.id, { label: "A1", room_type_id: other, gender: "female", capacity: 2 });
    const ama = await paidUp(camp, roomTypeId, { full_name: "Ama Bearer", gender: "female" });
    const esi = await paidUp(camp, roomTypeId, { full_name: "Esi Later", gender: "female" });
    const akos = await paidUp(camp, other, { full_name: "Akos Other", gender: "female" });
    await assignPerson(ACTOR, room, ama.id);
    await assignPerson(ACTOR, room, esi.id);
    await assignPerson(ACTOR, otherRoom, akos.id);
    const { code, id } = await newLeaderCode(ACTOR, "keys", roomTypeId, "Ella Kabe");
    await signInLeader(code);
    const me = (await currentLeader())!;
    const scope = scopeFor(me);
    const owner = teamOwner(me);

    // Only their room type is listed, empty rooms too, and every key starts with the distributors.
    const empty = await createRoom(ACTOR, camp.id, { label: "K2", room_type_id: roomTypeId, gender: "male", capacity: 4 });
    const listed = await listKeyRooms(camp.id, scope);
    expect(listed.map((r) => [r.label, r.holder, r.suggested])).toEqual([
      ["K1", null, ama.id],
      ["K2", null, null],
    ]);
    void empty;

    // Not checked in yet: no key.
    await expect(giveKey(me.email, owner, camp.id, room, ama.id, scope)).rejects.toThrow(/Check Ama Bearer in first/);
    await markScan(me.email, camp.id, ama.id, "checkin", scope);
    expect(await giveKey(me.email, owner, camp.id, room, ama.id, scope)).toEqual({ already: false });
    expect(await giveKey(me.email, owner, camp.id, room, ama.id, scope)).toEqual({ already: true });
    const after = (await listKeyRooms(camp.id, { kind: "all" })).find((r) => r.label === "K1")!;
    expect(after).toMatchObject({ holder: { full_name: "Ama Bearer" }, given_by: "Ella Kabe (key distributor)" });

    // Another room type's key isn't theirs to move.
    await expect(giveKey(me.email, owner, camp.id, otherRoom, akos.id, scope)).rejects.toThrow(/isn't one of yours/);

    // A coordinator takes it back: the distributor who gave it hears.
    expect(await takeKey(ACTOR, `staff:${ACTOR}`, camp.id, room, { kind: "all" })).toEqual({ already: false });
    expect(await takeKey(ACTOR, `staff:${ACTOR}`, camp.id, room, { kind: "all" })).toEqual({ already: true });
    expect((await listKeyRooms(camp.id, scope))[0].holder).toBeNull();

    const history = await keyHistory(camp.id, room, scope);
    expect(history.map((h) => [h.action, h.bearer, h.by])).toEqual([
      ["take", "Ama Bearer", "coordinator"],
      ["give", "Ama Bearer", "Ella Kabe (key distributor)"],
    ]);
    const told = await inbox(`leader:${id}`);
    expect(told.map((t) => [t.kind, t.title])).toEqual([
      ["keys", "Key for K1 handed over"],
      ["keys", "Key for K1 taken back"],
    ]);
    expect(told[1].body).toBe("coordinator took the key for room K1 back from Ama Bearer.");
  });

  it("a key has one holder: a second hand-out is refused until it is taken back, and an offline retry does it once", async () => {
    const { camp, roomTypeId } = await openCamp();
    await checkInOpens(camp.id);
    const room = await createRoom(ACTOR, camp.id, { label: "K1", room_type_id: roomTypeId, gender: "female", capacity: 4 });
    const ama = await paidUp(camp, roomTypeId, { full_name: "Ama Bearer", gender: "female" });
    const esi = await paidUp(camp, roomTypeId, { full_name: "Esi Later", gender: "female" });
    await assignPerson(ACTOR, room, ama.id);
    await assignPerson(ACTOR, room, esi.id);
    const all = { kind: "all" as const };
    await markScan(ACTOR, camp.id, ama.id, "checkin", all);
    await markScan(ACTOR, camp.id, esi.id, "checkin", all);
    expect(await giveKey(ACTOR, `staff:${ACTOR}`, camp.id, room, ama.id, all)).toEqual({ already: false });
    // The phone that was offline sends its hand-out later: refused, and Ama still has it.
    await expect(giveKey("leader:keys:Ella", "leader:x", camp.id, room, esi.id, all)).rejects.toThrow(/already with Ama Bearer/);
    expect((await listKeyRooms(camp.id, all))[0].holder?.full_name).toBe("Ama Bearer");
    // Taken back, then it can go to Esi.
    await takeKey(ACTOR, `staff:${ACTOR}`, camp.id, room, all);
    const op = { id: "11111111-1111-4111-8111-111111111111", kind: "give" as const, room_id: room, registration_id: esi.id };
    expect((await syncKeyOps(ACTOR, `staff:${ACTOR}`, camp.id, [op], all))[0]).toMatchObject({ ok: true });
    // Sent again (the answer never reached the phone): still done once.
    expect((await syncKeyOps(ACTOR, `staff:${ACTOR}`, camp.id, [op], all))[0]).toMatchObject({ ok: true });
    expect((await keyHistory(camp.id, room, all)).filter((h) => h.action === "give" && h.bearer === "Esi Later")).toHaveLength(1);
  });

  it("a view-only distributor sees every room but acts only on the rooms given to them", async () => {
    const { camp, roomTypeId } = await openCamp();
    await checkInOpens(camp.id);
    const mine = await createRoom(ACTOR, camp.id, { label: "M1", room_type_id: roomTypeId, gender: "male", capacity: 4 });
    const theirs = await createRoom(ACTOR, camp.id, { label: "M2", room_type_id: roomTypeId, gender: "male", capacity: 4 });
    const kofi = await paidUp(camp, roomTypeId, { full_name: "Kofi Mine", gender: "male" });
    const yaw = await paidUp(camp, roomTypeId, { full_name: "Yaw Theirs", gender: "male" });
    await assignPerson(ACTOR, mine, kofi.id);
    await assignPerson(ACTOR, theirs, yaw.id);
    await newLeaderCode(ACTOR, "keys", roomTypeId, "Eunice", "male");
    await newLeaderCode(ACTOR, "keys", roomTypeId, "Symphony", "male");
    await query("app", "INSERT INTO camp_key_rooms (room_id, holder_name, updated_by) VALUES (?, ?, ?), (?, ?, ?)", [mine, "Eunice", ACTOR, theirs, "Symphony", ACTOR]);
    const scope = { kind: "room_type" as const, value: roomTypeId, gender: "male" as const, holder: "Eunice", owned: true };
    const listed = await listKeyRooms(camp.id, scope);
    expect(listed.map((r) => [r.label, r.mine])).toEqual([["M1", true], ["M2", false]]);
    await expect(markScan("leader:keys:Eunice", camp.id, yaw.id, "checkin", scope)).rejects.toThrow(/Symphony/);
    expect((await markScan("leader:keys:Eunice", camp.id, kofi.id, "checkin", scope)).already).toBe(false);
    await expect(giveKey("leader:keys:Eunice", "leader:e", camp.id, theirs, yaw.id, scope)).rejects.toThrow(/isn't one of yours/);
    expect(await giveKey("leader:keys:Eunice", "leader:e", camp.id, mine, kofi.id, scope)).toEqual({ already: false });
    // A room that changes gender goes back to whoever looks after that half: the hand-given owner is dropped.
    const empty = await createRoom(ACTOR, camp.id, { label: "M3", room_type_id: roomTypeId, gender: "male", capacity: 4 });
    await query("app", "INSERT INTO camp_key_rooms (room_id, holder_name, updated_by) VALUES (?, ?, ?)", [empty, "Symphony", ACTOR]);
    await updateRoom(ACTOR, empty, { room_type_id: roomTypeId, label: "M3", gender: "female", capacity: 4 });
    expect(await query("app", "SELECT 1 FROM camp_key_rooms WHERE room_id = ?", [empty])).toHaveLength(0);
  });

  it("split a shared room type: one has its men's rooms, the other its women's, for check-in and keys", async () => {
    const { camp, roomTypeId } = await openCamp();
    await checkInOpens(camp.id);
    const men = await createRoom(ACTOR, camp.id, { label: "C1-323", room_type_id: roomTypeId, gender: "male", capacity: 8 });
    const women = await createRoom(ACTOR, camp.id, { label: "C2-371", room_type_id: roomTypeId, gender: "female", capacity: 8 });
    const kofi = await paidUp(camp, roomTypeId, { full_name: "Kofi Man", gender: "male" });
    const ama = await paidUp(camp, roomTypeId, { full_name: "Ama Woman", gender: "female" });
    await assignPerson(ACTOR, men, kofi.id);
    await assignPerson(ACTOR, women, ama.id);
    const eunice = await newLeaderCode(ACTOR, "keys", roomTypeId, "Eunice Attabra", "male");
    await newLeaderCode(ACTOR, "keys", roomTypeId, "Nana Yaa Amoakohene", "female");
    await signInLeader(eunice.code);
    const me = (await currentLeader())!;
    const scope = scopeFor(me);
    expect(scope).toEqual({ kind: "room_type", value: roomTypeId, gender: "male", holder: "Eunice Attabra" });

    // Only the men's rooms, and only men check in with her.
    expect((await listKeyRooms(camp.id, scope)).map((r) => r.label)).toEqual(["C1-323"]);
    await markScan(me.email, camp.id, kofi.id, "checkin", scope);
    await expect(markScan(me.email, camp.id, ama.id, "checkin", scope)).rejects.toThrow("Ama Woman is in Hostel, women's rooms. Direct them to Nana Yaa Amoakohene.");

    // Keys: her rooms only.
    expect(await giveKey(me.email, teamOwner(me), camp.id, men, kofi.id, scope)).toEqual({ already: false });

    // Coordinators' Rooms › Keys: each room names its distributor, and each distributor has their numbers.
    const all = await listKeyRooms(camp.id, { kind: "all" });
    expect(all.map((r) => [r.label, r.distributors, r.holder?.full_name ?? null])).toEqual([
      ["C1-323", ["Eunice Attabra"], "Kofi Man"],
      ["C2-371", ["Nana Yaa Amoakohene"], null],
    ]);
    const team = await listKeyDistributors(camp.id, all);
    expect(team.map((d) => [d.name, d.gender, d.rooms, d.keys_in, d.keys_out, d.checked_in, d.coming])).toEqual([
      ["Eunice Attabra", "male", 1, 0, 1, 1, 1],
      ["Nana Yaa Amoakohene", "female", 1, 1, 0, 0, 1],
    ]);
    // Eunice signed in above. (Nana Yaa's "last seen" is kept by name, so the shared test database may remember an earlier run.)
    expect(team[0].last_seen).not.toBeNull();
    await markScan(ACTOR, camp.id, ama.id, "checkin");
    await expect(giveKey(me.email, teamOwner(me), camp.id, women, ama.id, scope)).rejects.toThrow(/isn't one of yours/);
  });
});
