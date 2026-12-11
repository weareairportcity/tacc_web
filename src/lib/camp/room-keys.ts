import { batch, post, query } from "@/lib/cf";
import { auditStatement } from "./audit";
import { checkId } from "./camps";
import { CONTACT_PHONE_SQL } from "./contact";
import { listRoomsWithOccupants } from "./assignments";
import { leaderActor, leaderName } from "./leader-name";
import { sendCampText } from "./sms-log";
import { firstName, SIGN_OFF } from "./sms";
import { inScope, type Scope } from "./scope";
import { CampError, type Occupant, type RoomWithOccupants } from "./types";

/**
 * Where each room's key is: with the key distributors (no row, or a row with
 * no bearer), or with one person in the room (the room rep). A coordinator
 * can move any room's key; a key distributor only their room type's. Every
 * change is in the History ('key.give' / 'key.take') and is told to the key
 * distributor who handed it over (app; not the coordinators) and the key
 * bearer (a text).
 */

export type KeyPerson = Occupant & { phone: string };

/** A room, empty or not, with where its key is. Same shape as Rooms › All rooms, so the plan can draw it. */
export type KeyRoom = Omit<RoomWithOccupants, "occupants"> & {
  occupants: KeyPerson[];
  /** Who should get the key: whoever made the room, else the first person put in it. Null when it's empty. */
  suggested: string | null;
  why: "made" | "first" | null;
  /** Who holds the key now: null while it's with the key distributors. */
  holder: { registration_id: string; full_name: string } | null;
  /** Who handed it over ("Aba Johnson (key distributor)" or a coordinator), and when. */
  given_by: string | null;
  given_at: string | null;
  /** The key distributors this room belongs to, by name: who has its key while it isn't handed out. */
  distributors: string[];
  /** The one distributor it was given to (Keys › Move rooms, or a new distributor's share); null if it goes by room type. */
  key_owner: string | null;
  /** Whether the viewer can hand this key out. False for a view-only distributor looking at someone else's room. */
  mine: boolean;
};

/** A key distributor and how they're getting on, for Rooms › Keys. */
export type KeyDistributor = {
  id: string;
  name: string;
  room_type_id: string;
  room_type_name: string;
  /** Their half of a shared room type, or null for all of it. */
  gender: "male" | "female" | null;
  rooms: number;
  /** Keys still with them, and keys they (or a coordinator) have handed to bearers. */
  keys_in: number;
  keys_out: number;
  /** People of their room type (or half) checked in, of everyone coming. */
  checked_in: number;
  coming: number;
  /** When they last had Commune open, or signed in; null if never. */
  last_seen: string | null;
};

type DistributorCode = { id: string; holder_name: string; scope_value: string; scope_gender: "male" | "female" | null; room_type_name: string; last_used_at: string | null };

/** This camp's key distributor codes that are on, with their room type. */
const distributorCodes = (campId: string) =>
  query<DistributorCode>(
    "app",
    `SELECT k.id, k.holder_name, k.scope_value, k.scope_gender, t.name AS room_type_name, k.last_used_at
     FROM camp_leader_codes k JOIN camp_room_types t ON t.id = k.scope_value
     WHERE k.scope_kind = 'keys' AND k.revoked_at IS NULL AND k.holder_name IS NOT NULL AND t.camp_id = ?
     ORDER BY t.capacity, t.name, k.scope_gender DESC, k.holder_name COLLATE NOCASE`,
    [campId],
  );

type Placed = { room_type_id: string; gender: string; key_owner?: string | null };

/** Whether a room (or someone in it) is this distributor's. */
const covers = (c: DistributorCode, p: Placed) =>
  p.room_type_id === c.scope_value && (p.key_owner ? p.key_owner === c.holder_name : !c.scope_gender || p.gender === c.scope_gender);

/** Rooms given to one distributor, by room id. */
const keyOwners = async (campId: string) =>
  new Map(
    (
      await query<{ room_id: string; holder_name: string }>(
        "app",
        "SELECT o.room_id, o.holder_name FROM camp_key_owners o JOIN camp_rooms x ON x.id = o.room_id WHERE x.camp_id = ?",
        [campId],
      )
    ).map((o) => [o.room_id, o.holder_name]),
  );

export type KeyEvent = { at: string; action: "give" | "take"; by: string; bearer: string };

type Holder = { room_id: string; bearer_id: string | null; full_name: string | null; given_by: string | null; given_owner: string | null; given_at: string | null };

const who = (actor: string | null) => (actor ? (leaderName(actor) ?? actor.split("@")[0]) : null);

