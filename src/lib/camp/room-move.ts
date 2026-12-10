import { batch, query } from "@/lib/cf";
import { auditStatement } from "./audit";
import { checkId } from "./camps";
import { getRoomType } from "./rooms";
import { CampError, GENDERS, type Gender } from "./types";

/**
 * Moving rooms from one gender to the other. A room keeps its number and block;
 * the places on sale move with its beds; anyone in it gets a free bed in another
 * room of their own gender (roommates kept together); its key then belongs to the
 * other side's distributor. Nothing is saved until the coordinator confirms.
 */

/** Women are on floors 2 and 3, men on 1 and 4. A move can break it, with a warning. */
const FLOORS: Record<Gender, number[]> = { female: [2, 3], male: [1, 4] };
const other = (g: Gender): Gender => (g === "male" ? "female" : "male");
const people = (g: Gender) => (g === "male" ? "men" : "women");

export type MoveRoom = { id: string; label: string; floor: number | null; capacity: number; occupied: number; key_out: boolean };
export type Relocation = { registration_id: string; name: string; from: string; to_room_id: string | null; to: string | null };
export type MovePlan = {
  type_name: string;
  to: Gender;
  /** Rooms of the gender they'd come from. */
  rooms: MoveRoom[];
  beds: number;
  relocations: Relocation[];
  warnings: string[];
  /** Why it can't be done, if it can't. */
  blocked: string | null;
  /** Places on sale before and after, for each side with a limit. */
  places: Record<Gender, { before: number | null; after: number | null; paid: number }>;
};

export async function planMove(roomTypeId: string, from: Gender, roomIds: string[]): Promise<MovePlan> {
  const type = await getRoomType(checkId(roomTypeId, "room type"));
  if (!type) throw new CampError("Unknown room type.");
  if (!GENDERS.includes(from)) throw new CampError("Choose male or female.");
  const to = other(from);
  const [rooms, occupants, totals, paid] = await Promise.all([
    query<{ id: string; label: string; floor: number | null; capacity: number; reserved_at: string | null; key_out: number }>(
      "app",
      `SELECT x.id, x.label, x.floor, x.capacity, x.reserved_at,
         EXISTS (SELECT 1 FROM camp_room_keys k WHERE k.room_id = x.id AND k.bearer_id IS NOT NULL) AS key_out
       FROM camp_rooms x WHERE x.room_type_id = ? AND x.gender = ? ORDER BY x.label COLLATE NOCASE`,
      [type.id, from],
    ),
    query<{ room_id: string; id: string; full_name: string; group_id: string | null }>(
      "app",
      `SELECT a.room_id, r.id, r.full_name, (SELECT m.group_id FROM camp_group_members m WHERE m.registration_id = r.id LIMIT 1) AS group_id
       FROM camp_room_assignments a JOIN camp_registrations r ON r.id = a.registration_id
       JOIN camp_rooms x ON x.id = a.room_id WHERE x.room_type_id = ? AND x.gender = ? ORDER BY r.full_name COLLATE NOCASE`,
      [type.id, from],
    ),
    query<{ gender: Gender; places_total: number | null }>("app", "SELECT gender, places_total FROM camp_room_type_places WHERE room_type_id = ?", [type.id]),
    query<{ gender: Gender; n: number }>("app", "SELECT gender, count(*) AS n FROM camp_registrations WHERE room_type_id = ? AND status = 'fully_paid' AND deleted_at IS NULL GROUP BY gender", [type.id]),
  ]);
  const ids = new Set(roomIds.map(String));
  const chosen = rooms.filter((r) => ids.has(r.id));
  if (chosen.length !== ids.size) throw new CampError("One of those rooms has changed. Open this again.");
  const beds = chosen.reduce((n, r) => n + Number(r.capacity), 0);
  const side = (g: Gender, change: number) => {
    const before = totals.find((t) => t.gender === g)?.places_total ?? null;
    return { before, after: before === null ? null : before + change, paid: Number(paid.find((p) => p.gender === g)?.n ?? 0) };
  };
  const places = { [from]: side(from, -beds), [to]: side(to, beds) } as MovePlan["places"];

  // Free beds in the rooms that stay. Reserved rooms are left for coordinators.
  const staying = rooms.filter((r) => !ids.has(r.id));
  const free = staying
    .filter((r) => !r.reserved_at)
    .map((r) => ({ id: r.id, label: r.label, free: Number(r.capacity) - occupants.filter((o) => o.room_id === r.id).length }))
    .filter((r) => r.free > 0);
  // Roommates (same group) travel together; everyone else from one room does too, if they fit.
  const chunks = new Map<string, { from: string; list: typeof occupants }>();
  for (const o of occupants) {
    const room = chosen.find((r) => r.id === o.room_id);
    if (!room) continue;
    const key = o.group_id ?? `room:${room.id}`;
    const chunk = chunks.get(key) ?? { from: room.label, list: [] };
    chunk.list.push(o);
    chunks.set(key, chunk);
  }
  const relocations: Relocation[] = [];
  const labelOf = new Map(chosen.map((r) => [r.id, r.label]));
  for (const chunk of [...chunks.values()].sort((a, b) => b.list.length - a.list.length)) {
    let left = [...chunk.list];
    while (left.length) {
      // The fullest room they all fit in; if none, the emptiest, and split.
      const fits = free.filter((r) => r.free >= left.length).sort((a, b) => a.free - b.free)[0];
      const room = fits ?? [...free].filter((r) => r.free > 0).sort((a, b) => b.free - a.free)[0];
      if (!room) break;
      const going = left.slice(0, room.free);
      left = left.slice(going.length);
      room.free -= going.length;
      relocations.push(...going.map((o) => ({ registration_id: o.id, name: o.full_name, from: labelOf.get(o.room_id)!, to_room_id: room.id, to: room.label })));
    }
    relocations.push(...left.map((o) => ({ registration_id: o.id, name: o.full_name, from: labelOf.get(o.room_id)!, to_room_id: null, to: null })));
  }

  const warnings: string[] = [];
  const wrong = chosen.filter((r) => r.floor !== null && !FLOORS[to].includes(Number(r.floor)));
  if (wrong.length) warnings.push(`This puts ${people(to)} on a floor your rule gives to ${people(from)}: ${wrong.map((r) => `${r.label} (floor ${r.floor})`).join(", ")}.`);
  const nowhere = relocations.filter((r) => !r.to_room_id).length;
  if (nowhere) warnings.push(`${nowhere} ${nowhere === 1 ? "person has" : "people have"} no free bed to go to and will be Unassigned.`);

  const keyOut = chosen.filter((r) => r.key_out);
  const after = places[from].after;
  const bedsLeft = staying.reduce((n, r) => n + Number(r.capacity), 0);
  const blocked = keyOut.length
    ? `The key for ${keyOut.map((r) => r.label).join(", ")} is handed out. Take it back first.`
    : (after !== null && after < places[from].paid) || bedsLeft < places[from].paid
      ? `${places[from].paid} ${people(from)} have paid in full. Moving ${chosen.length === 1 ? "this room" : "these rooms"} would leave only ${Math.min(bedsLeft, after ?? bedsLeft)} beds for them.`
      : null;

  return {
    type_name: type.name,
    to,
    rooms: rooms.map((r) => ({ id: r.id, label: r.label, floor: r.floor, capacity: Number(r.capacity), occupied: occupants.filter((o) => o.room_id === r.id).length, key_out: !!r.key_out })),
    beds,
    relocations,
    warnings,
    blocked,
    places,
  };
}

