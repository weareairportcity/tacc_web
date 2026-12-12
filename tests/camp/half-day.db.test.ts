import { describe, expect, it } from "vitest";
import { query } from "@/lib/cf";
import { changeRoomType } from "@/lib/camp/adjustments";
import { markScan } from "@/lib/camp/checkin";
import { createGroup, getGroupFor, joinByCode } from "@/lib/camp/groups";
import { getMyRoom, assignPerson } from "@/lib/camp/assignments";
import { updateArrival } from "@/lib/camp/profile";
import { getRegistration, register } from "@/lib/camp/registrations";
import { createRooms, createRoomType, setRoomReserved } from "@/lib/camp/rooms";
import { ACTOR, attendee, openCamp, paidUp } from "./helpers";

// Arriving on the half-price day, and reserved rooms (migration 0047).

const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

/** Starts tomorrow (check-in is open); the half-price day is two days after that. */
async function halfCamp() {
  const { camp, roomTypeId } = await openCamp({ starts_on: day(1), ends_on: day(4), registration_closes_on: day(0), payment_due_on: day(1), roommate_deadline_on: day(1) });
  const early = day(1);
  const late = day(3);
  await query("app", "UPDATE camps SET half_price_day = ? WHERE id = ?", [late, camp.id]);
  return { camp: { ...camp, half_price_day: late }, roomTypeId, early, late };
}

/** What a payment does to the cached columns. */
const pay = (id: string, pesewas: number) =>
  query("app", `UPDATE camp_registrations SET paid_pesewas = ?1,
      status = CASE WHEN ?1 >= price_pesewas THEN 'fully_paid' WHEN ?1 > 0 THEN 'partially_paid' ELSE 'registered' END WHERE id = ?2`, [pesewas, id]);
const state = async (id: string) => {
  const r = (await getRegistration(id))!;
  return [r.price_pesewas, r.paid_pesewas, r.status];
};
const arrive = (id: string, date: string) => updateArrival(ACTOR, id, { arrival_day: date, arrival_time: "morning", transport: "self" });

describe("the half-price day", () => {
  it("halves the price for that day only, and the difference comes back with an earlier day", async () => {
    const { camp, roomTypeId, early, late } = await halfCamp();
    const { id } = await register(camp, attendee(roomTypeId, { arrival_day: late }));
    expect(await state(id)).toEqual([30000, 0, "registered"]);
    await pay(id, 20000);
    expect(await state(id)).toEqual([30000, 20000, "partially_paid"]);
    await pay(id, 30000);
    expect(await state(id)).toEqual([30000, 30000, "fully_paid"]);
    await arrive(id, early);
    expect(await state(id)).toEqual([60000, 30000, "partially_paid"]);
    await arrive(id, late);
    expect(await state(id)).toEqual([30000, 30000, "fully_paid"]);
  });

  it("keeps what was paid above half: fully paid, nothing owed back", async () => {
    const { camp, roomTypeId, early, late } = await halfCamp();
    const { id } = await register(camp, attendee(roomTypeId, { arrival_day: early }));
    await pay(id, 45000);
    await arrive(id, late);
    expect(await state(id)).toEqual([45000, 45000, "fully_paid"]);
    await arrive(id, early);
    expect(await state(id)).toEqual([60000, 45000, "partially_paid"]);
  });

  it("leaves someone who paid in full as they were", async () => {
    const { camp, roomTypeId, early, late } = await halfCamp();
    const { id } = await register(camp, attendee(roomTypeId, { arrival_day: early }));
    await pay(id, 60000);
    await arrive(id, late);
    expect(await state(id)).toEqual([60000, 60000, "fully_paid"]);
  });

  it("applies when the camp's half day is switched on, and halves the new room type", async () => {
    const { camp, roomTypeId } = await openCamp();
    const { id } = await register(camp, attendee(roomTypeId));
    await pay(id, 40000);
    await query("app", "UPDATE camps SET half_price_day = ? WHERE id = ?", [camp.starts_on, camp.id]);
    expect(await state(id)).toEqual([40000, 40000, "fully_paid"]);
    const bigger = await createRoomType(ACTOR, camp.id, { name: "AC", price_pesewas: 150000, capacity: 2 });
    await changeRoomType(ACTOR, id, bigger);
    expect((await getRegistration(id))!.full_price_pesewas).toBe(150000);
    expect((await getRegistration(id))!.price_pesewas).toBe(75000); // these test payments have no records, so paid restarts at 0
  });

  it("checks in an early arrival with the full price back on, and no room until it's paid", async () => {
    const { camp, roomTypeId, early, late } = await halfCamp();
    const { id } = await register(camp, attendee(roomTypeId, { arrival_day: late }));
    await pay(id, 30000);
    const r1 = await markScan(ACTOR, camp.id, id, "checkin");
    expect(r1.already).toBe(false);
    expect(r1.person.room_label).toBeNull();
    expect(r1.room?.warning).toMatch(/took the half price for .* but came early, so the full price applies/);
    const r = (await getRegistration(id))!;
    expect(r.arrival_day).toBe(early); // today is before camp starts, so the first day
    expect(await state(id)).toEqual([60000, 30000, "partially_paid"]);
    await pay(id, 60000);
    expect((await markScan(ACTOR, camp.id, id, "checkin")).already).toBe(true);
    await expect(arrive(id, late)).rejects.toThrow("already checked in");
  });
});

describe("a reserved room", () => {
  it("is skipped by check-in and roommate links, and still takes a coordinator's placement", async () => {
    const { camp, roomTypeId } = await openCamp({ starts_on: day(1), ends_on: day(4), registration_closes_on: day(0), payment_due_on: day(1), roommate_deadline_on: day(1) });
    await createRooms(ACTOR, camp.id, ["D1-448", "D1-449", "D1-450"].map((label) => ({ room_type_id: roomTypeId, label, gender: "male" as const, capacity: 4, floor: 1 })));
    const rooms = await query<{ id: string; label: string }>("app", "SELECT id, label FROM camp_rooms WHERE camp_id = ? ORDER BY label", [camp.id]);
    await setRoomReserved(ACTOR, rooms[0].id, true);
    const people = [];
    for (let i = 1; i <= 4; i++) people.push(await paidUp(camp, roomTypeId, { full_name: `Man Number${i} Test`, gender: "male", arrival_day: day(1) }));
    expect((await markScan(ACTOR, camp.id, people[0].id, "checkin")).room?.label).toBe("D1-449");
    await createGroup(people[1]);
    expect((await getMyRoom(people[1].id))?.label).toBe("D1-450"); // the first empty room that is not reserved
    await assignPerson(ACTOR, rooms[0].id, people[2].id);
    expect((await getMyRoom(people[2].id))?.label).toBe("D1-448");
    await createGroup(people[2]);
    await joinByCode(people[3], (await getGroupFor(people[2].id))!.code);
    expect(await getMyRoom(people[3].id)).toBeNull();
    await setRoomReserved(ACTOR, rooms[0].id, false);
  });
});
