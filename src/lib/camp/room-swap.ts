import { batch, query } from "@/lib/cf";
import { HAS_PUSH_SQL } from "./app-first";
import { auditStatement } from "./audit";
import { checkId, getCamp } from "./camps";
import { CONTACT_PHONE_SQL } from "./contact";
import { pushMany } from "./notify";
import { roomInScope } from "./room-keys";
import { getRoom, updateRoom } from "./rooms";
import { sendCampText } from "./sms-log";
import { CampError, type Camp, type Room } from "./types";
import type { Scope } from "./scope";

/**
 * Keys › a room: a key distributor (or a coordinator) can
 * - rename the room, when the door says something else;
 * - move everyone in it to another of their rooms: into an empty room, or a
 *   swap with a room that has people (each lot takes the other's room).
 * Only their own rooms (type, half, and rooms given to them). Room keys stay
 * with the rooms: whoever held a room's key holds the key of the room they
 * moved to, so each room's rep is still someone in it. Everyone moved, or
 * whose room was renamed, is told in the app (a text if they don't have it).
 */

type Person = { registration_id: string; full_name: string; phone: string; has_push: number; assigned_by: string; assigned_at: string; status: string };

async function roomFor(campId: string, roomId: string, scope: Scope): Promise<Room & { occupied: number }> {
  const room = await getRoom(checkId(roomId, "room"));
  if (!room || room.camp_id !== checkId(campId, "camp")) throw new CampError("Unknown room.");
  const [owner] = await query<{ holder_name: string }>("app", "SELECT holder_name FROM camp_key_owners WHERE room_id = ?", [room.id]);
  if (!roomInScope({ room_type_id: room.room_type_id, gender: room.gender, key_owner: owner?.holder_name ?? null }, scope)) {
    throw new CampError(`Room ${room.label} isn't one of yours.`);
  }
  return room as Room & { occupied: number };
}

const peopleIn = (roomId: string) =>
  query<Person>(
    "app",
    `SELECT a.registration_id, r.full_name, ${CONTACT_PHONE_SQL} AS phone, ${HAS_PUSH_SQL} AS has_push, a.assigned_by, a.assigned_at, r.status
     FROM camp_room_assignments a JOIN camp_registrations r ON r.id = a.registration_id
     WHERE a.room_id = ? ORDER BY a.assigned_at`,
    [roomId],
  );

type Key = { room_id: string; bearer_id: string | null; given_by: string | null; given_owner: string | null; given_at: string | null };

const first = (name: string) => name.split(" ")[0];

