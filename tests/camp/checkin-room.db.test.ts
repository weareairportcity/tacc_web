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

const venueRooms = async (campId: string, roomTypeId: string, gender: "male" | "female", labels: string[]) =>
  createRooms(ACTOR, campId, labels.map((label) => ({ room_type_id: roomTypeId, label, gender, capacity: 4 })));

describe("checking in", () => {
  it("fills each room in number order before the next, men from the lowest number, women from the highest", async () => {
    const { camp, roomTypeId } = await openCamp(); // Hostel: 4 beds a room
    await checkInOpens(camp.id);
    await venueRooms(camp.id, roomTypeId, "male", ["N3-100", "N3-92", "N3-93"]);
    await venueRooms(camp.id, roomTypeId, "female", ["D1-448", "D1-449", "D1-450"]);
    const men = [];
    for (let i = 1; i <= 9; i++) men.push(await paidUp(camp, roomTypeId, { full_name: `Man Number${i} Test`, gender: "male" }));
    const woman = await paidUp(camp, roomTypeId, { full_name: "Woman Number Test", gender: "female" });

    const rooms: string[] = [];
    for (const m of men) {
      const r = await markScan(ACTOR, camp.id, m.id, "checkin");
      expect(r.already).toBe(false);
      expect(r.room?.placed).toBe(true);
      rooms.push(r.room!.label!);
      expect(r.person.room_label).toBe(r.room!.label);
    }
    // Numbers compare as numbers (92, 93, 100), and a room fills before the next is touched.
    expect(rooms).toEqual([...Array(4).fill("N3-92"), ...Array(4).fill("N3-93"), "N3-100"]);
    const w = await markScan(ACTOR, camp.id, woman.id, "checkin");
    expect(w.room!.label).toBe("D1-450");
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
    await createGroup(owner);
    await joinByCode(friend, (await getGroupFor(owner.id))!.code);
    const room = (await getMyRoom(owner.id))!.label;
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
  it("are whoever made the room, or the first person put in it", async () => {
    const { camp, roomTypeId } = await openCamp();
    await checkInOpens(camp.id);
    const owner = await paidUp(camp, roomTypeId, { full_name: "Group Owner Test", gender: "male" });
    const friend = await paidUp(camp, roomTypeId, { full_name: "Group Friend Test", gender: "male" });
    await createGroup(owner);
    await joinByCode(friend, (await getGroupFor(owner.id))!.code);
    await venueRooms(camp.id, roomTypeId, "female", ["D1-448"]);
    const first = await paidUp(camp, roomTypeId, { full_name: "First Arrival Test", gender: "female" });
    const second = await paidUp(camp, roomTypeId, { full_name: "Second Arrival Test", gender: "female" });
    await markScan(ACTOR, camp.id, first.id, "checkin");
    await markScan(ACTOR, camp.id, second.id, "checkin");

    const { rows } = await listKeyBearers(camp.id);
    const byName = Object.fromEntries(rows.map((r) => [r.bearer.full_name, r.why]));
    expect(byName).toEqual({ "Group Owner Test": "made", "First Arrival Test": "first" });
    expect(rows).toHaveLength(2);
  });
});