export async function moveRooms(actor: string, roomTypeId: string, from: Gender, roomIds: string[]) {
  if (!roomIds.length) throw new CampError("Choose at least one room.");
  const plan = await planMove(roomTypeId, from, roomIds);
  if (plan.blocked) throw new CampError(plan.blocked);
  const type = (await getRoomType(roomTypeId))!;
  const ids = [...new Set(roomIds.map(String))];
  const labels = plan.rooms.filter((r) => ids.includes(r.id)).map((r) => r.label);
  await batch("app", [
    // Empty the rooms first (an occupied room can't change gender), then move people into their new beds.
    ...ids.map((id) => ({ sql: "DELETE FROM camp_room_assignments WHERE room_id = ?", params: [id] })),
    ...ids.flatMap((id) => [
      { sql: "UPDATE camp_rooms SET gender = ? WHERE id = ? AND gender = ?", params: [plan.to, id, from] },
      // A key given by hand belonged to the old side.
      { sql: "DELETE FROM camp_key_rooms WHERE room_id = ?", params: [id] },
    ]),
    ...plan.relocations
      .filter((r) => r.to_room_id)
      .map((r) => ({
        sql: `INSERT INTO camp_room_assignments (room_id, registration_id, assigned_by)
              SELECT x.id, ?, ? FROM camp_rooms x WHERE x.id = ? AND (SELECT COUNT(*) FROM camp_room_assignments a WHERE a.room_id = x.id) < x.capacity`,
        params: [r.registration_id, actor, r.to_room_id],
      })),
    ...[from, plan.to].map((g) => ({
      sql: `UPDATE camp_room_type_places SET places_total = places_total + ?1,
              places_left = MAX(0, places_total + ?1 - (SELECT count(*) FROM camp_registrations r WHERE r.room_type_id = ?2 AND r.gender = ?3 AND r.status = 'fully_paid' AND r.deleted_at IS NULL)),
              updated_by = ?4, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
            WHERE room_type_id = ?2 AND gender = ?3 AND places_total IS NOT NULL`,
      params: [g === from ? -plan.beds : plan.beds, type.id, g, actor],
    })),
    auditStatement({
      actor,
      campId: type.camp_id,
      action: "room.move_gender",
      entity: "room_type",
      entityId: type.id,
      before: { gender: from, rooms: labels },
      after: { gender: plan.to, rooms: labels, beds: plan.beds, moved: plan.relocations.map((r) => ({ name: r.name, from: r.from, to: r.to })) },
    }),
  ]);
  return { rooms: labels, to: plan.to, relocations: plan.relocations };
}
