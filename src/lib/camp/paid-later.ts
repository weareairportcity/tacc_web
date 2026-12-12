import { batch, query } from "@/lib/cf";
import { COMMUNE_SENDER, sendSMS } from "@/lib/mnotify";
import { smsPartsOf } from "@/lib/sms-plain";
import { getCamp } from "./camps";
import { getArrival } from "./checkin";
import { roomOnCheckIn } from "./checkin-room";
import { pushMany } from "./notify";
import { keepRoomReps } from "./room-keys";
import { logCampSms } from "./sms-log";

/**
 * Checked in before they'd paid in full: here, with no room. The moment they
 * finish paying they get a bed (the same way check-in finds one), the room's
 * key goes to them if nobody holds it yet, and they're told: the app first, a
 * text if the app doesn't reach them. Asked by the Worker when a payment
 * completes someone's balance, and every hour for anyone else (cash, moves).
 */

const ACTOR = "system";
const CHURCH = "- The Airport City Church";

/** Places one person if they're here, paid in full and without a room. Returns the room, or null. */
export async function placePaid(registrationId: string): Promise<string | null> {
  const p = await getArrival(registrationId);
  if (!p || !p.checked_in_at || p.status !== "fully_paid" || p.room_id) return null;
  const room = await roomOnCheckIn(ACTOR, p.id);
  if (!room.placed || !room.label) return null;
  const after = await getArrival(p.id);
  if (after?.room_id) await keepRoomReps(ACTOR, ACTOR, [after.room_id]).catch((err) => console.error("paid later key", err));
  await tellPlaced(p.camp_id, p.id, room.label).catch((err) => console.error("paid later tell", err));
  return room.label;
}

/** Everyone here, paid in full and with no room, a few at a time. */
export async function placeAllPaid(limit = 25) {
  const rows = await query<{ id: string }>(
    "app",
    `SELECT r.id FROM camp_registrations r JOIN camps c ON c.id = r.camp_id
     WHERE c.status <> 'draft' AND r.checked_in_at IS NOT NULL AND r.status = 'fully_paid'
       AND NOT EXISTS (SELECT 1 FROM camp_room_assignments a WHERE a.registration_id = r.id)
     ORDER BY r.checked_in_at LIMIT ?`,
    [Math.max(1, Math.min(100, limit))],
  );
  const placed: { id: string; room: string }[] = [];
  for (const r of rows) {
    const room = await placePaid(r.id).catch((err) => (console.error("paid later", r.id, err), null));
    if (room) placed.push({ id: r.id, room });
  }
  return { looked: rows.length, placed };
}

async function tellPlaced(campId: string, registrationId: string, room: string) {
  const [camp, person] = await Promise.all([
    getCamp(campId),
    query<{ full_name: string; phone: string }>("app", "SELECT full_name, phone FROM camp_registrations WHERE id = ?", [registrationId]).then((r) => r[0]),
  ]);
  // A draft (practice) camp's people are never told anything.
  if (!camp || !person || camp.status === "draft") return;
  const first = person.full_name.trim().split(/\s+/)[0];
  const { delivered, skipped } = await pushMany([
    {
      registration_id: registrationId,
      kind: "room_ready",
      title: "Your room is ready",
      body: `You're paid in full. Your room is ${room}. Open Commune to see your roommates.`,
      url: `/camps/${camp.slug}/me`,
      once: `placed:${registrationId}`,
    },
  ]);
  // So "Tell everyone their room" skips them.
  await batch("app", [
    {
      sql: `INSERT INTO camp_room_sms (registration_id, room_id) SELECT registration_id, room_id FROM camp_room_assignments WHERE registration_id = ?
            ON CONFLICT (registration_id) DO UPDATE SET room_id = excluded.room_id, sent_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
      params: [registrationId],
    },
  ]);
  if (skipped.has(registrationId)) return;
  if (delivered.has(registrationId)) return void (await logCampSms({ campId, kind: "room", texts: 0, credits: 0, pushed: 1 }));
  const text = `Hi ${first}, you're paid in full and your room is ready: ${room}. ${CHURCH}`;
  if (/^233\d{9}$/.test(person.phone) && (await sendSMS(person.phone, text, COMMUNE_SENDER).catch(() => false))) {
    await logCampSms({ campId, kind: "room", texts: 1, credits: smsPartsOf(text) });
  }
}