/** Tells people their room: the app first, a text for anyone it didn't reach. Marks them told, so "Tell everyone their room" skips them. */
async function tell(camp: Camp, people: Person[], room: Room, title: string, words: (p: Person) => string) {
  if (!people.length) return { app: 0, texts: 0 };
  const { delivered } = await pushMany(
    people
      .filter((p) => p.has_push)
      .map((p) => ({ registration_id: p.registration_id, kind: "room_ready" as const, title, body: words(p), url: `/camps/${camp.slug}/me/room` })),
  );
  let texts = 0;
  for (const p of people.filter((x) => !delivered.has(x.registration_id) && /^233\d{9}$/.test(x.phone))) {
    if (await sendCampText(camp.id, "room", p.phone, `${words(p)} - The Airport City Church`).catch(() => false)) texts++;
  }
  await batch(
    "app",
    people.map((p) => ({
      sql: `INSERT INTO camp_room_sms (registration_id, room_id) VALUES (?, ?)
            ON CONFLICT (registration_id) DO UPDATE SET room_id = excluded.room_id, sent_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
      params: [p.registration_id, room.id],
    })),
  );
  return { app: delivered.size, texts };
}

/** Renames a room. Everyone in it is told its new name. */
export async function renameRoom(actor: string, campId: string, roomId: string, rawLabel: string, scope: Scope) {
  const room = await roomFor(campId, roomId, scope);
  const label = String(rawLabel ?? "").trim();
  if (!label) throw new CampError("Type the room's new number.");
  if (label === room.label) throw new CampError(`It's already called ${room.label}.`);
  await updateRoom(actor, room.id, { label, room_type_id: room.room_type_id, gender: room.gender, capacity: room.capacity, block_id: room.block_id, floor: room.floor });
  const camp = (await getCamp(room.camp_id))!;
  const people = await peopleIn(room.id);
  const renamed = { ...room, label };
  const told = await tell(camp, people, renamed, "Your room's number changed", (p) => `Hi ${first(p.full_name)}, your room ${room.label} is now called ${label} (${room.room_type_name}). Same room, new number.`);
  return { from: room.label, to: label, told: people.length, ...told };
}

/**
 * Moves everyone in `fromId` to `toId`. If `toId` has people, the two rooms
 * swap. Each room must have beds for the other lot. One batch, so it all
 * happens or none of it does.
 */
export async function swapRooms(actor: string, campId: string, fromId: string, toId: string, scope: Scope) {
  if (fromId === toId) throw new CampError("Pick a different room.");
  const [a, b] = await Promise.all([roomFor(campId, fromId, scope), roomFor(campId, toId, scope)]);
  if (a.room_type_id !== b.room_type_id) throw new CampError(`${b.label} is a ${b.room_type_name} room, not ${a.room_type_name}.`);
  if (a.gender !== b.gender) throw new CampError(`${b.label} is a ${b.gender === "male" ? "men's" : "women's"} room.`);
  const [inA, inB] = await Promise.all([peopleIn(a.id), peopleIn(b.id)]);
  if (!inA.length) throw new CampError(`Nobody is in ${a.label} to move.`);
  if (inA.length > b.capacity) throw new CampError(`${b.label} has ${b.capacity} beds; ${a.label} has ${inA.length} people.`);
  if (inB.length > a.capacity) throw new CampError(`${a.label} has ${a.capacity} beds; ${b.label} has ${inB.length} people.`);

  const keys = await query<Key>("app", "SELECT room_id, bearer_id, given_by, given_owner, given_at FROM camp_room_keys WHERE room_id IN (?, ?)", [a.id, b.id]);
  const keyA = keys.find((k) => k.room_id === a.id) ?? null;
  const keyB = keys.find((k) => k.room_id === b.id) ?? null;
  const keyInto = (room: string, k: Key | null) => ({
    sql: `UPDATE camp_room_keys SET bearer_id = ?, given_by = ?, given_owner = ?, given_at = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE room_id = ?`,
    params: [k?.bearer_id ?? null, k?.given_by ?? null, k?.given_owner ?? null, k?.given_at ?? null, room],
  });
  const back = (p: Person, room: string) => ({
    sql: "INSERT INTO camp_room_assignments (room_id, registration_id, assigned_by, assigned_at) VALUES (?, ?, ?, ?)",
    params: [room, p.registration_id, p.assigned_by, p.assigned_at],
  });
  try {
    await batch("app", [
      { sql: `DELETE FROM camp_room_assignments WHERE room_id IN (?, ?)`, params: [a.id, b.id] },
      // Keep when each was placed, so the room's order (and who it suggests for the key) stays.
      ...inA.map((p) => back(p, b.id)),
      ...inB.map((p) => back(p, a.id)),
      // Keys stay with the rooms; each room's rep moves with them to the room they're now in.
      { sql: "INSERT INTO camp_room_keys (room_id, camp_id) VALUES (?, ?), (?, ?) ON CONFLICT (room_id) DO NOTHING", params: [a.id, a.camp_id, b.id, b.camp_id] },
      keyInto(b.id, keyA),
      keyInto(a.id, keyB),
      auditStatement({
        actor,
        campId: a.camp_id,
        action: inB.length ? "room.swap" : "room.move_all",
        entity: "room",
        entityId: a.id,
        before: { [a.label]: inA.map((p) => p.full_name), [b.label]: inB.map((p) => p.full_name) },
        after: { [b.label]: inA.map((p) => p.full_name), [a.label]: inB.map((p) => p.full_name) },
      }),
    ]);
  } catch (err) {
    // The database refuses a placement it can't keep (someone no longer fully paid, say). Nothing changed.
    const msg = err instanceof Error ? err.message : "";
    if (/can't be placed/.test(msg)) throw new CampError("Someone in one of the rooms can't be placed again (not fully paid). Nothing was moved; ask a coordinator.");
    throw err;
  }

  const camp = (await getCamp(a.camp_id))!;
  const toldA = await tell(camp, inA, b, "Your room has changed", (p) => `Hi ${first(p.full_name)}, your room has changed from ${a.label} to ${b.label} (${b.room_type_name}). Your roommates moved with you.`);
  const toldB = await tell(camp, inB, a, "Your room has changed", (p) => `Hi ${first(p.full_name)}, your room has changed from ${b.label} to ${a.label} (${a.room_type_name}). Your roommates moved with you.`);
  return { from: a.label, to: b.label, swapped: inB.length > 0, moved: inA.length + inB.length, app: toldA.app + toldB.app, texts: toldA.texts + toldB.texts };
}
