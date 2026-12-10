import { describe, expect, it } from "vitest";
import { query } from "@/lib/cf";
import { assignPerson } from "@/lib/camp/assignments";
import { createGroup, getGroupFor, getOthersInRoom, joinByCode } from "@/lib/camp/groups";
import { createRoom } from "@/lib/camp/rooms";
import { ACTOR, openCamp, paidUp } from "./helpers";

const roomOfPerson = async (id: string) =>
  (await query<{ label: string }>("app", "SELECT x.label FROM camp_room_assignments a JOIN camp_rooms x ON x.id = a.room_id WHERE a.registration_id = ?", [id]))[0]?.label;

describe("a group whose room a coordinator has filled", () => {
  it("shows who was added, offers no places, and refuses a joiner without taking their bed", async () => {
    const { camp, roomTypeId } = await openCamp();
    await createRoom(ACTOR, camp.id, { label: "A1", room_type_id: roomTypeId, gender: "female", capacity: 4 });
    await createRoom(ACTOR, camp.id, { label: "A2", room_type_id: roomTypeId, gender: "female", capacity: 4 });
    const woman = (name: string) => paidUp(camp, roomTypeId, { full_name: name, gender: "female" });
    const [owner, late, ...added] = [await woman("Owner One"), await woman("Late Joiner"), await woman("Added One"), await woman("Added Two"), await woman("Added Three")];

    await createGroup(owner);
    await createGroup(late);
    const a1 = (await query<{ id: string }>("app", "SELECT room_id AS id FROM camp_room_assignments WHERE registration_id = ?", [owner.id]))[0].id;
    for (const p of added) await assignPerson(ACTOR, a1, p.id);

    const group = (await getGroupFor(owner.id))!;
    expect(group.free).toBe(0);
    expect((await getOthersInRoom(owner.id, group.id)).map((o) => [o.full_name, !!o.added])).toEqual([["Added One", true], ["Added Two", true], ["Added Three", true]]);

    const before = await roomOfPerson(late.id);
    await expect(joinByCode(late, group.code, { leaveCurrent: true })).rejects.toThrow(/no free beds/);
    expect(await roomOfPerson(late.id)).toBe(before);
  });
});
