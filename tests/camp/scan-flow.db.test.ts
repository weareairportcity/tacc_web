import { describe, expect, it } from "vitest";
import { markScan, personCard, syncScans, undoScan } from "@/lib/camp/checkin";
import { register } from "@/lib/camp/registrations";
import { createRoomBlock, createRoomType, createRooms } from "@/lib/camp/rooms";
import { makeToken, readToken } from "@/lib/camp/tokens";
import { ACTOR, attendee, checkInOpens, openCamp, paidUp } from "./helpers";

// The scanner's whole path: the QR on a pass is a signed token; reading it names the person,
// and checking in puts them in the right room for their room type and sex, floor by floor.

/** What the scan screen does with a QR: read the signed token, then check in. */
const scan = (campId: string, id: string) => {
  const target = readToken("checkin", makeToken("checkin", id));
  if (!target) throw new Error("not a Commune pass");
  return markScan(ACTOR, campId, target, "checkin");
};

describe("scanning a pass at check-in", () => {
  it("reads the QR, finds the person, sex and room type, and puts them in the right room", async () => {
    const { camp, roomTypeId: hostel } = await openCamp(); // Hostel: 4 beds a room
    const two = await createRoomType(ACTOR, camp.id, { name: "Two in a room", price_pesewas: 120000, capacity: 2 });
    const hostelBlock = await createRoomBlock(ACTOR, hostel, "John Bart Plange Block");
    const twoBlock = await createRoomBlock(ACTOR, two, "James Kwaku Gyimah Block");
    const rooms = (type: string, block: string, gender: "male" | "female", floor: number, labels: string[], capacity: number) =>
      createRooms(ACTOR, camp.id, labels.map((label) => ({ room_type_id: type, label, gender, capacity, block_id: block, floor })));
    await rooms(hostel, hostelBlock, "male", 1, ["D1-448", "D1-449"], 4);
    await rooms(hostel, hostelBlock, "female", 2, ["D2-472"], 4);
    await rooms(hostel, hostelBlock, "female", 1, ["D1-470"], 4); // spare ground-floor room for women
    await rooms(two, twoBlock, "male", 2, ["E2-566"], 2);
    await rooms(two, twoBlock, "female", 2, ["E2-551"], 2);

    const women = [];
    for (let i = 1; i <= 9; i++) women.push(await paidUp(camp, hostel, { full_name: `Woman Number${i} Test`, gender: "female" }));
    const men = [];
    for (let i = 1; i <= 5; i++) men.push(await paidUp(camp, hostel, { full_name: `Man Number${i} Test`, gender: "male" }));
    const twoWoman = await paidUp(camp, two, { full_name: "Two Woman Test", gender: "female" });
    const twoMan = await paidUp(camp, two, { full_name: "Two Man Test", gender: "male" });
    const unpaid = (await register(camp, attendee(hostel, { full_name: "Not Paid Yet" }))).id;

    // 1. Not before the night before camp (this camp is 60 days away).
    await expect(scan(camp.id, men[0].id)).rejects.toThrow("Check-in opens the night before camp");
    await checkInOpens(camp.id);

    // 2. A pass that was tampered with is not a pass.
    const forged = makeToken("checkin", men[0].id).replace(/.$/, (c) => (c === "A" ? "B" : "A"));
    expect(readToken("checkin", forged)).toBeNull();
    expect(readToken("pay", makeToken("checkin", men[0].id))).toBeNull();

    // 3. Men: ground floor first, a room fills before the next is used.
    const menRooms = [];
    for (const m of men) menRooms.push((await scan(camp.id, m.id)).room?.label);
    expect(menRooms).toEqual(["D1-448", "D1-448", "D1-448", "D1-448", "D1-449"]);

    // 4. Women: the 2nd floor first, the ground floor only once their own floor is full.
    const womenRooms = [];
    for (const w of women.slice(0, 5)) womenRooms.push((await scan(camp.id, w.id)).room?.label);
    expect(womenRooms).toEqual(["D2-472", "D2-472", "D2-472", "D2-472", "D1-470"]);

    // 5. Another room type goes to its own rooms, by sex.
    expect((await scan(camp.id, twoWoman.id)).room?.label).toBe("E2-551");
    expect((await scan(camp.id, twoMan.id)).room?.label).toBe("E2-566");

    // 6. The desk sees the room and its block on the person's card.
    const card = await personCard(camp.id, women[0].id);
    expect(card).toMatchObject({ room_label: "D2-472", room_block: "John Bart Plange Block" });
    expect((await personCard(camp.id, twoMan.id)).room_block).toBe("James Kwaku Gyimah Block");

    // 7. Scanning again changes nothing.
    const again = await scan(camp.id, women[0].id);
    expect(again).toMatchObject({ already: true, room: null });

    // 8. Someone who hasn't paid in full is checked in, but gets no bed.
    const owes = await scan(camp.id, unpaid);
    expect(owes.person.checked_in_at).not.toBeNull();
    expect(owes.person.room_label).toBeNull();

    // 9. When every room of their kind is full they are checked in, with a warning, and no room is made up.
    for (const w of women.slice(5, 8)) expect((await scan(camp.id, w.id)).room?.label).toBe("D1-470");
    const last = await scan(camp.id, women[8].id);
    expect(last.room).toMatchObject({ label: null, placed: false });
    expect(last.room?.warning).toMatch(/full/i);
    expect((await personCard(camp.id, women[8].id)).room_label).toBeNull();

    // 10. Undo, then scan again: they go back into the first room with a bed.
    await undoScan(ACTOR, camp.id, women[1].id, "checkin");
    expect((await scan(camp.id, women[1].id)).person.room_label).toBe("D2-472");
  });

  it("scans kept on a phone with no signal are placed the same way when they come in", async () => {
    const { camp, roomTypeId } = await openCamp();
    await checkInOpens(camp.id);
    await createRooms(ACTOR, camp.id, [
      { room_type_id: roomTypeId, label: "D1-448", gender: "male", capacity: 4, floor: 1 },
      { room_type_id: roomTypeId, label: "D2-472", gender: "female", capacity: 4, floor: 2 },
    ]);
    const man = await paidUp(camp, roomTypeId, { full_name: "Offline Man Test", gender: "male" });
    const woman = await paidUp(camp, roomTypeId, { full_name: "Offline Woman Test", gender: "female" });
    const at = new Date(Date.now() - 60_000).toISOString();
    const results = await syncScans(ACTOR, camp.id, [
      { key: "a", id: man.id, mode: "checkin", at },
      { key: "b", id: woman.id, mode: "checkin", at },
    ] as never);
    expect(results.every((r) => r.ok)).toBe(true);
    expect((await personCard(camp.id, man.id)).room_label).toBe("D1-448");
    expect((await personCard(camp.id, woman.id)).room_label).toBe("D2-472");
  });
});