/** A key distributor's rooms: their room type, and their half of it (men's or women's) when they share it. */
export const roomInScope = (room: Placed, scope: Scope) =>
  scope.kind === "all" || (scope.kind === "room_type" && inScope({ ...room, fellowship: "", pfcc: "" }, scope));

/** Every room, empty ones too, with where its key is. A key distributor's scope keeps it to their rooms. */
export async function listKeyRooms(campId: string, scope: Scope): Promise<KeyRoom[]> {
  checkId(campId, "camp");
  const [rooms, makers, phones, holders, codes, owners] = await Promise.all([
    listRoomsWithOccupants(campId),
    query<{ entity_id: string; actor: string }>("app", "SELECT entity_id, actor FROM camp_audit_log WHERE camp_id = ? AND action = 'room.create'", [campId]),
    query<{ id: string; phone: string }>(
      "app",
      `SELECT r.id, ${CONTACT_PHONE_SQL} AS phone FROM camp_registrations r WHERE r.camp_id = ? AND r.id IN (SELECT registration_id FROM camp_room_assignments)`,
      [campId],
    ),
    query<Holder>(
      "app",
      `SELECT k.room_id, k.bearer_id, r.full_name, k.given_by, k.given_owner, k.given_at
       FROM camp_room_keys k LEFT JOIN camp_registrations r ON r.id = k.bearer_id WHERE k.camp_id = ?`,
      [campId],
    ),
    distributorCodes(campId),
    keyOwners(campId),
  ]);
  const maker = new Map(makers.map((m) => [m.entity_id, m.actor.startsWith("attendee:") ? m.actor.slice("attendee:".length) : null]));
  const phone = new Map(phones.map((p) => [p.id, p.phone]));
  const held = new Map(holders.map((h) => [h.room_id, h]));
  return rooms
    .map((r) => ({ ...r, key_owner: owners.get(r.id) ?? null }))
    // A view-only distributor (owned) sees every room, but can act only on theirs.
    .filter((r) => (scope.kind === "room_type" && scope.owned) || roomInScope(r, scope))
    .map((r): KeyRoom => {
      const h = held.get(r.id);
      // Occupants come in the order they were put in the room.
      const made = r.occupants.find((o) => o.registration_id === maker.get(r.id));
      const first = made ?? r.occupants[0] ?? null;
      return {
        ...r,
        occupants: r.occupants.map((o) => ({ ...o, phone: phone.get(o.registration_id) ?? "" })),
        suggested: first?.registration_id ?? null,
        why: made ? "made" : first ? "first" : null,
        holder: h?.bearer_id && h.full_name ? { registration_id: h.bearer_id, full_name: h.full_name } : null,
        given_by: h?.bearer_id ? who(h.given_by) : null,
        given_at: h?.bearer_id ? h.given_at : null,
        distributors: codes.filter((c) => covers(c, r)).map((c) => c.holder_name),
        mine: roomInScope(r, scope),
      };
    });
}

/** Rooms › Keys: each key distributor of the camp with their keys in hand and out, check-ins and when last seen. */
export async function listKeyDistributors(campId: string, rooms: KeyRoom[]): Promise<KeyDistributor[]> {
  checkId(campId, "camp");
  const codes = await distributorCodes(campId);
  if (!codes.length) return [];
  const [people, seen] = await Promise.all([
    query<{ room_type_id: string; gender: string; key_owner: string | null; coming: number; checked_in: number }>(
      "app",
      `SELECT r.room_type_id, r.gender, o.holder_name AS key_owner, COUNT(*) AS coming, SUM(r.checked_in_at IS NOT NULL) AS checked_in
       FROM camp_registrations r
       LEFT JOIN camp_room_assignments a ON a.registration_id = r.id
       LEFT JOIN camp_key_owners o ON o.room_id = a.room_id
       WHERE r.camp_id = ? AND r.status <> 'cancelled' AND r.deleted_at IS NULL GROUP BY r.room_type_id, r.gender, o.holder_name`,
      [campId],
    ),
    query<{ actor: string; last_seen: string }>(
      "app",
      `SELECT actor, last_seen FROM camp_presence WHERE actor IN (${codes.map(() => "?").join(", ")})`,
      codes.map((c) => leaderActor("keys", c.scope_value, c.holder_name)),
    ),
  ]);
  const lastSeen = new Map(seen.map((s) => [s.actor, s.last_seen]));
  return codes.map((c) => {
    const mine = rooms.filter((r) => covers(c, r));
    const group = people.filter((p) => covers(c, p));
    const presence = lastSeen.get(leaderActor("keys", c.scope_value, c.holder_name)) ?? null;
    const latest = [presence, c.last_used_at].filter((x): x is string => !!x).sort().pop() ?? null;
    return {
      id: c.id,
      name: c.holder_name,
      room_type_id: c.scope_value,
      room_type_name: c.room_type_name,
      gender: c.scope_gender,
      rooms: mine.length,
      keys_in: mine.filter((r) => !r.holder).length,
      keys_out: mine.filter((r) => r.holder).length,
      checked_in: group.reduce((n, g) => n + Number(g.checked_in ?? 0), 0),
      coming: group.reduce((n, g) => n + Number(g.coming), 0),
      last_seen: latest,
    };
  });
}

