import { batch, query } from "@/lib/cf";
import { auditStatement } from "./audit";
import { ID, checkId } from "./camps";
import { parseRoomCsv, type CsvError } from "./csv";
import { autoRoomNumber, formatAutoRoomLabel, nextRoomLabels } from "./fill";
import { placesLeft, remainingBeds } from "@/components/camp/places";
import { CampError, GENDERS, type Gender, type Room, type RoomBlock, type RoomInput, type RoomType } from "./types";

/**
 * Room types and rooms on D1. Unique names and labels are checked here for a
 * friendly message; the database's UNIQUE and RESTRICT constraints are the
 * real guard if two coordinators save at the same moment.
 */

// ─── Room types ──────────────────────────────────────────────────────────────

export type RoomTypeInput = Pick<RoomType, "name" | "price_pesewas" | "capacity"> & { subtext?: string };

const TYPE_SELECT = `SELECT t.id, t.camp_id, t.name, t.subtext, t.price_pesewas, t.capacity,
    (SELECT places_left FROM camp_room_type_places p WHERE p.room_type_id = t.id AND p.gender = 'male') AS places_male,
    (SELECT places_left FROM camp_room_type_places p WHERE p.room_type_id = t.id AND p.gender = 'female') AS places_female,
    (SELECT places_total FROM camp_room_type_places p WHERE p.room_type_id = t.id AND p.gender = 'male') AS total_male,
    (SELECT places_total FROM camp_room_type_places p WHERE p.room_type_id = t.id AND p.gender = 'female') AS total_female,
    (SELECT count(*) FROM camp_registrations r WHERE r.room_type_id = t.id AND r.gender = 'male' AND r.status = 'fully_paid' AND r.deleted_at IS NULL) AS taken_male,
    (SELECT count(*) FROM camp_registrations r WHERE r.room_type_id = t.id AND r.gender = 'female' AND r.status = 'fully_paid' AND r.deleted_at IS NULL) AS taken_female
  FROM camp_room_types t`;

/** Places left for one gender: null means no limit, 0 means full. Limits count fully paid people. */
export const placesFor = (type: RoomType, gender: Gender) => remainingBeds(type, gender);

function validateRoomType(raw: RoomTypeInput): RoomTypeInput {
  const input = {
    name: String(raw.name ?? "").trim(),
    subtext: String(raw.subtext ?? "").trim(),
    price_pesewas: raw.price_pesewas,
    capacity: Number(raw.capacity),
  };
  const problems: string[] = [];
  if (!input.name) problems.push("Name is required.");
  if (input.name.length > 60) problems.push("Name is too long.");
  if (input.subtext.length > 160) problems.push("Subtext is too long.");
  if (!Number.isInteger(input.price_pesewas) || input.price_pesewas < 0) problems.push("Price must be zero or more.");
  if (!Number.isInteger(input.capacity) || input.capacity < 1 || input.capacity > 100) {
    problems.push("Beds per room must be a whole number from 1 to 100.");
  }
  if (problems.length) throw new CampError(problems.join(" "));
  return input;
}

export async function listRoomTypes(campId: string): Promise<RoomType[]> {
  return query<RoomType>(
    "app",
    `${TYPE_SELECT} WHERE t.camp_id = ? ORDER BY t.price_pesewas, t.name`,
    [checkId(campId, "camp")],
  );
}

export async function getRoomType(id: string): Promise<RoomType | null> {
  const [row] = await query<RoomType>(
    "app",
    `${TYPE_SELECT} WHERE t.id = ?`,
    [checkId(id, "room type")],
  );
  return row ?? null;
}

async function assertTypeNameFree(campId: string, name: string, exceptId?: string) {
  const [clash] = await query<{ id: string }>(
    "app",
    "SELECT id FROM camp_room_types WHERE camp_id = ? AND lower(name) = lower(?) AND id <> ?",
    [campId, name, exceptId ?? ""],
  );
  if (clash) throw new CampError(`There is already a room type called "${name}".`);
}

