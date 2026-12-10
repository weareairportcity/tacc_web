import { describe, expect, it } from "vitest";
import { query } from "@/lib/cf";
import { assignPerson } from "@/lib/camp/assignments";
import { moveRooms, planMove } from "@/lib/camp/room-move";
import { createRoom, getRoomType, setPlacesLeft } from "@/lib/camp/rooms";
import { ACTOR, openCamp, paidUp } from "./helpers";

const roomOfPerson = async (id: string) =>
  (await query<{ label: string }>("app", "SELECT x.label FROM camp_room_assignments a JOIN camp_rooms x ON x.id = a.room_id WHERE a.registration_id = ?", [id]))[0]?.label;

describe("moving rooms between genders", () => {
  it("keeps the room, moves its people to a free bed, shifts the places and refuses to strand anyone who paid", async () => {
    const { camp, roomTypeId } = await openCamp();
    const cap = (await getRoomType(roomTypeId))!.capacity;
    const w1 = await createRoom(ACTOR, camp.id, { label: "W1", room_type_id: roomTypeId, gender: "female", capacity: cap, floor: 2 });
    await createRoom(ACTOR, camp.id, { label: "W2", room_type_id: roomTypeId, gender: "female", capacity: cap, floor: 2 });
    await createRoom(ACTOR, camp.id, { label: "M1", room_type_id: roomTypeId, gender: "male", capacity: cap, floor: 1 });
    await setPlacesLeft(ACTOR, roomTypeId, "female", 0, 2, true);
    await setPlacesLeft(ACTOR, roomTypeId, "male", 0, 1, true);
    const ama = await paidUp(camp, roomTypeId, { full_name: "Ama Mover", gender: "female" });
    await assignPerson(ACTOR, w1, ama.id);

    const plan = await planMove(roomTypeId, "female", [w1]);
    expect(plan.blocked).toBeNull();
    expect(plan.relocations).toMatchObject([{ name: "Ama Mover", from: "W1", to: "W2" }]);
    expect(plan.warnings[0]).toMatch(/W1 \(floor 2\)/);

    await moveRooms(ACTOR, roomTypeId, "female", [w1]);
    expect(await roomOfPerson(ama.id)).toBe("W2");
    expect((await query("app", "SELECT gender, label FROM camp_rooms WHERE id = ?", [w1]))[0]).toEqual({ gender: "male", label: "W1" });
    const type = (await getRoomType(roomTypeId))!;
    expect([type.total_female, type.total_male]).toEqual([cap, 2 * cap]);

    // The only women's room left holds someone who paid: it can't go.
    const w2 = (await query<{ id: string }>("app", "SELECT id FROM camp_rooms WHERE camp_id = ? AND label = 'W2'", [camp.id]))[0].id;
    await expect(moveRooms(ACTOR, roomTypeId, "female", [w2])).rejects.toThrow(/paid in full/);
    expect(await roomOfPerson(ama.id)).toBe("W2");
  });
});