/** One room's key history, newest first. */
export async function keyHistory(campId: string, roomId: string, scope: Scope): Promise<KeyEvent[]> {
  await roomFor(campId, roomId, scope, false);
  const rows = await query<{ created_at: string; action: string; actor: string; after_json: string | null; before_json: string | null }>(
    "app",
    `SELECT created_at, action, actor, after_json, before_json FROM camp_audit_log
     WHERE camp_id = ? AND entity = 'room' AND entity_id = ? AND action IN ('key.give', 'key.take') ORDER BY id DESC LIMIT 50`,
    [campId, roomId],
  );
  return rows.map((r) => {
    let bearer = "";
    try {
      bearer = String(JSON.parse((r.action === "key.give" ? r.after_json : r.before_json) ?? "{}").bearer_name ?? "");
    } catch {}
    return { at: r.created_at, action: r.action === "key.give" ? "give" : "take", by: who(r.actor) ?? r.actor, bearer };
  });
}

async function roomFor(campId: string, roomId: string, scope: Scope, act = true) {
  const [room] = await query<{ id: string; label: string; gender: string; room_type_id: string; room_type_name: string; slug: string; camp_name: string; key_owner: string | null }>(
    "app",
    `SELECT x.id, x.label, x.gender, x.room_type_id, t.name AS room_type_name, c.slug, c.name AS camp_name,
       (SELECT o.holder_name FROM camp_key_owners o WHERE o.room_id = x.id) AS key_owner
     FROM camp_rooms x JOIN camp_room_types t ON t.id = x.room_type_id JOIN camps c ON c.id = x.camp_id
     WHERE x.id = ? AND x.camp_id = ?`,
    [checkId(roomId, "room"), checkId(campId, "camp")],
  );
  if (!room) throw new CampError("That room isn't in this camp.");
  // A view-only distributor can look at any room, but acts only on their own.
  if (scope.kind === "room_type" && !roomInScope(room, scope) && (act || !scope.owned)) {
    throw new CampError(`Room ${room.label} isn't one of yours.${scope.owned ? ` You can look at it, but only ${room.key_owner ?? "a coordinator"} hands out its key.` : ""}`);
  }
  if (scope.kind !== "all" && scope.kind !== "room_type") throw new CampError("Only coordinators and key distributors hand out keys.");
  return room;
}

async function holderOf(roomId: string) {
  const [h] = await query<Holder & { phone: string }>(
    "app",
    `SELECT k.room_id, k.bearer_id, r.full_name, k.given_by, k.given_owner, k.given_at, ${CONTACT_PHONE_SQL} AS phone
     FROM camp_room_keys k LEFT JOIN camp_registrations r ON r.id = k.bearer_id WHERE k.room_id = ?`,
    [roomId],
  );
  return h ?? null;
}

const heldMessage = (label: string, h: Holder | null) =>
  `The key for room ${label} is already with ${h?.full_name ?? "someone"}${h?.given_by ? `, given by ${who(h.given_by)}` : ""}${h?.given_at ? ` at ${h.given_at.slice(11, 16)} UTC` : ""}. Take it back first, then hand it over again.`;

/**
 * Hands the room's key to someone in it. They must be checked in, which only
 * people who've paid in full can be. Handing it to someone else moves it
 * from whoever had it.
 */
