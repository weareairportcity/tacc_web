import { query } from "@/lib/cf";
import { leaderName } from "./leader-name";
import type { PracticeDistributor } from "./practice";
import { inScope } from "./scope";
import type { Camp } from "./types";

/**
 * What the coordinator watches while a key distributor rehearses: their rooms,
 * who in them is checked in, where each key is, and what just happened.
 */

export type LivePerson = { id: string; name: string; here: boolean };
export type LiveRoom = { id: string; label: string; key: string | null; people: LivePerson[] };
export type LiveEvent = { id: number; at: string; text: string; by: string; tone: "in" | "key" | "back" };
export type PracticeLive = { version: number; rooms: LiveRoom[]; noRoom: LivePerson[]; events: LiveEvent[] };

/** One practising distributor, looked up on its own: the full list also counts every room type. */
export async function liveDistributor(campId: string, codeId: string): Promise<PracticeDistributor | null> {
  const [row] = await query<PracticeDistributor>(
    "app",
    `SELECT k.id, k.holder_name AS name, t.id AS room_type_id, t.name AS room_type_name, k.scope_gender AS gender
     FROM camp_leader_codes k JOIN camp_room_types t ON t.id = k.scope_value JOIN camps c ON c.id = t.camp_id
     WHERE k.id = ? AND t.camp_id = ? AND c.status = 'draft' AND k.scope_kind = 'keys' AND k.revoked_at IS NULL`,
    [codeId, campId],
  );
  return row ?? null;
}

/** Changes whenever anything is logged for the camp: one row read, so it can be asked often. */
export async function liveVersion(campId: string) {
  const [row] = await query<{ v: number | null }>("app", "SELECT MAX(id) AS v FROM camp_audit_log WHERE camp_id = ?", [campId]);
  return Number(row?.v ?? 0);
}

export async function practiceLive(camp: Camp, who: PracticeDistributor): Promise<PracticeLive> {
  // Read first: anything logged while the rest loads is picked up next time round.
  const version = await liveVersion(camp.id);
  const scope = { kind: "room_type" as const, value: who.room_type_id, holder: who.name, gender: who.gender };
  const [rooms, people, keys, log] = await Promise.all([
    query<{ id: string; label: string; gender: string; key_owner: string | null }>(
      "app",
      `SELECT x.id, x.label, x.gender, (SELECT o.holder_name FROM camp_key_owners o WHERE o.room_id = x.id) AS key_owner
       FROM camp_rooms x WHERE x.camp_id = ? AND x.room_type_id = ? ORDER BY x.label`,
      [camp.id, who.room_type_id],
    ),
    // Made-up people only, as with the passes.
    query<{ id: string; full_name: string; gender: string; room_id: string | null; checked_in_at: string | null }>(
      "app",
      `SELECT r.id, r.full_name, r.gender, a.room_id, r.checked_in_at
       FROM camp_registrations r LEFT JOIN camp_room_assignments a ON a.registration_id = r.id
       WHERE r.camp_id = ? AND r.room_type_id = ? AND r.phone LIKE '233000%' AND r.status <> 'cancelled' AND r.deleted_at IS NULL
       ORDER BY r.full_name`,
      [camp.id, who.room_type_id],
    ),
    query<{ room_id: string; full_name: string }>(
      "app",
      `SELECT k.room_id, r.full_name FROM camp_room_keys k JOIN camp_registrations r ON r.id = k.bearer_id WHERE k.camp_id = ?`,
      [camp.id],
    ),
    query<{ id: number; created_at: string; actor: string; action: string; after_json: string | null; before_json: string | null; name: string | null }>(
      "app",
      `SELECT l.id, l.created_at, l.actor, l.action, l.after_json, l.before_json, r.full_name AS name
       FROM camp_audit_log l LEFT JOIN camp_registrations r ON l.entity = 'registration' AND r.id = l.entity_id
       WHERE l.camp_id = ? ORDER BY l.id DESC LIMIT 80`,
      [camp.id],
    ),
  ]);

  const mine = (p: { room_type_id: string; gender: string; key_owner: string | null }) => inScope({ ...p, fellowship: "", pfcc: "" }, scope);
  const key = new Map(keys.map((k) => [k.room_id, k.full_name]));
  const shown = rooms.filter((x) => mine({ room_type_id: who.room_type_id, gender: x.gender, key_owner: x.key_owner }));
  const person = (p: (typeof people)[number]): LivePerson => ({ id: p.id, name: p.full_name, here: !!p.checked_in_at });
  const owner = new Map(rooms.map((x) => [x.id, x.key_owner]));

  const events: LiveEvent[] = [];
  for (const l of log) {
    // A reset starts the story again.
    if (l.action === "practice.reset") break;
    let after: { bearer_name?: string; room?: string } = {};
    let before: { bearer_name?: string; room?: string } = {};
    try {
      after = JSON.parse(l.after_json ?? "{}") ?? {};
      before = JSON.parse(l.before_json ?? "{}") ?? {};
    } catch {}
    const said =
      l.action === "registration.check_in"
        ? { text: `${l.name} checked in`, tone: "in" as const }
        : l.action === "registration.check_in_undo"
          ? { text: `${l.name}: check-in undone`, tone: "back" as const }
          : l.action === "key.give"
            ? { text: `Key ${after.room ?? ""} given to ${after.bearer_name ?? ""}`, tone: "key" as const }
            : l.action === "key.take"
              ? { text: `Key ${before.room ?? ""} taken back from ${before.bearer_name ?? ""}`, tone: "back" as const }
              : null;
    if (!said) continue;
    const by = (leaderName(l.actor) ?? l.actor.split("@")[0]).replace(/ \(key distributor\)$/, "").replace(/ \(practice\)$/, "");
    events.push({ id: l.id, at: l.created_at, by, ...said });
    if (events.length === 8) break;
  }

  return {
    version,
    rooms: shown.map((x) => ({ id: x.id, label: x.label, key: key.get(x.id) ?? null, people: people.filter((p) => p.room_id === x.id).map(person) })),
    noRoom: people.filter((p) => !p.room_id && mine({ room_type_id: who.room_type_id, gender: p.gender, key_owner: p.room_id ? (owner.get(p.room_id) ?? null) : null })).map(person),
    events,
  };
}
