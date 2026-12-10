import { describe, expect, it } from "vitest";
import { query } from "@/lib/cf";
import { assignPerson } from "@/lib/camp/assignments";
import { fillingRoom, roomOnCheckIn } from "@/lib/camp/checkin-room";
import { createRoom } from "@/lib/camp/rooms";
import { ACTOR, openCamp, paidUp } from "./helpers";

describe("check-in filling", () => {
  it("uses the free beds in rooms with people before starting an empty one, and moves nobody", async () => {
    const { camp, roomTypeId } = await openCamp();
    const ids: Record<string, string> = {};
    for (const label of ["A1", "A2", "A3"]) ids[label] = await createRoom(ACTOR, camp.id, { label, room_type_id: roomTypeId, gender: "female", capacity: 3 });
    const woman = (n: number) => paidUp(camp, roomTypeId, { full_name: `Woman Number${n}`, gender: "female" });
    const people = [];
    for (let n = 1; n <= 7; n++) people.push(await woman(n));
    // A2 holds one person, A3 two: A1 is empty although it comes first by number.
    await assignPerson(ACTOR, ids.A2, people[0].id);
    for (const p of people.slice(1, 3)) await assignPerson(ACTOR, ids.A3, p.id);

    const given = [];
    for (const p of people.slice(3)) given.push((await roomOnCheckIn(ACTOR, p.id)).label);
    expect(given).toEqual(["A3", "A2", "A2", "A1"]);
    expect((await roomOnCheckIn(ACTOR, people[0].id)).label).toBe("A2");
    expect(await fillingRoom(camp.id, roomTypeId, "female")).toMatchObject({ label: "A1" });
    expect((await query<{ n: number }>("app", "SELECT COUNT(*) AS n FROM camp_room_assignments WHERE room_id = ?", [ids.A1]))[0].n).toBe(1);
  });
});
