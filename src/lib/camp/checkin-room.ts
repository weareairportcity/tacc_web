import { query } from "@/lib/cf";
import { assignPerson } from "./assignments";
import { getRegistration } from "./registrations";
import { fillOrder } from "./room-order";

/**
 * Checking someone in gives them a bed. Someone already in a room (they made
 * one, or a friend's group link put them in one) just keeps it. Everyone else
 * goes into a venue room for their room type and gender with a free bed.
 * Rooms that already have people are filled before an empty one is opened,
 * the fullest first, so no room is left with only a few people in it. Between
 * empty rooms (and equally full ones) the floor order applies: the ground floor is men's, so men go there first, then up
 * the floors; women start on the 2nd floor and go up, and only use the
 * ground floor once their own floors are full. Inside a floor it is room
 * number order, except that women on the ground floor take the highest
 * numbers first, so the two meet in the middle. When every room of their kind is
 * full, nothing is created: they're checked in with a warning and a
 * coordinator places them.
 */

type Open = { id: string; label: string; floor: number | null; capacity: number; taken: number };

async function placedRoom(registrationId: string) {
  const [row] = await query<{ label: string }>(
    "app",
    "SELECT x.label FROM camp_room_assignments a JOIN camp_rooms x ON x.id = a.room_id WHERE a.registration_id = ?",
    [registrationId],
  );
  return row?.label ?? null;
}

/** The next room with a free bed for this room type and gender, in the order above. */
export async function fillingRoom(campId: string, roomTypeId: string, gender: string): Promise<Open | null> {
  const rooms = await query<Open>(
    "app",
    `SELECT x.id, x.label, x.floor, x.capacity, (SELECT COUNT(*) FROM camp_room_assignments a WHERE a.room_id = x.id) AS taken FROM camp_rooms x
     WHERE x.camp_id = ? AND x.room_type_id = ? AND x.gender = ? AND x.reserved_at IS NULL
       AND x.capacity > (SELECT COUNT(*) FROM camp_room_assignments a WHERE a.room_id = x.id)`,
    [campId, roomTypeId, gender],
  );
  // Rooms in use first, fewest free beds first; then empty rooms. Floor order breaks ties.
  const free = (r: Open) => (r.taken > 0 ? r.capacity - r.taken : Number.MAX_SAFE_INTEGER);
  rooms.sort((a, b) => free(a) - free(b) || fillOrder(gender, a, b));
  return rooms[0] ?? null;
}

/**
 * The room to show when someone checks in: theirs already, or one found or
 * opened for them (they're told when the scanner moves on, scan-told.ts). Never throws: a person who can't be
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
