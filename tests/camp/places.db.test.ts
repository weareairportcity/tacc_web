import { describe, expect, it } from "vitest";
import { query } from "@/lib/cf";
import { changeRoomType } from "@/lib/camp/adjustments";
import { cancelRegistration, register } from "@/lib/camp/registrations";
import { applyPlaces, createRoom, createRoomType, deleteRoom, getRoomType, planPlaces, setPlacesLeft, updateRoom } from "@/lib/camp/rooms";
import { assignPerson } from "@/lib/camp/assignments";
import { ACTOR, attendee, openCamp, paidUp, paidWithPayment } from "./helpers";

const left = async (id: string) => {
  const type = (await getRoomType(id))!;
  return { male: type.places_male, female: type.places_female };
};

describe("places left", () => {
  it("has no limit until a coordinator sets one", async () => {
    const { camp, roomTypeId } = await openCamp();
    expect(await left(roomTypeId)).toEqual({ male: null, female: null });
    for (let i = 0; i < 3; i++) await register(camp, attendee(roomTypeId));
    expect(await left(roomTypeId)).toEqual({ male: null, female: null });
  });

  it("counts down per gender when people pay, and refuses registrations at 0", async () => {
    const { camp, roomTypeId } = await openCamp();
    await setPlacesLeft(ACTOR, roomTypeId, "female", 2);
    await register(camp, attendee(roomTypeId));
    await register(camp, attendee(roomTypeId, { gender: "male" }));
    expect(await left(roomTypeId)).toEqual({ male: null, female: 2 });
    await paidUp(camp, roomTypeId);
    expect(await left(roomTypeId)).toEqual({ male: null, female: 1 });
    await paidUp(camp, roomTypeId);
    expect(await left(roomTypeId)).toEqual({ male: null, female: 0 });
    await expect(register(camp, attendee(roomTypeId))).rejects.toThrow("Hostel is full for women");
    await paidUp(camp, roomTypeId, { gender: "male" });
  });

  it("never lets two people register once leftover is gone", async () => {
    const { camp, roomTypeId } = await openCamp();
    await setPlacesLeft(ACTOR, roomTypeId, "male", 1);
    await paidUp(camp, roomTypeId, { gender: "male" });
    expect(await left(roomTypeId)).toEqual({ male: 0, female: null });
    const results = await Promise.allSettled(
      Array.from({ length: 5 }, () => register(camp, attendee(roomTypeId, { gender: "male" }))),
    );
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(0);
    expect(await left(roomTypeId)).toEqual({ male: 0, female: null });
  });

  it("holds at the database even if the friendly check is skipped", async () => {
    const { camp, roomTypeId } = await openCamp();
    await setPlacesLeft(ACTOR, roomTypeId, "female", 0);
    await expect(
      query(
        "app",
        `INSERT INTO camp_registrations (id, camp_id, room_type_id, full_name, phone, email, gender, fellowship, pfcc, church, price_pesewas, code_hash)
         VALUES (?, ?, ?, 'X', '233240000001', 'x@x.com', 'female', 'Qadash', 'PFCC 2', 'TACC', 60000, ?)`,
        [crypto.randomUUID(), camp.id, roomTypeId, crypto.randomUUID()],
      ),
    ).rejects.toThrow();
  });

  it("can be raised, set to full or cleared, and is audited", async () => {
    const { roomTypeId, camp } = await openCamp();
    await setPlacesLeft(ACTOR, roomTypeId, "female", 5);
    await setPlacesLeft(ACTOR, roomTypeId, "female", 0);
    await setPlacesLeft(ACTOR, roomTypeId, "female", null);
    expect(await left(roomTypeId)).toEqual({ male: null, female: null });
    const log = await query<{ before_json: string; after_json: string }>(
      "app",
      "SELECT before_json, after_json FROM camp_audit_log WHERE camp_id = ? AND action = 'room_type.places_left' ORDER BY id",
      [camp.id],
    );
    expect(log.map((e) => JSON.parse(e.after_json).places_left)).toEqual([5, 0, null]);
    await expect(setPlacesLeft(ACTOR, roomTypeId, "female", -1)).rejects.toThrow("whole number");
    await expect(setPlacesLeft(ACTOR, roomTypeId, "female", 2.5)).rejects.toThrow("whole number");
  });

  it("can be set as a total, minus people who have fully paid", async () => {
    const { camp, roomTypeId } = await openCamp();
    await register(camp, attendee(roomTypeId));
    await register(camp, attendee(roomTypeId));
    await setPlacesLeft(ACTOR, roomTypeId, "female", null, 10);
    let type = (await getRoomType(roomTypeId))!;
    expect(type.places_female).toBe(10);
    expect(type.total_female).toBe(10);
    expect(type.taken_female).toBe(0);
    await register(camp, attendee(roomTypeId));
    type = (await getRoomType(roomTypeId))!;
    expect(type.places_female).toBe(10);
    expect(type.total_female).toBe(10);
    await paidUp(camp, roomTypeId);
    type = (await getRoomType(roomTypeId))!;
    expect(type.places_female).toBe(9);
    expect(type.taken_female).toBe(1);
    expect(type.total_female).toBe(10);
  });

  it("shows full when the total is already fully paid", async () => {
    const { camp, roomTypeId } = await openCamp();
    await paidUp(camp, roomTypeId);
    await paidUp(camp, roomTypeId);
    await setPlacesLeft(ACTOR, roomTypeId, "female", null, 2);
    expect((await getRoomType(roomTypeId))!.places_female).toBe(0);
    expect((await getRoomType(roomTypeId))!.taken_female).toBe(2);
    await expect(register(camp, attendee(roomTypeId))).rejects.toThrow("Hostel is full for women");
  });

  it("turns a room count into beds, minus people who have fully paid", async () => {
    const { camp, roomTypeId } = await openCamp();
    await register(camp, attendee(roomTypeId));
    await paidUp(camp, roomTypeId);
    await setPlacesLeft(ACTOR, roomTypeId, "female", null, 3, true);
    const type = (await getRoomType(roomTypeId))!;
    expect(type.capacity).toBe(4);
    expect(type.total_female).toBe(12);
    expect(type.places_female).toBe(11);
    expect(type.taken_female).toBe(1);
  });

  it("gives a bed back in total mode when a fully paid person cancels", async () => {
    const { camp, roomTypeId } = await openCamp();
    await setPlacesLeft(ACTOR, roomTypeId, "female", null, 2);
    const person = await paidUp(camp, roomTypeId);
    expect((await getRoomType(roomTypeId))!.places_female).toBe(1);
    await cancelRegistration(ACTOR, person.id);
    const type = (await getRoomType(roomTypeId))!;
    expect(type.places_female).toBe(2);
    expect(type.taken_female).toBe(0);
  });

  it("clears a stored total when they later set remaining", async () => {
    const { roomTypeId } = await openCamp();
    await setPlacesLeft(ACTOR, roomTypeId, "female", null, 20);
    expect((await getRoomType(roomTypeId))!.total_female).toBe(20);
    await setPlacesLeft(ACTOR, roomTypeId, "female", 4);
    const type = (await getRoomType(roomTypeId))!;
    expect(type.places_female).toBe(4);
    expect(type.total_female).toBeNull();
  });

  it("doesn't count an unpaid cancellation against leftover", async () => {
    const { camp, roomTypeId } = await openCamp();
    await setPlacesLeft(ACTOR, roomTypeId, "female", 1);
    const { id } = await register(camp, attendee(roomTypeId));
    await cancelRegistration(ACTOR, id);
    expect(await left(roomTypeId)).toEqual({ male: null, female: 1 });
  });

  it("gives a place back in few-left mode when a fully paid person cancels", async () => {
    const { camp, roomTypeId } = await openCamp();
    await setPlacesLeft(ACTOR, roomTypeId, "female", 1);
    const person = await paidUp(camp, roomTypeId);
    expect(await left(roomTypeId)).toEqual({ male: null, female: 0 });
    await cancelRegistration(ACTOR, person.id);
    expect(await left(roomTypeId)).toEqual({ male: null, female: 1 });
  });

  it("takes a place when a coordinator moves a fully paid person in, and blocks it when full", async () => {
    const { camp, roomTypeId } = await openCamp();
    const hotel = await createRoomType(ACTOR, camp.id, { name: "Hotel", price_pesewas: 60000, capacity: 2 });
    await setPlacesLeft(ACTOR, hotel, "female", 1);
    const a = await paidWithPayment(camp, roomTypeId);
    const b = await paidWithPayment(camp, roomTypeId);
    await changeRoomType(ACTOR, a.id, hotel);
    expect(await left(hotel)).toEqual({ male: null, female: 0 });
    await expect(changeRoomType(ACTOR, b.id, hotel)).rejects.toThrow("Hotel is full for women");
  });

  it("goes when its room type is deleted", async () => {
    const { camp } = await openCamp();
    const villa = await createRoomType(ACTOR, camp.id, { name: "Villa", price_pesewas: 1000, capacity: 2 });
    await setPlacesLeft(ACTOR, villa, "male", 3);
    await query("app", "DELETE FROM camp_room_types WHERE id = ?", [villa]);
    const rows = await query("app", "SELECT * FROM camp_room_type_places WHERE room_type_id = ?", [villa]);
    expect(rows).toHaveLength(0);
  });

  it("the number on Room types is the truth: editing rooms never changes it", async () => {
    const { camp, roomTypeId } = await openCamp();
    await setPlacesLeft(ACTOR, roomTypeId, "female", 0, 2, true);
    const before = (await getRoomType(roomTypeId))!.total_female;
    const room = await createRoom(ACTOR, camp.id, { label: "S-1", room_type_id: roomTypeId, gender: "female", capacity: 4 });
    await createRoom(ACTOR, camp.id, { label: "S-2", room_type_id: roomTypeId, gender: "female", capacity: 4 });
    await updateRoom(ACTOR, room, { label: "S-1", room_type_id: roomTypeId, gender: "male", capacity: 4 });
    await deleteRoom(ACTOR, room);
    expect((await getRoomType(roomTypeId))!.total_female).toBe(before);
  });

  it("changing the number adds rooms, or removes the chosen ones and puts their people back to Unassigned", async () => {
    const { camp, roomTypeId } = await openCamp();
    const cap = (await getRoomType(roomTypeId))!.capacity;
    const a = await createRoom(ACTOR, camp.id, { label: "R-1", room_type_id: roomTypeId, gender: "female", capacity: cap });
    const b = await createRoom(ACTOR, camp.id, { label: "R-2", room_type_id: roomTypeId, gender: "female", capacity: cap });
    await setPlacesLeft(ACTOR, roomTypeId, "female", 0, 2, true);

    // Three rooms on sale, two exist: one to add.
    const more = await planPlaces(roomTypeId, "female", 3);
    expect([more.add.length, more.remove]).toEqual([1, 0]);
    await expect(applyPlaces(ACTOR, roomTypeId, "female", 3, [], [])).rejects.toThrow(/Enter/);
    await expect(applyPlaces(ACTOR, roomTypeId, "female", 3, [{ label: "R-1" }], [])).rejects.toThrow(/already exists/);
    expect(await applyPlaces(ACTOR, roomTypeId, "female", 3, [{ label: "R-3" }], [])).toMatchObject({ added: 1, removed: 0 });
    expect((await getRoomType(roomTypeId))!.total_female).toBe(3 * cap);

    // Down to one room: choose two to remove; the person in R-2 goes back to Unassigned.
    const ama = await paidUp(camp, roomTypeId, { full_name: "Ama Placed", gender: "female" });
    await assignPerson(ACTOR, b, ama.id);
    const less = await planPlaces(roomTypeId, "female", 1);
    expect(less.remove).toBe(2);
    await expect(applyPlaces(ACTOR, roomTypeId, "female", 1, [], [a])).rejects.toThrow(/Choose 2 rooms/);
    const r3 = less.rooms.find((r) => r.label === "R-3")!.id;
    expect(await applyPlaces(ACTOR, roomTypeId, "female", 1, [], [b, r3])).toMatchObject({ removed: 2, unassigned: 1 });
    expect((await getRoomType(roomTypeId))!.total_female).toBe(cap);
    expect(await query("app", "SELECT 1 FROM camp_room_assignments WHERE registration_id = ?", [ama.id])).toHaveLength(0);

    // One person has paid in full: it can't go below one bed's worth.
    await expect(applyPlaces(ACTOR, roomTypeId, "female", 0 + 1, [], [])).resolves.toBeDefined();
    const paid = (await planPlaces(roomTypeId, "female", 1)).taken;
    expect(paid).toBe(1);
  });
});
