import { describe, expect, it } from "vitest";
import { query } from "@/lib/cf";
import { assignPerson, moveIntoRoom, unassign } from "@/lib/camp/assignments";
import { keepRoomReps, keyHistory } from "@/lib/camp/room-keys";
import { renameRoom, swapRooms } from "@/lib/camp/room-swap";
import { createRoom, createRoomType } from "@/lib/camp/rooms";
import type { Scope } from "@/lib/camp/scope";
import { ACTOR, openCamp, paidUp } from "./helpers";

// Keys › a room: rename it, move everyone, or swap two rooms. Local Worker → D1.

async function setup() {
  const { camp, roomTypeId } = await openCamp();
  const room = (label: string, capacity = 4) => createRoom(ACTOR, camp.id, { label, room_type_id: roomTypeId, gender: "female", capacity });
  const [a, b, c] = [await room("A1"), await room("B1"), await room("C1", 2)];
  const people = [];
  for (let i = 0; i < 5; i++) people.push(await paidUp(camp, roomTypeId, { full_name: `Person${i + 1} Surname` }));
  await query("app", "DELETE FROM camp_room_assignments WHERE registration_id IN (SELECT id FROM camp_registrations WHERE camp_id = ?)", [camp.id]);
  const scope: Scope = { kind: "room_type", value: roomTypeId, gender: null, holder: "Aba Johnson" };
  return { camp, roomTypeId, a, b, c, people, scope };
}

const checkedIn = (id: string, at: string) => query("app", "UPDATE camp_registrations SET checked_in_at = ?, checked_in_by = 'x' WHERE id = ?", [at, id]);
const bearers = async (...rooms: string[]) => {
  const rows = await query<{ room_id: string; bearer_id: string | null }>("app", `SELECT room_id, bearer_id FROM camp_room_keys WHERE room_id IN (${rooms.map(() => "?").join(", ")})`, rooms);
  return rooms.map((r) => rows.find((k) => k.room_id === r)?.bearer_id ?? null);
};

const inRoom = async (roomId: string) =>
  (await query<{ registration_id: string }>("app", "SELECT registration_id FROM camp_room_assignments WHERE room_id = ? ORDER BY assigned_at", [roomId])).map((r) => r.registration_id);

