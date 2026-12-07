import { batch, query } from "@/lib/cf";
import { auditStatement } from "./audit";
import { checkId } from "./camps";
import { cleanHolder } from "./leader-name";
import { newLeaderCode } from "./leaders";
import { listKeyRooms, type KeyRoom } from "./room-keys";
import { CampError, type Gender } from "./types";

/**
 * Splitting a room type's rooms between its key distributors, room by room
 * (camp_key_rooms). A new distributor takes an even share from the others;
 * coordinators can then move any room to anyone of the same room type. A room
 * whose key is out moves too: only who looks after it changes.
 */

type Holder = { name: string; gender: Gender | null };
type SplitRoom = { id: string; label: string; gender: string; owner: string | null; keyOut: boolean };

/**
 * Who has each room once `joiner` takes an even share. Rooms nobody was given
 * are first settled on whoever covers them today. Then the joiner takes one at
 * a time from whoever has most: keys still in hand first, and one gender at a
 * time where it can, so people aren't left with a mix.
 */
export function planSplit(rooms: SplitRoom[], holders: Holder[], joiner: string): Map<string, string> {
  const owner = new Map<string, string>();
  const count = new Map<string, number>(holders.map((h) => [h.name, 0]));
  const give = (room: SplitRoom, name: string) => {
    const was = owner.get(room.id);
    if (was) count.set(was, count.get(was)! - 1);
    owner.set(room.id, name);
    count.set(name, (count.get(name) ?? 0) + 1);
  };
  for (const r of rooms) if (r.owner && count.has(r.owner)) give(r, r.owner);
  const sorted = [...rooms].sort((a, b) => a.gender.localeCompare(b.gender) || a.label.localeCompare(b.label, undefined, { numeric: true }));
  for (const r of sorted) {
    if (owner.has(r.id)) continue;
    const covering = holders.filter((h) => !h.gender || h.gender === r.gender);
    const from = covering.length ? covering : holders;
    if (!from.length) continue;
    give(r, [...from].sort((a, b) => count.get(a.name)! - count.get(b.name)! || a.name.localeCompare(b.name))[0].name);
  }
  // Nobody there yet: the joiner has them all.
  if (!holders.length) return new Map(rooms.map((r) => [r.id, joiner]));

  count.set(joiner, 0);
  const share = Math.floor(rooms.length / (holders.length + 1));
  while (count.get(joiner)! < share) {
    const donor = [...holders].sort((a, b) => count.get(b.name)! - count.get(a.name)! || a.name.localeCompare(b.name))[0].name;
    const theirs = sorted.filter((r) => owner.get(r.id) === donor);
    const mine = sorted.filter((r) => owner.get(r.id) === joiner);
    const of = (list: SplitRoom[], g: string) => list.filter((r) => r.gender === g).length;
    const next = theirs.sort(
      (a, b) =>
        Number(a.keyOut) - Number(b.keyOut) ||
        of(mine, b.gender) - of(mine, a.gender) ||
        of(theirs, a.gender) - of(theirs, b.gender) ||
        b.label.localeCompare(a.label, undefined, { numeric: true }),
    )[0];
    give(next, joiner);
  }
  return owner;
}

const upsert = (roomId: string, holder: string, actor: string) => ({
  sql: `INSERT INTO camp_key_rooms (room_id, holder_name, updated_by) VALUES (?, ?, ?)
        ON CONFLICT (room_id) DO UPDATE SET holder_name = excluded.holder_name, updated_by = excluded.updated_by, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
  params: [roomId, holder, actor],
});

const holdersOf = async (roomTypeId: string) =>
  query<Holder>(
    "app",
    "SELECT holder_name AS name, scope_gender AS gender FROM camp_leader_codes WHERE scope_kind = 'keys' AND scope_value = ? AND revoked_at IS NULL AND holder_name IS NOT NULL",
    [roomTypeId],
  );

const roomsOfType = async (campId: string, roomTypeId: string): Promise<KeyRoom[]> => (await listKeyRooms(campId, { kind: "all" })).filter((r) => r.room_type_id === roomTypeId);

/**
 * A new key distributor for a room type: makes their code (shown once) and
 * hands them an even share of that type's rooms.
 */
export async function addKeyDistributor(actor: string, campId: string, roomTypeId: string, rawName: string) {
  const name = cleanHolder(String(rawName ?? ""));
  if (name.length < 2) throw new CampError("Enter the key distributor's name.");
  const [type] = await query<{ id: string; name: string }>("app", "SELECT id, name FROM camp_room_types WHERE id = ? AND camp_id = ?", [
    checkId(roomTypeId, "room type"),
    checkId(campId, "camp"),
  ]);
  if (!type) throw new CampError("Choose a room type from this camp.");
  const holders = await holdersOf(type.id);
  if (holders.some((h) => h.name.toLowerCase() === name.toLowerCase())) throw new CampError(`${name} already looks after ${type.name}.`);
  const rooms = await roomsOfType(campId, type.id);
  // Where each room is now, before the new code changes anything.
  const plan = planSplit(
    rooms.map((r) => ({ id: r.id, label: r.label, gender: r.gender, owner: r.key_owner, keyOut: !!r.holder })),
    holders,
    name,
  );
  const { code } = await newLeaderCode(actor, "keys", type.id, name);
  const taken: Record<string, number> = {};
  for (const r of rooms) {
    if (plan.get(r.id) !== name) continue;
    const from = r.key_owner ?? (r.distributors.join(" or ") || "nobody");
    taken[from] = (taken[from] ?? 0) + 1;
  }
  const share = [...plan.values()].filter((h) => h === name).length;
  await batch("app", [
    ...[...plan].map(([roomId, holder]) => upsert(roomId, holder, actor)),
    auditStatement({ actor, campId, action: "keys.add_distributor", entity: "room_type", entityId: type.id, after: { name, room_type: type.name, rooms: share, taken } }),
  ]);
  return { code, name, rooms: share, taken };
}

/**
 * Gives rooms to a distributor of the same room type. `to` null puts them back
 * to going by room type (used to undo a first move).
 */
export async function moveKeyRooms(actor: string, campId: string, roomIds: string[], to: string | null) {
  const ids = [...new Set((Array.isArray(roomIds) ? roomIds : []).map((id) => checkId(id, "room")))];
  if (!ids.length) throw new CampError("Choose at least one room.");
  const rooms = await listKeyRooms(checkId(campId, "camp"), { kind: "all" });
  const moving = ids.map((id) => rooms.find((r) => r.id === id));
  if (moving.some((r) => !r)) throw new CampError("That room isn't in this camp.");
  const found = moving as KeyRoom[];
  const types = new Set(found.map((r) => r.room_type_id));
  if (types.size > 1) throw new CampError("Move rooms of one room type at a time.");
  const name = to === null ? null : String(to);
  if (name !== null && !(await holdersOf(found[0].room_type_id)).some((h) => h.name === name))
    throw new CampError(`${name} doesn't look after ${found[0].room_type_name}.`);
  const before = found.map((r) => ({ room_id: r.id, owner: r.key_owner }));
  await batch("app", [
    ...found.map((r) => (name === null ? { sql: "DELETE FROM camp_key_rooms WHERE room_id = ?", params: [r.id] } : upsert(r.id, name, actor))),
    auditStatement({
      actor,
      campId,
      action: "keys.move_rooms",
      entity: "room_type",
      entityId: found[0].room_type_id,
      after: { to: name, rooms: found.map((r) => r.label).join(", ") },
    }),
  ]);
  return { moved: found.length, before };
}
