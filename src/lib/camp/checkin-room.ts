import { batch, query } from "@/lib/cf";
import { COMMUNE_SENDER, sendSMS } from "@/lib/mnotify";
import { assignPerson } from "./assignments";
import { getCamp } from "./camps";
import { pushMany } from "./notify";
import { getRegistration } from "./registrations";
import { logCampSms } from "./sms-log";
import { smsPartsOf } from "@/lib/sms-plain";

/**
 * Checking someone in gives them a bed. Someone already in a room (they made
 * one, or a friend's group link put them in one) just keeps it. Everyone else
 * goes into the venue room for their room type and gender that comes first
 * and still has a free bed: a room fills before the next one is touched, and
 * none is skipped. The ground floor is men's, so men go there first, then up
 * the floors; women start on the 2nd floor and go up, and only use the
 * ground floor once their own floors are full. Inside a floor it is room
 * number order, except that women on the ground floor take the highest
 * numbers first, so the two meet in the middle. When every room of their kind is
 * full, nothing is created: they're checked in with a warning and a
 * coordinator places them.
 */

type Open = { id: string; label: string; floor: number | null };

async function placedRoom(registrationId: string) {
  const [row] = await query<{ label: string }>(
    "app",
    "SELECT x.label FROM camp_room_assignments a JOIN camp_rooms x ON x.id = a.room_id WHERE a.registration_id = ?",
    [registrationId],
  );
  return row?.label ?? null;
}

const num = (a: Open, b: Open) => a.label.localeCompare(b.label, undefined, { numeric: true, sensitivity: "base" });

/** Order rooms are filled in, as a sort rank: lower is first. */
function fillOrder(gender: string, a: Open, b: Open) {
  const rank = (r: Open) => (gender === "female" ? (r.floor === 1 ? 100 : (r.floor ?? 50)) : (r.floor ?? 50));
  const diff = rank(a) - rank(b);
  if (diff) return diff;
  // Women on the ground floor start from the far end; everyone else from the lowest number.
  return gender === "female" && a.floor === 1 ? num(b, a) : num(a, b);
}

/** The next room with a free bed for this room type and gender, in the order above. */
export async function fillingRoom(campId: string, roomTypeId: string, gender: string): Promise<Open | null> {
  const rooms = await query<Open>(
    "app",
    `SELECT x.id, x.label, x.floor FROM camp_rooms x
     WHERE x.camp_id = ? AND x.room_type_id = ? AND x.gender = ?
       AND x.capacity > (SELECT COUNT(*) FROM camp_room_assignments a WHERE a.room_id = x.id)`,
    [campId, roomTypeId, gender],
  );
  rooms.sort((a, b) => fillOrder(gender, a, b));
  return rooms[0] ?? null;
}

export const checkInRoomText = (first: string) =>
  `Hi ${first}, you're checked in and your room is ready. Open Commune on your home page to see your room and roommates. - The Airport City Church`;

/** Tells them: the app first (free), a text only if the app didn't reach them. No link. Marks the room as told, so "Tell everyone their room" skips them. */
async function tell(person: { id: string; camp_id: string; full_name: string; phone: string }, roomId: string) {
  const camp = await getCamp(person.camp_id);
  if (!camp) return;
  const first = person.full_name.trim().split(/\s+/)[0];
  const { delivered } = await pushMany([
    {
      registration_id: person.id,
      kind: "room_ready",
      title: "You're checked in",
      body: "Your room is ready. Open Commune on your home page to see your room and roommates.",
      url: `/camps/${camp.slug}/me`,
    },
  ]);
  let told = delivered.has(person.id);
  if (!told && /^233\d{9}$/.test(person.phone)) {
    const text = checkInRoomText(first);
    if (await sendSMS(person.phone, text, COMMUNE_SENDER).catch(() => false)) {
      told = true;
      await logCampSms({ campId: camp.id, kind: "room", texts: 1, credits: smsPartsOf(text) });
    }
  } else if (told) {
    await logCampSms({ campId: camp.id, kind: "room", texts: 0, credits: 0, pushed: 1 });
  }
  if (told) {
    await batch("app", [
      {
        sql: `INSERT INTO camp_room_sms (registration_id, room_id) VALUES (?, ?)
              ON CONFLICT (registration_id) DO UPDATE SET room_id = excluded.room_id, sent_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
        params: [person.id, roomId],
      },
    ]);
  }
}

/**
 * The room to show when someone checks in: theirs already, or one found or
 * opened for them (and they're told). Never throws: a person who can't be
 * placed is still checked in, with a warning for the desk.
 */
export async function roomOnCheckIn(actor: string, registrationId: string): Promise<{ label: string | null; placed: boolean; warning: string | null }> {
  try {
    const person = await getRegistration(registrationId);
    if (!person) return { label: null, placed: false, warning: null };
    const already = await placedRoom(person.id);
    if (already) return { label: already, placed: false, warning: null };
    if (person.status !== "fully_paid") return { label: null, placed: false, warning: null };

    for (let attempt = 0; attempt < 3; attempt++) {
      const room = await fillingRoom(person.camp_id, person.room_type_id, person.gender);
      if (!room) return { label: null, placed: false, warning: "Checked in, but every room for this type is full. A coordinator can place them." };
      try {
        await assignPerson(actor, room.id, person.id);
        await tell({ id: person.id, camp_id: person.camp_id, full_name: person.full_name, phone: person.phone }, room.id);
        return { label: room.label, placed: true, warning: null };
      } catch (err) {
        // It filled up meanwhile (another check-in at the same moment): look again for the first room with a bed.
        if (attempt === 2) throw err;
      }
    }
    return { label: null, placed: false, warning: "No room could be found" };
  } catch (err) {
    console.error("check-in room", err);
    return { label: null, placed: false, warning: "Checked in, but no room could be given yet. A coordinator can place them." };
  }
}
