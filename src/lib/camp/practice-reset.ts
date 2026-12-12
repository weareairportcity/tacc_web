import { batch, query } from "@/lib/cf";
import { auditStatement } from "./audit";
import { CampError } from "./types";

/**
 * "Reset" for a practice camp: check-ins, T-shirts, beds and room keys go
 * back to how they were when the starting point was saved. Only ever a draft
 * camp whose people are all made up (233000 numbers, which no real one has).
 */

export async function isPracticeCamp(campId: string) {
  const [row] = await query<{ ok: number }>(
    "app",
    `SELECT (c.status = 'draft'
       AND EXISTS (SELECT 1 FROM camp_registrations r WHERE r.camp_id = c.id)
       AND NOT EXISTS (SELECT 1 FROM camp_registrations r WHERE r.camp_id = c.id AND r.phone NOT LIKE '233000%')) AS ok
     FROM camps c WHERE c.id = ?`,
    [campId],
  );
  return !!row?.ok;
}

const IN_CAMP = "SELECT id FROM camp_registrations WHERE camp_id = ?";
const ROOMS = "SELECT id FROM camp_rooms WHERE camp_id = ?";

/** Saves how the practice camp is now, once: later calls keep the first. */
export async function savePracticeStart(campId: string) {
  if (!(await isPracticeCamp(campId))) return false;
  await query(
    "app",
    `INSERT INTO camp_practice_start (camp_id, snapshot)
     SELECT ?1, json_object(
       'here', json((SELECT json_group_array(id) FROM camp_registrations WHERE camp_id = ?1 AND checked_in_at IS NOT NULL)),
       'shirts', json((SELECT json_group_array(id) FROM camp_registrations WHERE camp_id = ?1 AND shirt_given_at IS NOT NULL)),
       'beds', json((SELECT json_group_array(json_object('room', a.room_id, 'person', a.registration_id, 'by', a.assigned_by, 'at', a.assigned_at))
                     FROM camp_room_assignments a JOIN camp_rooms x ON x.id = a.room_id WHERE x.camp_id = ?1)),
       'keys', json((SELECT json_group_array(json_object('room', room_id, 'bearer', bearer_id, 'by', given_by, 'owner', given_owner, 'at', given_at)) FROM camp_room_keys WHERE camp_id = ?1)),
       'owners', json((SELECT json_group_array(json_object('room', k.room_id, 'name', k.holder_name, 'by', k.updated_by))
                       FROM camp_key_rooms k JOIN camp_rooms x ON x.id = k.room_id WHERE x.camp_id = ?1)))
     WHERE true ON CONFLICT (camp_id) DO NOTHING`,
    [campId],
  );
  return true;
}

export async function resetPractice(actor: string, campId: string) {
  if (!(await isPracticeCamp(campId))) throw new CampError("Only a practice camp can be reset.");
  const [saved] = await query<{ snapshot: string }>("app", "SELECT snapshot FROM camp_practice_start WHERE camp_id = ?", [campId]);
  if (!saved) throw new CampError("This practice camp has no starting point saved yet.");
  const s = JSON.parse(saved.snapshot) as Record<"here" | "shirts" | "beds" | "keys" | "owners", unknown[]>;
  const j = (k: keyof typeof s) => JSON.stringify(s[k] ?? []);
  const at = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";
  const field = (name: string) => `json_extract(value, '$.${name}')`;
  await batch("app", [
    { sql: "UPDATE camp_registrations SET checked_in_at = NULL, checked_in_by = NULL, shirt_given_at = NULL, shirt_given_by = NULL WHERE camp_id = ?", params: [campId] },
    { sql: `UPDATE camp_registrations SET checked_in_at = ${at}, checked_in_by = 'practice' WHERE camp_id = ? AND id IN (SELECT value FROM json_each(?))`, params: [campId, j("here")] },
    { sql: `UPDATE camp_registrations SET shirt_given_at = ${at}, shirt_given_by = 'practice' WHERE camp_id = ? AND id IN (SELECT value FROM json_each(?))`, params: [campId, j("shirts")] },
    { sql: `DELETE FROM camp_room_keys WHERE camp_id = ?`, params: [campId] },
    { sql: `DELETE FROM camp_room_assignments WHERE room_id IN (${ROOMS})`, params: [campId] },
    { sql: `INSERT INTO camp_room_assignments (room_id, registration_id, assigned_by, assigned_at) SELECT ${field("room")}, ${field("person")}, ${field("by")}, ${field("at")} FROM json_each(?)`, params: [j("beds")] },
    { sql: `INSERT INTO camp_room_keys (room_id, camp_id, bearer_id, given_by, given_owner, given_at) SELECT ${field("room")}, ?, ${field("bearer")}, ${field("by")}, ${field("owner")}, ${field("at")} FROM json_each(?)`, params: [campId, j("keys")] },
    { sql: `DELETE FROM camp_key_rooms WHERE room_id IN (${ROOMS})`, params: [campId] },
    { sql: `INSERT INTO camp_key_rooms (room_id, holder_name, updated_by) SELECT ${field("room")}, ${field("name")}, ${field("by")} FROM json_each(?)`, params: [j("owners")] },
    { sql: `DELETE FROM camp_room_sms WHERE registration_id IN (${IN_CAMP})`, params: [campId] },
    { sql: "DELETE FROM camp_meals WHERE camp_id = ?", params: [campId] },
    { sql: "DELETE FROM camp_attendance WHERE camp_id = ?", params: [campId] },
    { sql: "DELETE FROM camp_meal_counts WHERE camp_id = ?", params: [campId] },
    {
      sql: `INSERT INTO camp_scan_counts (camp_id, here, shirts) VALUES (?, ?, ?) ON CONFLICT (camp_id) DO UPDATE SET here = excluded.here, shirts = excluded.shirts`,
      params: [campId, s.here.length, s.shirts.length],
    },
    auditStatement({ actor, campId, action: "practice.reset", entity: "camp", entityId: campId }),
  ]);
  return { here: s.here.length, keys: s.keys.length };
}
