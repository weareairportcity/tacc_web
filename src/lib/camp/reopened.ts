import { query } from "@/lib/cf";
import { REOPENED } from "./reopened-shared";

/**
 * TEMPORARY (Dec 2026, Until the Spirit Be Poured): "8 in a room with fan" takes
 * payments again although it's full, for men and women, part payments included. People
 * who pay after `since` get no automatic bed (check-in and the paid-later run skip them).
 * Once they're here (checked in or marked present) and paid in full they're awaiting a
 * bed, until a coordinator places them or moves them to any room type. People can
 * switch into it too. Money page › "Paid since 8 in a room reopened" lists them.
 * To remove: delete this file and every import of it.
 */
export { REOPENED, isReopened } from "./reopened-shared";

/** Paid anything toward the reopened type since it reopened: they wait for a coordinator to place them. */
export async function paidSinceReopening(registrationId: string) {
  const [row] = await query<{ n: number }>(
    "app",
    `SELECT COUNT(*) AS n FROM camp_payments p JOIN camp_registrations r ON r.id = p.registration_id
     WHERE p.registration_id = ? AND r.room_type_id = ? AND p.status = 'success' AND COALESCE(p.paid_at, p.created_at) >= ?`,
    [registrationId, REOPENED.roomTypeId, REOPENED.since],
  );
  return (row?.n ?? 0) > 0;
}

export type ReopenedRow = {
  id: string;
  full_name: string;
  fellowship: string;
  gender: string;
  room_type_name: string;
  status: string;
  price_pesewas: number;
  paid_pesewas: number;
  since_pesewas: number;
  payments: number;
  last_paid_at: string;
  here: number;
  room_label: string | null;
};

/** Everyone with a successful payment since it reopened, with what they paid since, newest first. */
export async function listPaidSinceReopening(campId: string) {
  return query<ReopenedRow>(
    "app",
    `SELECT r.id, r.full_name, r.fellowship, r.gender, t.name AS room_type_name, r.status, r.price_pesewas, r.paid_pesewas,
       SUM(p.amount_pesewas) AS since_pesewas, COUNT(*) AS payments, MAX(COALESCE(p.paid_at, p.created_at)) AS last_paid_at,
       (r.checked_in_at IS NOT NULL OR EXISTS (SELECT 1 FROM camp_attendance v WHERE v.registration_id = r.id)) AS here,
       (SELECT x.label FROM camp_room_assignments a JOIN camp_rooms x ON x.id = a.room_id WHERE a.registration_id = r.id) AS room_label
     FROM camp_payments p
     JOIN camp_registrations r ON r.id = p.registration_id
     JOIN camp_room_types t ON t.id = r.room_type_id
     WHERE r.camp_id = ?1 AND p.status = 'success' AND COALESCE(p.paid_at, p.created_at) >= ?2
       -- In it now, or moved out of it by a coordinator since it reopened.
       AND (r.room_type_id = ?3 OR r.id IN (SELECT entity_id FROM camp_audit_log WHERE action = 'registration.room_type_change' AND created_at >= ?2
              AND json_extract(before_json, '$.room_type_id') = ?3))
     GROUP BY r.id ORDER BY last_paid_at DESC`,
    [campId, REOPENED.since, REOPENED.roomTypeId],
  );
}