export async function createRoomType(actor: string, campId: string, raw: RoomTypeInput): Promise<string> {
  checkId(campId, "camp");
  const input = validateRoomType(raw);
  await assertTypeNameFree(campId, input.name);
  const id = crypto.randomUUID();
  await batch("app", [
    {
      sql: "INSERT INTO camp_room_types (id, camp_id, name, subtext, price_pesewas, capacity) VALUES (?, ?, ?, ?, ?, ?)",
      params: [id, campId, input.name, input.subtext, input.price_pesewas, input.capacity],
    },
    auditStatement({ actor, campId, action: "room_type.create", entity: "room_type", entityId: id, after: input }),
  ]);
  return id;
}

export async function updateRoomType(actor: string, id: string, raw: RoomTypeInput) {
  const before = await getRoomType(id);
  if (!before) throw new CampError("Unknown room type.");
  const input = validateRoomType(raw);
  await assertTypeNameFree(before.camp_id, input.name, id);
  await batch("app", [
    {
      sql: "UPDATE camp_room_types SET name = ?, subtext = ?, price_pesewas = ?, capacity = ? WHERE id = ?",
      params: [input.name, input.subtext, input.price_pesewas, input.capacity, id],
    },
    auditStatement({
      actor,
      campId: before.camp_id,
      action: "room_type.update",
      entity: "room_type",
      entityId: id,
      before,
      after: input,
    }),
  ]);
}

export async function deleteRoomType(actor: string, id: string) {
  const before = await getRoomType(id);
  if (!before) throw new CampError("Unknown room type.");
  const [{ n }] = await query<{ n: number }>("app", "SELECT count(*) AS n FROM camp_rooms WHERE room_type_id = ?", [id]);
  if (n > 0) throw new CampError(`"${before.name}" still has ${n} room(s). Delete or move them first.`);
  const [{ people }] = await query<{ people: number }>(
    "app",
    "SELECT count(*) AS people FROM camp_registrations WHERE room_type_id = ?",
    [id],
  );
  if (people > 0) throw new CampError(`${people} registration(s) chose "${before.name}", so it can't be deleted.`);
  await batch("app", [
    { sql: "DELETE FROM camp_room_types WHERE id = ?", params: [id] },
    auditStatement({ actor, campId: before.camp_id, action: "room_type.delete", entity: "room_type", entityId: id, before }),
  ]);
}

async function takenFor(roomTypeId: string, gender: Gender) {
  const [{ n }] = await query<{ n: number }>(
    "app",
    `SELECT count(*) AS n FROM camp_registrations
     WHERE room_type_id = ? AND gender = ? AND status = 'fully_paid' AND deleted_at IS NULL`,
    [roomTypeId, gender],
  );
  return Number(n) || 0;
}

const totalFor = (type: RoomType, gender: Gender) =>
  placesLeft(gender === "male" ? type.total_male : type.total_female);

/**
 * Records how many places the venue says are left for one gender of a room
 * type. null removes the limit; 0 marks it full. Pass `placesTotal` when the
 * number is a total, not remaining. `asRooms` means that number is rooms;
 * beds = rooms × the type's capacity. Remaining is total beds minus people
 * who have fully paid. Paying counts remaining down (migration 0033).
 */
