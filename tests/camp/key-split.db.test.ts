import { describe, expect, it } from "vitest";
import { addKeyDistributor, moveKeyRooms, planSplit } from "@/lib/camp/key-split";
import { assignPerson } from "@/lib/camp/assignments";
import { arrivalCounts, markScan } from "@/lib/camp/checkin";
import { newLeaderCode, turnOffLeaderCode } from "@/lib/camp/leaders";
import { listKeyDistributors, listKeyRooms } from "@/lib/camp/room-keys";
import { createRoom } from "@/lib/camp/rooms";
import type { Scope } from "@/lib/camp/scope";
import { ACTOR, checkInOpens, openCamp, paidUp } from "./helpers";

const room = (n: number, gender: string, owner: string | null = null, keyOut = false) => ({ id: `r${gender}${n}`, label: `${gender === "male" ? "M" : "F"}${n}`, gender, owner, keyOut });
const tally = (plan: Map<string, string>) => [...plan.values()].reduce<Record<string, number>>((t, h) => ({ ...t, [h]: (t[h] ?? 0) + 1 }), {});

describe("sharing out a room type", () => {
  it("gives a joiner an even share, keeping genders together and keys that are out where they are", () => {
    const rooms = [...Array.from({ length: 14 }, (_, i) => room(i, "male")), ...Array.from({ length: 25 }, (_, i) => room(i, "female", null, i === 24))];
    const plan = planSplit(rooms, [{ name: "Paulina", gender: "male" }, { name: "Marilyn", gender: "female" }], "New");
    expect(tally(plan)).toEqual({ Paulina: 13, Marilyn: 13, New: 13 });
    // The newcomer's are women's rooms, bar the one that evens the men's side; the key already out stays put.
    expect(rooms.filter((r) => plan.get(r.id) === "New" && r.gender === "female").length).toBeGreaterThanOrEqual(12);
    expect(plan.get("rfemale24")).toBe("Marilyn");
    // The first distributor of a type has them all; a second takes half.
    expect(tally(planSplit(rooms.slice(0, 5), [], "A"))).toEqual({ A: 5 });
    expect(tally(planSplit(rooms.slice(0, 5), [{ name: "A", gender: null }], "B"))).toEqual({ A: 3, B: 2 });
  });

  it("limits each distributor to their rooms plus people with no room, and rooms can be moved", async () => {
    const { camp, roomTypeId } = await openCamp();
    await checkInOpens(camp.id);
    const ids: string[] = [];
    for (const label of ["K1", "K2", "K3", "K4"]) ids.push(await createRoom(ACTOR, camp.id, { label, room_type_id: roomTypeId, gender: "female", capacity: 4 }));
    const people = [];
    for (let i = 0; i < 4; i++) {
      const p = await paidUp(camp, roomTypeId, { full_name: `Person ${["One", "Two", "Three", "Four"][i]}`, gender: "female" });
      await assignPerson(ACTOR, ids[i], p.id);
      people.push(p);
    }
    await newLeaderCode(ACTOR, "keys", roomTypeId, "Ada One");
    const added = await addKeyDistributor(ACTOR, camp.id, roomTypeId, "Bea Two");
    expect(added).toMatchObject({ rooms: 2, taken: { "Ada One": 2 } });
    expect(added.code).toMatch(/^\w{5}-\w{5}$/);
    await expect(addKeyDistributor(ACTOR, camp.id, roomTypeId, "bea two")).rejects.toThrow("already looks after");

    const scope = (holder: string): Scope => ({ kind: "room_type", value: roomTypeId, gender: null, holder });
    const labels = async (holder: string) => (await listKeyRooms(camp.id, scope(holder))).map((r) => r.label);
    expect(await labels("Ada One")).toEqual(["K1", "K2"]);
    expect(await labels("Bea Two")).toEqual(["K3", "K4"]);

    // Someone in the other's room is sent to them; someone with no room can go to either.
    await expect(markScan("leader:keys:Ada One", camp.id, people[2].id, "checkin", scope("Ada One"))).rejects.toThrow("Direct them to Bea Two");
    expect((await arrivalCounts(camp.id, scope("Ada One"))).expected).toBe(2);
    const loose = await paidUp(camp, roomTypeId, { full_name: "No Room", gender: "female" });
    expect((await arrivalCounts(camp.id, scope("Ada One"))).expected).toBe(3);
    expect((await arrivalCounts(camp.id, scope("Bea Two"))).expected).toBe(3);
    expect((await markScan("leader:keys:Bea Two", camp.id, loose.id, "checkin", scope("Bea Two"))).already).toBe(false);

    // Move a room across, then undo it.
    const moved = await moveKeyRooms(ACTOR, camp.id, [ids[2]], "Ada One");
    expect(await labels("Ada One")).toEqual(["K1", "K2", "K3"]);
    await moveKeyRooms(ACTOR, camp.id, [ids[2]], moved.before[0].owner);
    expect(await labels("Bea Two")).toEqual(["K3", "K4"]);
    await expect(moveKeyRooms(ACTOR, camp.id, [ids[0]], "Nobody Here")).rejects.toThrow("doesn't look after");

    const team = await listKeyDistributors(camp.id, await listKeyRooms(camp.id, { kind: "all" }));
    expect(team.map((d) => [d.name, d.rooms])).toEqual([["Ada One", 2], ["Bea Two", 2]]);

    // A new code for the same person keeps their rooms; turning it off hands them back to the others.
    const again = await newLeaderCode(ACTOR, "keys", roomTypeId, "Bea Two");
    expect(await labels("Bea Two")).toEqual(["K3", "K4"]);
    await turnOffLeaderCode(ACTOR, again.id);
    expect(await labels("Ada One")).toEqual(["K1", "K2", "K3", "K4"]);
  });
});