describe("a key distributor changing rooms", () => {
  it("swaps two rooms' people: the old keys go back, then each room's first one checked in holds its key", async () => {
    const { camp, a, b, people: [p1, p2, p3], scope } = await setup();
    await assignPerson(ACTOR, a, p1.id);
    await assignPerson(ACTOR, a, p2.id);
    await assignPerson(ACTOR, b, p3.id);
    await checkedIn(p2.id, "2026-12-10T09:00:00Z");
    await checkedIn(p1.id, "2026-12-10T10:00:00Z");
    await checkedIn(p3.id, "2026-12-10T11:00:00Z");
    await query("app", "INSERT INTO camp_room_keys (room_id, camp_id, bearer_id, given_by, given_at) VALUES (?, ?, ?, 'x', '2026-12-10T10:00:00Z'), (?, ?, ?, 'x', '2026-12-10T11:00:00Z')", [a, camp.id, p1.id, b, camp.id, p3.id]);

    const r = await swapRooms("leader:keys:Aba Johnson", camp.id, a, b, scope);
    expect(r).toMatchObject({ from: "A1", to: "B1", swapped: true, moved: 3 });
    expect(await inRoom(b)).toEqual([p1.id, p2.id]);
    expect(await inRoom(a)).toEqual([p3.id]);
    // Both old keys are back with the distributors, in each room's history.
    expect(await bearers(a, b)).toEqual([null, null]);
    expect((await keyHistory(camp.id, a, { kind: "all" }))[0]).toMatchObject({ action: "take", bearer: "Person1 Surname", by: "Commune" });
    expect((await keyHistory(camp.id, b, { kind: "all" }))[0]).toMatchObject({ action: "take", bearer: "Person3 Surname", by: "Commune" });
    // Then each room's key goes to whoever checked in first among the people now in it.
    expect(await keepRoomReps(ACTOR, `staff:${ACTOR}`, [a, b])).toBe(2);
    expect(await bearers(a, b)).toEqual([p3.id, p2.id]);
  });

  it("returns the key when its holder leaves the room, and passes it on to the next one in", async () => {
    const { camp, a, b, people: [p1, p2, p3], scope } = await setup();
    void scope;
    await assignPerson(ACTOR, a, p1.id);
    await assignPerson(ACTOR, a, p2.id);
    await assignPerson(ACTOR, b, p3.id);
    await checkedIn(p1.id, "2026-12-10T09:00:00Z");
    await checkedIn(p2.id, "2026-12-10T10:00:00Z");
    await query("app", "INSERT INTO camp_room_keys (room_id, camp_id, bearer_id, given_by, given_at) VALUES (?, ?, ?, 'x', '2026-12-10T10:00:00Z')", [a, camp.id, p1.id]);

    // Moved to another room: the key stays behind with the distributors, then goes to p2.
    await moveIntoRoom(ACTOR, b, [p1.id]);
    expect(await bearers(a, b)).toEqual([null, null]);
    await keepRoomReps(ACTOR, `staff:${ACTOR}`, [a, b]);
    expect(await bearers(a, b)).toEqual([p2.id, p1.id]);

    // Taken out of a room altogether: the same.
    await unassign(ACTOR, p2.id);
    expect((await bearers(a, b))[0]).toBeNull();
    // Nobody checked in left in A1: no key holder.
    expect(await keepRoomReps(ACTOR, `staff:${ACTOR}`, [a])).toBe(0);
    // Someone who isn't the holder leaving changes nothing.
    await unassign(ACTOR, p3.id);
    expect((await bearers(a, b))[1]).toBe(p1.id);
  });

  it("moves everyone into an empty room, and refuses a room too small", async () => {
    const { camp, a, b, c, people: [p1, p2, p3], scope } = await setup();
    for (const p of [p1, p2, p3]) await assignPerson(ACTOR, a, p.id);
    await expect(swapRooms(ACTOR, camp.id, a, c, scope)).rejects.toThrow("C1 has 2 beds; A1 has 3 people");
    expect(await inRoom(a)).toHaveLength(3);
    expect(await swapRooms(ACTOR, camp.id, a, b, scope)).toMatchObject({ swapped: false, moved: 3 });
    expect(await inRoom(a)).toEqual([]);
    expect(await inRoom(b)).toHaveLength(3);
  });

  it("can't touch a room that isn't theirs", async () => {
    const { camp, a, people: [p1], scope } = await setup();
    const other = await createRoomType(ACTOR, camp.id, { name: "Suite", price_pesewas: 1, capacity: 2 });
    const theirs = await createRoom(ACTOR, camp.id, { label: "S1", room_type_id: other, gender: "female", capacity: 2 });
    await assignPerson(ACTOR, a, p1.id);
    await expect(swapRooms(ACTOR, camp.id, a, theirs, scope)).rejects.toThrow("S1 isn't one of yours");
    await expect(renameRoom(ACTOR, camp.id, theirs, "S2", scope)).rejects.toThrow("S1 isn't one of yours");
  });

  it("renames a room; the name must be free", async () => {
    const { camp, a, people: [p1], scope } = await setup();
    await assignPerson(ACTOR, a, p1.id);
    await expect(renameRoom(ACTOR, camp.id, a, "B1", scope)).rejects.toThrow();
    expect(await renameRoom(ACTOR, camp.id, a, "A1-new", scope)).toMatchObject({ from: "A1", to: "A1-new", told: 1 });
    expect((await query<{ label: string }>("app", "SELECT label FROM camp_rooms WHERE id = ?", [a]))[0].label).toBe("A1-new");
    expect(await inRoom(a)).toEqual([p1.id]);
  });
});