export async function setPlacesLeft(
  actor: string,
  roomTypeId: string,
  gender: Gender,
  placesLeft: number | null,
  placesTotal: number | null = null,
  asRooms = false,
) {
  const type = await getRoomType(roomTypeId);
  if (!type) throw new CampError("Unknown room type.");
  if (!GENDERS.includes(gender)) throw new CampError("Choose male or female.");

  let left = placesLeft;
  let total: number | null = null;
  if (placesTotal != null) {
    if (asRooms) {
      if (!Number.isInteger(placesTotal) || placesTotal < 1 || placesTotal > 10_000) {
        throw new CampError("Number of rooms must be a whole number from 1 to 10,000.");
      }
      const beds = placesTotal * type.capacity;
      if (beds > 10_000) throw new CampError("That's too many beds. Try fewer rooms.");
      left = Math.max(0, beds - (await takenFor(type.id, gender)));
      total = beds;
    } else {
      if (!Number.isInteger(placesTotal) || placesTotal < 1 || placesTotal > 10_000) {
        throw new CampError("Total places must be a whole number from 1 to 10,000.");
      }
      left = Math.max(0, placesTotal - (await takenFor(type.id, gender)));
      total = placesTotal;
    }
  } else if (left !== null && (!Number.isInteger(left) || left < 0 || left > 10_000)) {
    throw new CampError("Places left must be a whole number from 0 to 10,000.");
  }

  const before = placesFor(type, gender);
  const beforeTotal = totalFor(type, gender);
  if (before === left && beforeTotal === total) return;
  await batch("app", [
    left === null
      ? { sql: "DELETE FROM camp_room_type_places WHERE room_type_id = ? AND gender = ?", params: [type.id, gender] }
      : {
          sql: `INSERT INTO camp_room_type_places (room_type_id, gender, places_left, places_total, updated_by) VALUES (?, ?, ?, ?, ?)
                ON CONFLICT (room_type_id, gender) DO UPDATE SET places_left = excluded.places_left,
                  places_total = excluded.places_total,
                  updated_by = excluded.updated_by, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
          params: [type.id, gender, left, total, actor],
        },
    auditStatement({
      actor,
      campId: type.camp_id,
      action: "room_type.places_left",
      entity: "room_type",
      entityId: type.id,
      before: { gender, places_left: before, places_total: beforeTotal },
      after: { gender, places_left: left, places_total: total },
    }),
  ]);
}

// ─── Changing the places changes the rooms ───────────────────────────────────

/**
 * The number on the Room types screen is the truth. When it no longer matches
 * the rooms, this works out what to add (and what to call it) or what to take
 * away, for the coordinator to confirm. Editing a room never touches it.
 */
export type PlacesPlan = {
  type_name: string;
  capacity: number;
  /** Beds in this gender's rooms now, and the beds the new number needs. */
  beds: number;
  target: number;
  /** People fully paid for this gender: the number can't go below it. */
  taken: number;
  rooms: { id: string; label: string; capacity: number; occupied: number; people: string[]; block_name: string | null }[];
  /** Rooms to add, with the beds each holds, and suggested numbers. */
  add: number[];
  labels: string[];
  /** Rooms to take away, with at least this many beds between them. */
  remove: number;
  removeBeds: number;
};

export async function planPlaces(roomTypeId: string, gender: Gender, rooms: number): Promise<PlacesPlan> {
  const type = await getRoomType(roomTypeId);
  if (!type) throw new CampError("Unknown room type.");
  if (!GENDERS.includes(gender)) throw new CampError("Choose male or female.");
  if (!Number.isInteger(rooms) || rooms < 1 || rooms * type.capacity > 10_000) throw new CampError("Number of rooms must be a whole number from 1 to 10,000.");
  const [list, people, labels, taken] = await Promise.all([
    query<{ id: string; label: string; capacity: number; occupied: number; block_name: string | null }>(
      "app",
      `${ROOM_SELECT} WHERE r.room_type_id = ? AND r.gender = ? ORDER BY r.label COLLATE NOCASE`,
      [type.id, gender],
    ),
    query<{ room_id: string; full_name: string }>(
      "app",
      `SELECT a.room_id, r.full_name FROM camp_room_assignments a JOIN camp_registrations r ON r.id = a.registration_id
       JOIN camp_rooms x ON x.id = a.room_id WHERE x.room_type_id = ? AND x.gender = ?`,
      [type.id, gender],
    ),
    query<{ label: string }>("app", "SELECT label FROM camp_rooms WHERE camp_id = ?", [type.camp_id]),
    takenFor(type.id, gender),
  ]);
  const by = new Map<string, string[]>();
  for (const p of people) by.set(p.room_id, [...(by.get(p.room_id) ?? []), p.full_name]);
  const beds = list.reduce((n, r) => n + Number(r.capacity), 0);
  const target = rooms * type.capacity;
  const add: number[] = [];
  for (let left = target - beds; left > 0; left -= type.capacity) add.push(Math.min(type.capacity, left));
  const removeBeds = Math.max(0, beds - target);
  return {
    type_name: type.name,
    capacity: type.capacity,
    beds,
    target,
    taken,
    rooms: list.map((r) => ({ id: r.id, label: r.label, capacity: Number(r.capacity), occupied: Number(r.occupied), people: by.get(r.id) ?? [], block_name: r.block_name })),
    add,
    labels: nextRoomLabels(labels.map((l) => l.label), gender, type.name, type.capacity, add.length),
    remove: removeBeds ? Math.ceil(removeBeds / type.capacity) : 0,
    removeBeds,
  };
}

/**
 * Saves the new number and the room changes it needs, together or not at all.
 * Taking a room away puts the people in it back to Unassigned (the audit entry names them).
 */
export async function applyPlaces(
  actor: string,
  roomTypeId: string,
  gender: Gender,
  rooms: number,
  adds: { label: string; block_id?: string | null; floor?: number | null }[],
  removeIds: string[],
) {
  const plan = await planPlaces(roomTypeId, gender, rooms);
  const type = (await getRoomType(roomTypeId))!;
  if (plan.target < plan.taken) {
    throw new CampError(`${plan.taken} ${gender === "male" ? "men have" : "women have"} paid in full, so this can't go below ${plan.taken} beds (${Math.ceil(plan.taken / plan.capacity)} rooms). Everyone who paid needs a bed.`);
  }
  if (!plan.add.length && !plan.remove) {
    await setPlacesLeft(actor, roomTypeId, gender, rooms, rooms, true);
    return { added: 0, removed: 0, unassigned: 0 };
  }
  if (adds.length !== plan.add.length) throw new CampError(`Enter ${plan.add.length === 1 ? "the number for the room" : `the numbers for all ${plan.add.length} rooms`} to add.`);
  const ids = [...new Set(removeIds.map(String))];
  const chosen = plan.rooms.filter((r) => ids.includes(r.id));
  if (chosen.length !== ids.length) throw new CampError("One of those rooms isn't in this room type. Open it again.");
  if (chosen.length !== plan.remove || chosen.reduce((n, r) => n + r.capacity, 0) < plan.removeBeds) {
    throw new CampError(`Choose ${plan.remove === 1 ? "1 room" : `${plan.remove} rooms`} to remove.`);
  }
  const inputs: RoomInput[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < adds.length; i++) {
    const input = await validateRoom(type.camp_id, { label: adds[i].label, room_type_id: type.id, gender, capacity: plan.add[i], block_id: adds[i].block_id ?? null, floor: adds[i].floor ?? null });
    if (seen.has(input.label.toLowerCase())) throw new CampError(`Room "${input.label}" is used twice.`);
    seen.add(input.label.toLowerCase());
    inputs.push(input);
  }
  const finalBeds = plan.beds + plan.add.reduce((n, c) => n + c, 0) - chosen.reduce((n, r) => n + r.capacity, 0);
  if (finalBeds < plan.taken) throw new CampError(`Taking those rooms away leaves ${finalBeds} beds for ${plan.taken} people who have paid.`);
  const newIds = inputs.map(() => crypto.randomUUID());
  const before = placesFor(type, gender);
  const beforeTotal = totalFor(type, gender);
  await batch("app", [
    ...chosen.flatMap((r) => [
      { sql: "DELETE FROM camp_rooms WHERE id = ?", params: [r.id] },
      auditStatement({ actor, campId: type.camp_id, action: "room.delete", entity: "room", entityId: r.id, before: { label: r.label, gender, capacity: r.capacity, occupants: r.people } }),
    ]),
    ...inputs.flatMap((input, i) => [
      {
        sql: "INSERT INTO camp_rooms (id, camp_id, room_type_id, label, gender, capacity, block_id, floor) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        params: [newIds[i], type.camp_id, input.room_type_id, input.label, input.gender, input.capacity, input.block_id ?? null, input.floor ?? null],
      },
      auditStatement({ actor, campId: type.camp_id, action: "room.create", entity: "room", entityId: newIds[i], after: input }),
    ]),
    {
      sql: `INSERT INTO camp_room_type_places (room_type_id, gender, places_left, places_total, updated_by) VALUES (?, ?, ?, ?, ?)
            ON CONFLICT (room_type_id, gender) DO UPDATE SET places_left = excluded.places_left, places_total = excluded.places_total,
              updated_by = excluded.updated_by, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
      params: [type.id, gender, Math.max(0, finalBeds - plan.taken), finalBeds, actor],
    },
    auditStatement({
      actor,
      campId: type.camp_id,
      action: "room_type.places_left",
      entity: "room_type",
      entityId: type.id,
      before: { gender, places_left: before, places_total: beforeTotal },
      after: { gender, places_left: Math.max(0, finalBeds - plan.taken), places_total: finalBeds, rooms_added: inputs.map((i) => i.label), rooms_removed: chosen.map((r) => r.label) },
    }),
  ]);
  return { added: inputs.length, removed: chosen.length, unassigned: chosen.reduce((n, r) => n + r.people.length, 0) };
}

// ─── Rooms ───────────────────────────────────────────────────────────────────

const ROOM_SELECT = `SELECT r.id, r.camp_id, r.room_type_id, t.name AS room_type_name, r.block_id, b.name AS block_name, r.floor, r.label, r.gender, r.capacity,
    (SELECT COUNT(*) FROM camp_room_assignments a WHERE a.room_id = r.id) AS occupied
  FROM camp_rooms r JOIN camp_room_types t ON t.id = r.room_type_id LEFT JOIN camp_room_blocks b ON b.id = r.block_id`;

// ─── Blocks (under a room type) ──────────────────────────────────────────────

export async function listRoomBlocks(campId: string): Promise<RoomBlock[]> {
  return query<RoomBlock>("app", "SELECT id, camp_id, room_type_id, name FROM camp_room_blocks WHERE camp_id = ? ORDER BY name COLLATE NOCASE", [checkId(campId, "camp")]);
}

function blockName(raw: string) {
  const name = String(raw ?? "").trim();
  if (!name) throw new CampError("Block name is required.");
  if (name.length > 60) throw new CampError("Block name is too long.");
  return name;
}

export async function createRoomBlock(actor: string, roomTypeId: string, rawName: string): Promise<string> {
  const type = await getRoomType(checkId(roomTypeId, "room type"));
  if (!type) throw new CampError("Unknown room type.");
  const name = blockName(rawName);
  const [clash] = await query<{ id: string }>("app", "SELECT id FROM camp_room_blocks WHERE room_type_id = ? AND lower(name) = lower(?)", [type.id, name]);
  if (clash) throw new CampError(`"${name}" is already a block of ${type.name}.`);
  const id = crypto.randomUUID();
  await batch("app", [
    { sql: "INSERT INTO camp_room_blocks (id, camp_id, room_type_id, name) VALUES (?, ?, ?, ?)", params: [id, type.camp_id, type.id, name] },
    auditStatement({ actor, campId: type.camp_id, action: "room_block.create", entity: "room_block", entityId: id, after: { name, room_type: type.name } }),
  ]);
  return id;
}

export async function renameRoomBlock(actor: string, id: string, rawName: string) {
  const [before] = await query<RoomBlock>("app", "SELECT id, camp_id, room_type_id, name FROM camp_room_blocks WHERE id = ?", [checkId(id, "block")]);
  if (!before) throw new CampError("Unknown block.");
  const name = blockName(rawName);
  const [clash] = await query<{ id: string }>("app", "SELECT id FROM camp_room_blocks WHERE room_type_id = ? AND lower(name) = lower(?) AND id <> ?", [before.room_type_id, name, id]);
  if (clash) throw new CampError(`"${name}" is already a block of this room type.`);
  await batch("app", [
    { sql: "UPDATE camp_room_blocks SET name = ? WHERE id = ?", params: [name, id] },
    auditStatement({ actor, campId: before.camp_id, action: "room_block.rename", entity: "room_block", entityId: id, before, after: { name } }),
  ]);
}

/** Its rooms stay; they just no longer sit in a block. */
export async function deleteRoomBlock(actor: string, id: string) {
  const [before] = await query<RoomBlock>("app", "SELECT id, camp_id, room_type_id, name FROM camp_room_blocks WHERE id = ?", [checkId(id, "block")]);
  if (!before) throw new CampError("Unknown block.");
  await batch("app", [
    { sql: "DELETE FROM camp_room_blocks WHERE id = ?", params: [id] },
    auditStatement({ actor, campId: before.camp_id, action: "room_block.delete", entity: "room_block", entityId: id, before }),
  ]);
}

/** Turn leftover "Men · 6 in a room with AC 1" names into M-AC6-01. Venue numbers stay. */
export async function shortenAutoRoomLabels(campId: string) {
  const rooms = await query<{ id: string; label: string; gender: Gender; capacity: number; name: string }>(
    "app",
    `SELECT r.id, r.label, r.gender, r.capacity, t.name
     FROM camp_rooms r JOIN camp_room_types t ON t.id = r.room_type_id
     WHERE r.camp_id = ?`,
    [checkId(campId, "camp")],
  );
  const used = new Set(rooms.map((r) => r.label.toLowerCase()));
  const stmts: { sql: string; params: unknown[] }[] = [];
  for (const r of rooms) {
    const n = autoRoomNumber(r.label, r.gender, r.name, r.capacity);
    if (n == null) continue;
    const next = formatAutoRoomLabel(r.gender, r.name, r.capacity, n);
    if (next === r.label || used.has(next.toLowerCase())) continue;
    used.delete(r.label.toLowerCase());
    used.add(next.toLowerCase());
    stmts.push({ sql: "UPDATE camp_rooms SET label = ? WHERE id = ?", params: [next, r.id] });
  }
  if (stmts.length) await batch("app", stmts);
}

export async function listRooms(campId: string): Promise<Room[]> {
  await shortenAutoRoomLabels(campId);
  return query<Room>("app", `${ROOM_SELECT} WHERE r.camp_id = ? ORDER BY r.label`, [checkId(campId, "camp")]);
}

export async function getRoom(id: string): Promise<Room | null> {
  const [row] = await query<Room>("app", `${ROOM_SELECT} WHERE r.id = ?`, [checkId(id, "room")]);
  return row ?? null;
}

async function validateRoom(campId: string, raw: RoomInput, exceptId?: string): Promise<RoomInput> {
  const input = {
    label: String(raw.label ?? "").trim(),
    room_type_id: String(raw.room_type_id ?? ""),
    gender: raw.gender,
    capacity: Number(raw.capacity),
    block_id: raw.block_id ? String(raw.block_id) : null,
    floor: raw.floor == null || (raw.floor as unknown) === "" ? null : Number(raw.floor),
  };
  const problems: string[] = [];
  if (!input.label) problems.push("Room label is required.");
  if (input.floor !== null && (!Number.isInteger(input.floor) || input.floor < 1 || input.floor > 20)) problems.push("Floor must be a whole number from 1 (ground floor) to 20.");
  if (input.label.length > 60) problems.push("Room label is too long.");
  if (!GENDERS.includes(input.gender)) problems.push("Choose male or female.");
  if (!Number.isInteger(input.capacity) || input.capacity < 1 || input.capacity > 100) {
    problems.push("Beds must be a whole number from 1 to 100.");
  }
  const type = ID.test(input.room_type_id) ? await getRoomType(input.room_type_id) : null;
  if (!type || type.camp_id !== campId) problems.push("Choose a room type from this camp.");
  if (input.block_id && type) {
    const [block] = ID.test(input.block_id)
      ? await query<{ room_type_id: string }>("app", "SELECT room_type_id FROM camp_room_blocks WHERE id = ?", [input.block_id])
      : [];
    if (!block || block.room_type_id !== type.id) problems.push("Choose a block of this room type.");
  }
  if (problems.length) throw new CampError(problems.join(" "));

  const [clash] = await query<{ id: string }>(
    "app",
    "SELECT id FROM camp_rooms WHERE camp_id = ? AND lower(label) = lower(?) AND id <> ?",
    [campId, input.label, exceptId ?? ""],
  );
  if (clash) throw new CampError(`Room "${input.label}" already exists in this camp.`);
  return input;
}

export async function createRoom(actor: string, campId: string, raw: RoomInput): Promise<string> {
  const [id] = await createRooms(actor, campId, [raw]);
  return id;
}

/** Several rooms in one write, for Place everyone creating what the pool still needs. */
export async function createRooms(actor: string, campId: string, raws: RoomInput[]): Promise<string[]> {
  checkId(campId, "camp");
  if (!raws.length) return [];
  const inputs: RoomInput[] = [];
  const seen = new Set<string>();
  for (const raw of raws) {
    const input = await validateRoom(campId, raw);
    const key = input.label.toLowerCase();
    if (seen.has(key)) throw new CampError(`Room "${input.label}" already exists in this camp.`);
    seen.add(key);
    inputs.push(input);
  }
  const ids = inputs.map(() => crypto.randomUUID());
  await batch("app", [
    ...inputs.map((input, i) => ({
      sql: "INSERT INTO camp_rooms (id, camp_id, room_type_id, label, gender, capacity, block_id, floor) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      params: [ids[i], campId, input.room_type_id, input.label, input.gender, input.capacity, input.block_id ?? null, input.floor ?? null],
    })),
    ...inputs.map((input, i) => auditStatement({ actor, campId, action: "room.create", entity: "room", entityId: ids[i], after: input })),
  ]);
  return ids;
}

/**
 * An occupied room can't drop below the people in it, or change gender or
 * type (migration 0007's triggers hold both if two saves race).
 */
export async function updateRoom(actor: string, id: string, raw: RoomInput) {
  const before = await getRoom(id);
  if (!before) throw new CampError("Unknown room.");
  const input = await validateRoom(before.camp_id, raw, id);
  if (input.capacity < before.occupied) {
    throw new CampError(
      `${before.label} has ${before.occupied} people in it. Remove some before reducing it to ${input.capacity} beds.`,
    );
  }
  if (before.occupied > 0 && (input.gender !== before.gender || input.room_type_id !== before.room_type_id)) {
    throw new CampError(`${before.label} has people in it. Empty it before changing its gender or room type.`);
  }
  await batch("app", [
    {
      sql: "UPDATE camp_rooms SET room_type_id = ?, label = ?, gender = ?, capacity = ?, block_id = ?, floor = ? WHERE id = ?",
      params: [input.room_type_id, input.label, input.gender, input.capacity, input.block_id ?? null, input.floor ?? null, id],
    },
    auditStatement({ actor, campId: before.camp_id, action: "room.update", entity: "room", entityId: id, before, after: input }),
    // A room that changes gender or room type goes back to whoever looks after that half: no hand-given owner is left behind.
    ...(input.gender !== before.gender || input.room_type_id !== before.room_type_id ? [{ sql: "DELETE FROM camp_key_rooms WHERE room_id = ?", params: [id] }] : []),
  ]);
}

/** Its occupants go back to Unassigned (the placements cascade); the audit entry names them. */
export async function deleteRoom(actor: string, id: string) {
  const before = await getRoom(id);
  if (!before) throw new CampError("Unknown room.");
  const occupants = await query<{ registration_id: string; full_name: string }>(
    "app",
    `SELECT a.registration_id, r.full_name FROM camp_room_assignments a
     JOIN camp_registrations r ON r.id = a.registration_id WHERE a.room_id = ?`,
    [id],
  );
  if (occupants.length) {
    const names = occupants.map((o) => o.full_name).join(", ");
    throw new CampError(`${before.label} has ${occupants.length === 1 ? "1 person" : `${occupants.length} people`} in it (${names}). Move ${occupants.length === 1 ? "them" : "everyone"} to another room first.`);
  }
  await batch("app", [
    { sql: "DELETE FROM camp_rooms WHERE id = ?", params: [id] },
    auditStatement({
      actor,
      campId: before.camp_id,
      action: "room.delete",
      entity: "room",
      entityId: id,
      before: { ...before, occupants },
    }),
  ]);
  return { unassigned: 0 };
}

/**
 * Venue room list from CSV. Checks every row first; saves nothing unless the
 * whole file is clean, then inserts it all in one statement (rows passed as
 * JSON, which also stays under D1's 100-parameter limit) with one audit entry.
 */
export async function importRooms(
  actor: string,
  campId: string,
  csvText: string,
): Promise<{ created: number; errors: CsvError[] }> {
  checkId(campId, "camp");
  const [types, existing] = await Promise.all([
    listRoomTypes(campId),
    query<{ label: string }>("app", "SELECT label FROM camp_rooms WHERE camp_id = ?", [campId]),
  ]);
  const { rooms, errors } = parseRoomCsv(csvText, types, existing.map((r) => r.label));
  if (errors.length) return { created: 0, errors };

  const rows = rooms.map((room) => ({ id: crypto.randomUUID(), ...room }));
  await batch("app", [
    {
      sql: `INSERT INTO camp_rooms (id, camp_id, room_type_id, label, gender, capacity)
            SELECT json_extract(value, '$.id'), ?, json_extract(value, '$.room_type_id'),
                   json_extract(value, '$.label'), json_extract(value, '$.gender'), json_extract(value, '$.capacity')
            FROM json_each(?)`,
      params: [campId, JSON.stringify(rows)],
    },
    auditStatement({
      actor,
      campId,
      action: "room.import",
      entity: "camp",
      entityId: campId,
      after: { count: rows.length, labels: rows.map((r) => r.label) },
    }),
  ]);
  return { created: rows.length, errors: [] };
}

/** Keeps a room back for coordinators to fill, or opens it again. People already in it stay. */
export async function setRoomReserved(actor: string, roomId: string, reserved: boolean) {
  const [room] = await query<{ id: string; camp_id: string; label: string }>("app", "SELECT id, camp_id, label FROM camp_rooms WHERE id = ?", [checkId(roomId, "room")]);
  if (!room) throw new CampError("Unknown room.");
  await batch("app", [
    {
      sql: reserved
        ? "UPDATE camp_rooms SET reserved_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), reserved_by = ?1 WHERE id = ?2 AND reserved_at IS NULL"
        : "UPDATE camp_rooms SET reserved_at = NULL, reserved_by = NULL WHERE id = ?2 AND reserved_at IS NOT NULL AND ?1 <> ''",
      params: [actor, room.id],
    },
    auditStatement({ actor, campId: room.camp_id, action: reserved ? "room.reserve" : "room.unreserve", entity: "room", entityId: room.id, after: { label: room.label }, ifChanged: true }),
  ]);
}
