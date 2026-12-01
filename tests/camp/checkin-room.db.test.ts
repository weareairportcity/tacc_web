import { describe, expect, it } from "vitest";
import { query } from "@/lib/cf";
import { getMyRoom } from "@/lib/camp/assignments";
import { markScan } from "@/lib/camp/checkin";
import { createGroup, getGroupFor, joinByCode } from "@/lib/camp/groups";
import { listKeyBearers } from "@/lib/camp/key-bearers";
import { register } from "@/lib/camp/registrations";
import { createRooms } from "@/lib/camp/rooms";
import { ACTOR, attendee, openCamp, paidUp, checkInOpens } from "./helpers";

// Checking in gives a bed from the venue rooms, in room-number order.

const venueRooms = async (campId: string, roomTypeId: string, gender: "male" | "female", labels: string[], floor: number | null = null) =>
  createRooms(ACTOR, campId, labels.map((label) => ({ room_type_id: roomTypeId, label, gender, capacity: 4, floor })));

describe("checking in", () => {
  it("fills rooms floor by floor in number order: men from the ground floor up, women from the 2nd floor up and onto the ground floor last", async () => {
    const { camp, roomTypeId } = await openCamp(); // Hostel: 4 beds a room
    await checkInOpens(camp.id);
    await venueRooms(camp.id, roomTypeId, "male", ["D1-448", "D1-449"], 1);
    await venueRooms(camp.id, roomTypeId, "male", ["N4-123"], 4);
    await venueRooms(camp.id, roomTypeId, "female", ["D2-473", "D2-472"], 2);
    await venueRooms(camp.id, roomTypeId, "female", ["D1-470", "D1-471"], 1);
    const men: Awaited<ReturnType<typeof paidUp>>[] = [];
    for (let i = 1; i <= 9; i++) men.push(await paidUp(camp, roomTypeId, { full_name: `Man Number${i} Test`, gender: "male" }));
    const women: typeof men = [];
    for (let i = 1; i <= 9; i++) women.push(await paidUp(camp, roomTypeId, { full_name: `Woman Number${i} Test`, gender: "female" }));

    const place = async (people: typeof men) => {
      const rooms: string[] = [];
      for (const p of people) {
        const r = await markScan(ACTOR, camp.id, p.id, "checkin");
        expect(r.already).toBe(false);
        expect(r.room?.placed).toBe(true);
        rooms.push(r.room!.label!);
        expect(r.person.room_label).toBe(r.room!.label);
      }
      return rooms;
    };
    // A room fills before the next is touched; men go ground floor first, then the 4th.
    expect(await place(men)).toEqual([...Array(4).fill("D1-448"), ...Array(4).fill("D1-449"), "N4-123"]);
    // Women fill the 2nd floor in number order, then the ground floor from its highest number.
    expect(await place(women)).toEqual([...Array(4).fill("D2-472"), ...Array(4).fill("D2-473"), "D1-471"]);
  });

  it("opens no room of its own: when every room of their kind is full they are checked in with a warning", async () => {
    const { camp, roomTypeId } = await openCamp();
    await checkInOpens(camp.id);
    await venueRooms(camp.id, roomTypeId, "male", ["E2-551"]);
    const people = [];
    for (let i = 1; i <= 5; i++) people.push(await paidUp(camp, roomTypeId, { full_name: `Man Number${i} Test`, gender: "male" }));
    for (const p of people.slice(0, 4)) await markScan(ACTOR, camp.id, p.id, "checkin");
    const full = await markScan(ACTOR, camp.id, people[4].id, "checkin");
    expect(full.room).toMatchObject({ label: null, placed: false });
    expect(full.room?.warning).toMatch(/full/i);
    const [{ n }] = await query<{ n: number }>("app", "SELECT COUNT(*) AS n FROM camp_rooms WHERE camp_id = ?", [camp.id]);
    expect(n).toBe(1);
  });

  it("keeps the room someone already has (made, or joined by a friend's link) and doesn't tell them again", async () => {
    const { camp, roomTypeId } = await openCamp();
    await checkInOpens(camp.id);
    const owner = await paidUp(camp, roomTypeId, { full_name: "Group Owner Test", gender: "male" });
    const friend = await paidUp(camp, roomTypeId, { full_name: "Group Friend Test", gender: "male" });
    await venueRooms(camp.id, roomTypeId, "male", ["D1-448"], 1);
    await createGroup(owner);
    await joinByCode(friend, (await getGroupFor(owner.id))!.code);
    const room = (await getMyRoom(owner.id))!.label;
    expect(room).toBe("D1-448");
    for (const p of [owner, friend]) {
      const r = await markScan(ACTOR, camp.id, p.id, "checkin");
      expect(r.room).toMatchObject({ label: room, placed: false });
    }
  });

  it("refuses someone who hasn't paid in full", async () => {
    const { camp, roomTypeId } = await openCamp();
    await checkInOpens(camp.id);
    const { id } = await register(camp, attendee(roomTypeId, { full_name: "Kojo Owing" }));
    await expect(markScan(ACTOR, camp.id, id, "checkin")).rejects.toThrow("is still outstanding");
    expect(await getMyRoom(id)).toBeNull();
  });
});

describe("key bearers", () => {
  it("are the first person put in each room (or whoever made it)", async () => {
    const { camp, roomTypeId } = await openCamp();
    await checkInOpens(camp.id);
    const owner = await paidUp(camp, roomTypeId, { full_name: "Group Owner Test", gender: "male" });
    const friend = await paidUp(camp, roomTypeId, { full_name: "Group Friend Test", gender: "male" });
    await venueRooms(camp.id, roomTypeId, "male", ["D1-449"], 1);
    await createGroup(owner);
    await joinByCode(friend, (await getGroupFor(owner.id))!.code);
    await venueRooms(camp.id, roomTypeId, "female", ["D1-448"]);
    const first = await paidUp(camp, roomTypeId, { full_name: "First Arrival Test", gender: "female" });
    const second = await paidUp(camp, roomTypeId, { full_name: "Second Arrival Test", gender: "female" });
    await markScan(ACTOR, camp.id, first.id, "checkin");
    await markScan(ACTOR, camp.id, second.id, "checkin");

    const { rows } = await listKeyBearers(camp.id);
    const byName = Object.fromEntries(rows.map((r) => [r.bearer.full_name, r.why]));
    // Groups no longer make their own rooms, so the owner is simply the first person put in theirs.
    expect(byName).toEqual({ "Group Owner Test": "first", "First Arrival Test": "first" });
    expect(rows).toHaveLength(2);
  });
});