export async function giveKey(actor: string, owner: string, campId: string, roomId: string, registrationId: string, scope: Scope, opts: { auto?: boolean } = {}) {
  const room = await roomFor(campId, roomId, scope);
  const [person] = await query<{ id: string; full_name: string; status: string; checked_in_at: string | null; price_pesewas: number; paid_pesewas: number; phone: string }>(
    "app",
    `SELECT r.id, r.full_name, r.status, r.checked_in_at, r.price_pesewas, r.paid_pesewas, ${CONTACT_PHONE_SQL} AS phone
     FROM camp_registrations r JOIN camp_room_assignments a ON a.registration_id = r.id
     WHERE r.id = ? AND a.room_id = ?`,
    [checkId(registrationId, "registration"), room.id],
  );
  if (!person) throw new CampError(`That person isn't in room ${room.label}.`);
  if (person.status !== "fully_paid") throw new CampError(`${person.full_name} still has money left to pay, so can't take the key yet. Direct them to a coordinator.`);
  if (!person.checked_in_at) throw new CampError(`Check ${person.full_name} in first, then hand them the key.`);
  const before = await holderOf(room.id);
  if (before?.bearer_id === person.id) return { already: true };
  // One key, one holder: it can't be given while someone has it. Take it back first.
  if (before?.bearer_id) throw new CampError(heldMessage(room.label, before));
  // The write itself refuses if somebody got there first (two phones, one of them offline): only one gets the key.
  const [wrote] = await batch("app", [
    {
      sql: `INSERT INTO camp_room_keys (room_id, camp_id, bearer_id, given_by, given_owner, given_at, updated_at)
            VALUES (?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
            ON CONFLICT (room_id) DO UPDATE SET bearer_id = excluded.bearer_id, given_by = excluded.given_by, given_owner = excluded.given_owner,
              given_at = excluded.given_at, updated_at = excluded.updated_at
            WHERE camp_room_keys.bearer_id IS NULL
            RETURNING room_id`,
      params: [room.id, campId, person.id, actor, owner],
    },
  ]);
  if (!wrote?.results?.length) {
    const now = await holderOf(room.id);
    throw new CampError(now?.bearer_id === person.id ? "That key was just handed to them." : heldMessage(room.label, now));
  }
  await batch("app", [
    auditStatement({
      actor,
      campId,
      action: "key.give",
      entity: "room",
      entityId: room.id,
      after: { bearer_id: person.id, bearer_name: person.full_name, room: room.label, ...(opts.auto ? { first_in: true } : {}) },
    }),
  ]);
  const by = who(actor) ?? actor;
  // Given at check-in: the scanning phone shows it on the card, so the distributor isn't sent a notification for every room.
  if (!opts.auto) await tell(campId, {
    title: `Key for ${room.label} handed over`,
    body: `${by} gave the key for room ${room.label} to ${person.full_name}.`,
    url: `/admin/camp/${campId}/keys?room=${room.id}`,
    lines: [["Room", `${room.label} · ${room.room_type_name}`], ["Room rep", person.full_name], ["Handed over by", by]],
    owners: [owner],
  });
  await text(campId, person.phone, `Hi ${firstName(person.full_name)}, you now hold the key for room ${room.label} at ${room.camp_name}. Please keep it safe and hand it back before you leave. ${SIGN_OFF}`);
  return { already: false };
}

/**
 * After people move: each of these rooms with someone checked in and no key holder gets one,
 * the first of them checked in, as at check-in. A key taken back on purpose isn't in a room
 * that just changed, so it stays with the distributors.
 */
export async function keepRoomReps(actor: string, owner: string, roomIds: string[]) {
  const ids = [...new Set(roomIds.filter((id): id is string => typeof id === "string" && id.length > 0))].slice(0, 50);
  if (!ids.length) return 0;
  const rooms = await query<{ room_id: string; camp_id: string; person_id: string | null }>(
    "app",
    `SELECT x.id AS room_id, x.camp_id,
       (SELECT r.id FROM camp_room_assignments a JOIN camp_registrations r ON r.id = a.registration_id
        WHERE a.room_id = x.id AND r.checked_in_at IS NOT NULL AND r.status = 'fully_paid' ORDER BY r.checked_in_at, r.id LIMIT 1) AS person_id
     FROM camp_rooms x
     WHERE x.id IN (${ids.map(() => "?").join(", ")})
       AND NOT EXISTS (SELECT 1 FROM camp_room_keys k WHERE k.room_id = x.id AND k.bearer_id IS NOT NULL)`,
    ids,
  );
  let given = 0;
  for (const r of rooms) {
    if (!r.person_id) continue;
    try {
      if (!(await giveKey(actor, owner, r.camp_id, r.room_id, r.person_id, { kind: "all" }, { auto: true })).already) given++;
    } catch (err) {
      if (!(err instanceof CampError)) console.error("room rep", r.room_id, err);
    }
  }
  return given;
}

