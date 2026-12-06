import { batch, post, query } from "@/lib/cf";
import { auditStatement } from "./audit";
import { checkId } from "./camps";
import { CONTACT_PHONE_SQL } from "./contact";
import { listKeyBearers, type KeyBearer } from "./key-bearers";
import { leaderName } from "./leader-name";
import { sendCampText } from "./sms-log";
import { firstName, SIGN_OFF } from "./sms";
import type { Scope } from "./scope";
import { CampError } from "./types";

/**
 * Where each room's key is: with the key distributors (no row, or a row with
 * no bearer), or with one person in the room (the key bearer). A coordinator
 * can move any room's key; a key distributor only their room type's. Every
 * change is in the History ('key.give' / 'key.take') and is told to the
 * coordinators (app and Telegram), the distributor who handed it over (app),
 * and the key bearer (a text).
 */

export type KeyRoom = KeyBearer & {
  room_type_id: string;
  /** Who holds the key now: null while it's with the key distributors. */
  holder: { registration_id: string; full_name: string } | null;
  /** Who handed it over ("Aba Johnson (key distributor)" or a coordinator), and when. */
  given_by: string | null;
  given_at: string | null;
};

export type KeyEvent = { at: string; action: "give" | "take"; by: string; bearer: string };

type Holder = { room_id: string; bearer_id: string | null; full_name: string | null; given_by: string | null; given_owner: string | null; given_at: string | null };

const who = (actor: string | null) => (actor ? (leaderName(actor) ?? actor.split("@")[0]) : null);

/** Every room with someone in it, with where its key is. A key distributor's scope keeps it to their room type. */
export async function listKeyRooms(campId: string, scope: Scope): Promise<{ rows: KeyRoom[]; empty: number }> {
  checkId(campId, "camp");
  const [{ rows, empty }, types, holders] = await Promise.all([
    listKeyBearers(campId),
    query<{ id: string; room_type_id: string }>("app", "SELECT id, room_type_id FROM camp_rooms WHERE camp_id = ?", [campId]),
    query<Holder>(
      "app",
      `SELECT k.room_id, k.bearer_id, r.full_name, k.given_by, k.given_owner, k.given_at
       FROM camp_room_keys k LEFT JOIN camp_registrations r ON r.id = k.bearer_id WHERE k.camp_id = ?`,
      [campId],
    ),
  ]);
  const typeOf = new Map(types.map((t) => [t.id, t.room_type_id]));
  const held = new Map(holders.map((h) => [h.room_id, h]));
  const out = rows
    .map((r): KeyRoom => {
      const h = held.get(r.room_id);
      return {
        ...r,
        room_type_id: typeOf.get(r.room_id) ?? "",
        holder: h?.bearer_id && h.full_name ? { registration_id: h.bearer_id, full_name: h.full_name } : null,
        given_by: h?.bearer_id ? who(h.given_by) : null,
        given_at: h?.bearer_id ? h.given_at : null,
      };
    })
    .filter((r) => scope.kind === "all" || (scope.kind === "room_type" && r.room_type_id === scope.value));
  return { rows: out, empty: scope.kind === "all" ? empty : 0 };
}

/** One room's key history, newest first. */
export async function keyHistory(campId: string, roomId: string, scope: Scope): Promise<KeyEvent[]> {
  await roomFor(campId, roomId, scope);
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

async function roomFor(campId: string, roomId: string, scope: Scope) {
  const [room] = await query<{ id: string; label: string; room_type_id: string; room_type_name: string; slug: string; camp_name: string }>(
    "app",
    `SELECT x.id, x.label, x.room_type_id, t.name AS room_type_name, c.slug, c.name AS camp_name
     FROM camp_rooms x JOIN camp_room_types t ON t.id = x.room_type_id JOIN camps c ON c.id = x.camp_id
     WHERE x.id = ? AND x.camp_id = ?`,
    [checkId(roomId, "room"), checkId(campId, "camp")],
  );
  if (!room) throw new CampError("That room isn't in this camp.");
  if (scope.kind === "room_type" && room.room_type_id !== scope.value) throw new CampError(`Room ${room.label} is ${room.room_type_name}, not one of yours.`);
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

/**
 * Hands the room's key to someone in it. They must be checked in, which only
 * people who've paid in full can be. Handing it to someone else moves it
 * from whoever had it.
 */
export async function giveKey(actor: string, owner: string, campId: string, roomId: string, registrationId: string, scope: Scope) {
  const room = await roomFor(campId, roomId, scope);
  const [person] = await query<{ id: string; full_name: string; status: string; checked_in_at: string | null; price_pesewas: number; paid_pesewas: number; phone: string }>(
    "app",
    `SELECT r.id, r.full_name, r.status, r.checked_in_at, r.price_pesewas, r.paid_pesewas, ${CONTACT_PHONE_SQL} AS phone
     FROM camp_registrations r JOIN camp_room_assignments a ON a.registration_id = r.id
     WHERE r.id = ? AND a.room_id = ?`,
    [checkId(registrationId, "registration"), room.id],
  );
  if (!person) throw new CampError(`That person isn't in room ${room.label}.`);
  if (person.status !== "fully_paid") throw new CampError(`${person.full_name} still has money left to pay, so can't take the key yet. Send them to a coordinator.`);
  if (!person.checked_in_at) throw new CampError(`Check ${person.full_name} in first, then hand them the key.`);
  const before = await holderOf(room.id);
  if (before?.bearer_id === person.id) return { already: true };
  await batch("app", [
    {
      sql: `INSERT INTO camp_room_keys (room_id, camp_id, bearer_id, given_by, given_owner, given_at, updated_at)
            VALUES (?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
            ON CONFLICT (room_id) DO UPDATE SET bearer_id = excluded.bearer_id, given_by = excluded.given_by, given_owner = excluded.given_owner,
              given_at = excluded.given_at, updated_at = excluded.updated_at`,
      params: [room.id, campId, person.id, actor, owner],
    },
    auditStatement({
      actor,
      campId,
      action: "key.give",
      entity: "room",
      entityId: room.id,
      before: before?.bearer_id ? { bearer_id: before.bearer_id, bearer_name: before.full_name } : undefined,
      after: { bearer_id: person.id, bearer_name: person.full_name, room: room.label },
    }),
  ]);
  const by = who(actor) ?? actor;
  await tell(campId, {
    title: `Key for ${room.label} handed over`,
    body: `${by} gave the key for room ${room.label} to ${person.full_name}.`,
    url: `/admin/camp/${campId}/keys?room=${room.id}`,
    lines: [["Room", `${room.label} · ${room.room_type_name}`], ["Key bearer", person.full_name], ["Handed over by", by]],
    owners: [owner, before?.given_owner ?? null],
  });
  await text(campId, person.phone, `Hi ${firstName(person.full_name)}, you now hold the key for room ${room.label} at ${room.camp_name}. Please keep it safe and hand it back before you leave. ${SIGN_OFF}`);
  return { already: false };
}

/** Takes the key back: it's with the key distributors again. */
export async function takeKey(actor: string, owner: string, campId: string, roomId: string, scope: Scope) {
  const room = await roomFor(campId, roomId, scope);
  const before = await holderOf(room.id);
  if (!before?.bearer_id) return { already: true };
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
  const name = before.full_name ?? "the key bearer";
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

/** Coordinators (app and Telegram) and the distributors named (app). Never fails the change. */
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