/** Takes the key back: it's with the key distributors again. */
export async function takeKey(actor: string, owner: string, campId: string, roomId: string, scope: Scope, expectedBearer: string | null = null) {
  const room = await roomFor(campId, roomId, scope);
  const before = await holderOf(room.id);
  if (!before?.bearer_id) return { already: true };
  if (expectedBearer && before.bearer_id !== expectedBearer) throw new CampError(`The key for room ${room.label} is now with ${before.full_name}, not the person you saw. Look again, then take it back.`);
  await batch("app", [
    {
      sql: "UPDATE camp_room_keys SET bearer_id = NULL, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE room_id = ? AND bearer_id = ?",
      params: [room.id, before.bearer_id],
    },
    auditStatement({
      actor,
      campId,
      action: "key.take",
      entity: "room",
      entityId: room.id,
      before: { bearer_id: before.bearer_id, bearer_name: before.full_name, room: room.label },
      ifChanged: true,
    }),
  ]);
  const by = who(actor) ?? actor;
  const name = before.full_name ?? "the room rep";
  await tell(campId, {
    title: `Key for ${room.label} taken back`,
    body: `${by} took the key for room ${room.label} back from ${name}.`,
    url: `/admin/camp/${campId}/keys?room=${room.id}`,
    lines: [["Room", `${room.label} · ${room.room_type_name}`], ["Taken back from", name], ["By", by]],
    // The distributor who handed it over hears, as does whoever took it back.
    owners: [owner, before.given_owner],
  });
  if (before.full_name) await text(campId, before.phone, `Hi ${firstName(before.full_name)}, the key for room ${room.label} has been taken back. Thank you. ${SIGN_OFF}`);
  return { already: false };
}

/** The key distributors named (app only; coordinators aren't told). Never fails the change. */
async function tell(campId: string, m: { title: string; body: string; url: string; lines: [string, string][]; owners: (string | null)[] }) {
  const owners = [...new Set(m.owners.filter((o): o is string => !!o && o.startsWith("leader:")))];
  try {
    await post("/v1/admin/camp/notify", { to: "keys", kind: "keys", title: m.title, body: m.body, url: m.url, lines: m.lines, owners });
  } catch (err) {
    console.error("notify keys", campId, err);
  }
}

async function text(campId: string, phone: string, message: string) {
  if (!phone) return;
  await sendCampText(campId, "key", phone, message).catch((err) => console.error("key text", err));
}


// ─── Hand-outs sent from a phone that was offline ────────────────────────────

export type KeyOp = { id: string; kind: "give" | "take"; room_id: string; registration_id?: string; expected?: string | null };
/** retry: not decided yet (for example, the person's check-in hasn't arrived), so the phone should send it again later. */
export type KeyOpResult = { id: string; ok: boolean; message: string; retry?: boolean };

/**
 * Each op carries its own id: sent twice, it happens once. The same rules apply as online
 * (one holder at a time, only your own rooms), so an offline hand-out that lost the race is
 * refused with who has the key; it never takes it from them.
 */
export async function syncKeyOps(actor: string, owner: string, campId: string, ops: KeyOp[], scope: Scope): Promise<KeyOpResult[]> {
  checkId(campId, "camp");
  const list = ops.slice(0, 40);
  const done = new Map(
    (
      await query<{ id: string; result: string }>(
        "app",
        `SELECT id, result FROM camp_key_ops WHERE id IN (SELECT value FROM json_each(?))`,
        [JSON.stringify(list.map((o) => String(o.id)))],
      )
    ).map((r) => [r.id, r.result]),
  );
  const out: KeyOpResult[] = [];
  for (const op of list) {
    const id = String(op.id);
    if (!/^[0-9a-f-]{8,64}$/i.test(id)) {
      out.push({ id, ok: false, message: "Not a valid request." });
      continue;
    }
    if (done.has(id)) {
      out.push({ id, ok: true, message: done.get(id) ?? "Already done." });
      continue;
    }
    let result: KeyOpResult;
    try {
      if (op.kind === "give") await giveKey(actor, owner, campId, String(op.room_id), String(op.registration_id), scope);
      else await takeKey(actor, owner, campId, String(op.room_id), scope, op.expected ? String(op.expected) : null);
      result = { id, ok: true, message: "Done." };
    } catch (err) {
      const message = err instanceof CampError ? err.message : "Couldn't send. It will be tried again.";
      const waiting = err instanceof CampError ? /Check .* in first/.test(message) : true;
      result = { id, ok: false, message, retry: waiting };
    }
    if (!result.retry) {
      await query("app", "INSERT OR IGNORE INTO camp_key_ops (id, camp_id, actor, result) VALUES (?, ?, ?, ?)", [id, campId, actor, result.ok ? "Done." : result.message]);
    }
    out.push(result);
  }
  return out;
}
